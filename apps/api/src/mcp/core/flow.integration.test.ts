import { createHash, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { describe, expect, it, vi } from "vitest";
import { sessionDigest } from "../../common/auth/session-token.js";
import { createMcpApp } from "../app.js";
import { readMcpConfig } from "../config.js";
import { sessions } from "../identity/accounts.js";

const uri = process.env.DAYLO_TEST_MONGO_URL;
const isolated = uri && /^mongodb:\/\/127\.0\.0\.1:\d+\/daylo_test_[a-zA-Z0-9_-]+\?replicaSet=daylo-test-rs$/.test(uri);
const host = "daylo.test";
const origin = "https://" + host;
const resource = origin + "/mcp";
const timeZone = "Asia/Seoul";
const date = "2027-01-03";
const range = { from: date, to: date, timeZone, incompleteOnly: true };
const form = "application/x-www-form-urlencoded";

function field(html: string, name: string) {
  const value = html.match(new RegExp('name="' + name + '" value="([^"]+)"'))?.[1];
  expect(!!value, name).toBe(true);
  return value!;
}

// 합성 웹 세션에서 시작하고 동의, PKCE, 실제 MCP 전송 및 웹 확인 경로를 모두 통과한다.
async function setup(cardMode: "off" | "dry-run" | "local" = "off") {
  const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "jwk" });
  const subs = [randomUUID(), randomUUID()];
  const config = readMcpConfig({
    MCP_ENV: "local", MCP_ORIGIN: origin, MCP_DATABASE_URL: uri?.replace(/daylo_test_[^?]+/, "daylo_test_" + randomUUID()),
    MCP_CORE_ENABLED: "1", MCP_TIME_ZONE: timeZone, MCP_CARD_MODE: cardMode,
    MCP_TEST_SUBJECTS: subs.map(sub => "apple:" + createHash("sha256").update(sub).digest("hex")).join(","),
    MCP_CLIENT_ID: randomUUID(), MCP_CLIENT_SECRET: randomBytes(32).toString("hex"),
    MCP_SECRET: randomBytes(32).toString("hex"), MCP_REDIRECT_URI: "https://client.test/return",
    MCP_JWKS: JSON.stringify({ keys: [{ ...key, kid: "test" }] }),
  });
  const mongo = new MongoClient(config.uri);
  const db = mongo.db();
  await db.collection("DailyLog").createIndex({ userId: 1, dateKey: 1 }, { unique: true });
  const app = await createMcpApp(config);
  const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected outbound request"));
  async function seed(providerUserId: string) {
    const { insertedId: userId } = await db.collection("User").insertOne({ email: randomUUID() + "@example.test" });
    await db.collection("Account").insertOne({ provider: "apple", providerUserId, userId });
    const accountId = userId.toHexString();
    const value = randomBytes(32).toString("base64url");
    await sessions(db).insertOne({ _id: sessionDigest(value)!, accountId, label: "test", expiresAt: new Date(Date.now() + 300_000) });
    return { accountId, cookie: "__Host-daylo-web=" + value };
  }
  const owner = await seed(subs[0]);
  const other = await seed(subs[1]);
  const post = (url: string, data: Record<string, string>) => app.inject({
    method: "POST", url, headers: { host, "content-type": form,
      authorization: "Basic " + Buffer.from(config.clientId + ":" + config.clientSecret).toString("base64") },
    payload: new URLSearchParams(data).toString(),
  });

  async function authorize(scope = "tasks:read tasks:create notes:write", user = owner) {
    const jar = new Map<string, { value: string; path: string }>();
    async function browse(location: string, data?: Record<string, string>) {
      const url = new URL(location, origin);
      expect(url.origin).toBe(origin);
      const cookies = [...jar].filter(([, c]) => url.pathname.startsWith(c.path)).map(([k, c]) => k + "=" + c.value);
      const result = await app.inject({
        method: data ? "POST" : "GET", url: url.pathname + url.search,
        headers: { host, cookie: [user.cookie, ...cookies].join("; "), ...(data && { origin, "content-type": form }) },
        payload: data && new URLSearchParams(data).toString(),
      });
      for (const c of result.cookies) {
        if (c.value) jar.set(c.name, { value: c.value, path: c.path ?? "/" });
        else jar.delete(c.name);
      }
      return result;
    }
    const verifier = randomBytes(48).toString("base64url");
    const state = randomUUID();
    const start = await browse("/oauth/authorize?" + new URLSearchParams({
      response_type: "code", client_id: config.clientId, redirect_uri: config.redirectUri, scope, resource, state,
      code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    }));
    expect(start.statusCode).toBe(303);
    const consent = await browse(start.headers.location!);
    expect(consent.statusCode).toBe(200);
    expect(consent.body.includes(timeZone)).toBe(true);
    const approved = await browse(start.headers.location!, { csrf: field(consent.body, "csrf"), decision: "allow" });
    expect(approved.statusCode).toBe(303);
    const resume = await browse(approved.headers.location!);
    expect(resume.statusCode).toBe(303);
    const callback = new URL(resume.headers.location!);
    expect(callback.origin + callback.pathname).toBe(config.redirectUri);
    expect(callback.searchParams.get("state") === state).toBe(true);
    const exchange = await post("/oauth/token", {
      grant_type: "authorization_code", resource, code: callback.searchParams.get("code")!,
      redirect_uri: config.redirectUri, code_verifier: verifier,
    });
    expect(exchange.statusCode).toBe(200);
    const token = exchange.json().access_token;
    expect(typeof token).toBe("string");
    const rpc = (name?: string, args?: object) => app.inject({
      method: "POST", url: "/mcp", headers: { host, authorization: "Bearer " + token,
        accept: "application/json, text/event-stream" },
      payload: { jsonrpc: "2.0", id: 1, method: name ? "tools/call" : "tools/list",
        params: name ? { name, arguments: args } : {} },
    });
    async function call(name: string, args: object) {
      const res = await rpc(name, args);
      expect(res.statusCode).toBe(200);
      const { result, error } = res.json();
      expect(!!error || !!result?.isError, name).toBe(false);
      return result.structuredContent;
    }
    async function card(name: string, args: object) {
      const response = await rpc(name, args);
      expect(response.statusCode).toBe(200);
      const result = response.json().result;
      const preview = result?._meta?.card;
      expect(!!preview?.proof, name).toBe(true);
      const visible = JSON.stringify([result.content, result.structuredContent]);
      expect(visible.includes(preview.proof)).toBe(false);
      if (preview.note) expect(visible.includes(JSON.stringify(preview.note.text).slice(1, -1))).toBe(false);
      if (name.startsWith("prepare_")) {
        expect(result.structuredContent.confirmUrl).toBe(origin + "/confirm/" + preview.id);
        expect(preview.timeZone).toBe(timeZone);
        expect(Date.parse(preview.expiresAt)).toBeGreaterThan(Date.now());
        expect(preview.dryRun).toBe(cardMode === "dry-run");
      }
      return preview;
    }
    async function denied(name: string, args: object) {
      const result = (await rpc(name, args)).json().result;
      expect(result?.isError, name).toBe(true);
      expect(!!result._meta?.card).toBe(false);
    }
    return { rpc, call, card, denied, revoke: () => post("/oauth/revoke", { token, token_type_hint: "access_token" }) };
  }
  function web(url: string, data?: Record<string, string> | URLSearchParams, cookie = owner.cookie, site = origin) {
    return app.inject({ method: data ? "POST" : "GET", url, headers: { host, cookie,
      ...(data && { origin: site, "content-type": form }) }, payload: data && new URLSearchParams(data).toString() });
  }
  const notes = () => db.collection("ThoughtRecord").find({ userId: owner.accountId }).toArray();
  async function close() {
    try {
      await app.close();
      expect(network.mock.calls.length).toBe(0);
      const ownerFilter = { userId: owner.accountId };
      const quota = await db.collection("ThoughtQuota").findOne(ownerFilter);
      expect(quota?.count ?? 0).toBe(0);
      expect(quota?.activeAttemptId ?? null).toBeNull();
      for (const note of await notes()) {
        expect(note.state).toBe("saved");
        expect(note.attemptCount).toBe(0);
        expect(note.attemptId ?? null).toBeNull();
      }
    } finally {
      network.mockRestore();
      await mongo.close();
    }
  }
  const exhaustQuota = () => db.collection("ThoughtQuota").insertOne({
    userId: owner.accountId, recordWindowStartedAt: new Date(), recordWindowCount: 10,
  });
  return { app, authorize, web, notes, other, close, network, exhaustQuota };
}

describe.skipIf(!isolated)("OAuth → MCP → Daylo 웹 확정", { timeout: 20_000 }, () => {
  it("ChatGPT 출처가 붙은 GET만 원래 확인 링크로 돌려보내고 인증과 POST 검증을 유지한다", async () => {
    const qa = await setup();
    try {
      const { call } = await qa.authorize("tasks:create");
      const { id } = await call("prepare_tasks", { timeZone, tasks: [{ date, title: "산책" }] });
      const url = "/confirm/" + id;
      const tagged = url + "?utm_source=chatgpt.com";
      const redirect = await qa.web(tagged);
      expect(redirect.statusCode).toBe(303);
      expect(redirect.headers.location).toBe(url);
      expect(redirect.headers["cache-control"]).toBe("no-store");
      expect(redirect.body).not.toContain("산책");
      expect((await qa.web(url, undefined, "")).headers.location).toBe("/account/login");
      expect((await qa.web(url, undefined, qa.other.cookie)).statusCode).toBe(403);
      const page = await qa.web(url);
      expect(page.body).toContain("산책");
      const cancel = { csrf: field(page.body, "csrf"), action: "cancel" };
      expect((await qa.web(tagged, cancel)).statusCode).toBe(403);
      for (const suffix of ["&confirmed=true", "&utm_source=chatgpt.com", ".example.org", "&next=https://example.org"]) {
        expect((await qa.web(tagged + suffix)).statusCode).toBe(403);
      }
      expect((await qa.web(url, cancel)).statusCode).toBe(200);
    } finally { await qa.close(); }
  });

  it("선택한 할 일만 한 번 저장하고 다른 계정의 조회 결과에는 포함하지 않는다", async () => {
    const qa = await setup();
    try {
      const { call, rpc } = await qa.authorize();
      const names = (await rpc()).json().result.tools.map((t: { name: string }) => t.name);
      expect(names.sort()).toEqual(["list_tasks", "prepare_note", "prepare_tasks"]);
      const tasks = [{ date, title: "산책하기", time: "08:15" }, { date, title: "책 읽기" }];
      const draft = await call("prepare_tasks", { timeZone, tasks });
      const url = "/confirm/" + draft.id;
      expect(draft.confirmUrl).toBe(origin + url);
      const page = await qa.web(url);
      expect(page.statusCode).toBe(200);
      expect(page.headers["referrer-policy"]).toBe("same-origin");
      expect(page.headers["cache-control"]).toBe("no-store");
      const csrf = field(page.body, "csrf");
      const review = await qa.web(url, { action: "review", csrf, ids: field(page.body, "ids") });
      expect(review.statusCode).toBe(200);
      for (const value of ["산책하기", date, "08:15", timeZone]) expect(review.body.includes(value)).toBe(true);
      expect(review.body.includes("책 읽기")).toBe(false);
      expect((await call("list_tasks", range)).tasks).toEqual([]);
      const final = { action: "confirm", csrf: field(review.body, "csrf"), proof: field(review.body, "proof") };
      const simultaneous = await Promise.all(Array.from({ length: 10 }, () => qa.web(url, final)));
      expect(simultaneous.map(res => res.statusCode)).toEqual(Array(10).fill(200));
      const retry = await qa.web(url, final);
      expect(retry.statusCode).toBe(200);
      expect(simultaneous.every(res => res.body === retry.body)).toBe(true);
      expect((await call("list_tasks", range)).tasks).toEqual([
        { title: "산책하기", date, scheduledAt: "2027-01-02T23:15:00.000Z", page: 1, done: false },
      ]);
      expect(await qa.notes()).toHaveLength(0);
      const repeated = { timeZone, tasks: [tasks[0]] };
      expect((await call("prepare_tasks", repeated)).tasks[0].duplicate).toBe(true);
      const writeOnly = await qa.authorize("tasks:create");
      expect((await writeOnly.call("prepare_tasks", repeated)).tasks[0]).not.toHaveProperty("duplicate");
      const other = await qa.authorize("tasks:read", qa.other);
      expect((await other.call("list_tasks", range)).tasks).toEqual([]);
      expect(qa.network.mock.calls.length).toBe(0);
    } finally { await qa.close(); }
  });

  it.each(["preview", "review"])("%s에서 화면에 표시된 취소 폼을 제출하면 요청이 폐기된다", async step => {
    const qa = await setup();
    try {
      const { call } = await qa.authorize();
      const { id } = await call("prepare_tasks", { timeZone, tasks: [{ date, title: "취소 테스트" }] });
      const url = "/confirm/" + id;
      const page = await qa.web(url);
      const csrf = field(page.body, "csrf");
      const { body } = step === "preview" ? page
        : await qa.web(url, { action: "review", csrf, ids: field(page.body, "ids") });
      // 실제 브라우저는 클릭한 버튼과 동일한 form 안의 hidden 및 선택된 checkbox도 제출한다.
      const cancel = body.match(/<form\b[^>]*>[\s\S]*?<\/form>/g)?.find(f => f.includes('value="cancel"'));
      expect(!!cancel).toBe(true);
      const inputs = Object.fromEntries(Array.from(cancel!.matchAll(/<input\b[^>]*>/g))
        .filter(([tag]) => tag.includes('"hidden"') || tag.includes("checked"))
        .map(([tag]) => [tag.match(/name="([^"]+)"/)![1], tag.match(/value="([^"]+)"/)![1]]));
      expect((await qa.web(url, { ...inputs, action: "cancel" })).statusCode).toBe(200);
      expect((await qa.web(url)).statusCode).toBe(403);
      expect((await call("list_tasks", range)).tasks).toEqual([]);
    } finally { await qa.close(); }
  });

  it("권한 누락, 임의 확정·계정 지정, 시간대 변경, 위조 선택을 거부한다", async () => {
    const qa = await setup();
    try {
      const { rpc, call } = await qa.authorize("tasks:create");
      const tasks = [{ date, title: "선택" }];
      const note = { date, text: "별도 메모" };
      const draft = { timeZone, tasks };
      for (const [name, args] of [
        ["prepare_tasks", { ...draft, note }], ["prepare_note", { timeZone, note }], ["list_tasks", range],
      ] as const) {
        const denied = (await rpc(name, args)).json().result;
        expect(denied.isError).toBe(true);
        expect(denied._meta["mcp/www_authenticate"][0]).toContain("insufficient_scope");
      }
      for (const input of [
        { ...draft, confirmed: true }, { ...draft, userId: qa.other.accountId },
        { ...draft, tasks: [{ ...tasks[0], id: randomUUID() }] }, { ...draft, timeZone: "UTC" },
      ]) {
        const { result, error } = (await rpc("prepare_tasks", input)).json();
        expect(!!error || !!result?.isError).toBe(true);
        expect(result?.structuredContent).toBeUndefined();
      }
      const { id, tasks: preview } = await call("prepare_tasks", draft);
      expect(preview).toHaveLength(1);
      expect(preview[0]).not.toHaveProperty("duplicate");
      const url = "/confirm/" + id;
      const { body } = await qa.web(url);
      const csrf = field(body, "csrf");
      const ids = field(body, "ids");
      expect((await qa.web(url, { action: "review", csrf, ids: randomUUID() })).statusCode).toBe(403);
      expect((await qa.web(url, { action: "review", csrf, ids, includeNote: "yes" })).statusCode).toBe(403);
      expect(await qa.notes()).toHaveLength(0);
    } finally { await qa.close(); }
  });

  it("메모 원문 보호, 웹 세션·동일 출처·CSRF·최신 선택 검증 후에만 메모 단독 저장", async () => {
    const qa = await setup();
    try {
      const { rpc, call } = await qa.authorize("notes:write");
      const note = { date, text: "  <script>danger()</script> & 메모\n " };
      const input = { timeZone, note };
      const { id } = await call("prepare_note", input);
      const url = "/confirm/" + id;
      const anonymous = await qa.web(url, undefined, "");
      expect(anonymous.statusCode).toBe(303);
      expect(anonymous.headers.location).toBe("/account/login");
      const wrongUser = await qa.web(url, undefined, qa.other.cookie);
      expect(wrongUser.statusCode).toBe(403);
      expect(wrongUser.body.includes("danger")).toBe(false);
      const { body } = await qa.web(url);
      expect(body.includes("<script>")).toBe(false);
      expect(body.includes("&lt;script&gt;danger()&lt;/script&gt; &amp; 메모")).toBe(true);
      const selection = { action: "review", csrf: field(body, "csrf"), includeNote: "yes" };
      const review = async () => {
        const res = await qa.web(url, selection);
        expect(res.statusCode).toBe(200);
        return { action: "confirm", csrf: field(res.body, "csrf"), proof: field(res.body, "proof") };
      };
      const stale = await review();
      const final = await review();
      const retry = await rpc("prepare_note", input);
      expect(retry.json().result.structuredContent.id).toBe(id);
      expect(retry.body.includes(final.proof)).toBe(false);
      expect((await qa.web(url, stale)).statusCode).toBe(403);
      expect((await qa.web(url, final, "")).statusCode).toBe(403);
      expect((await qa.web(url, final, qa.other.cookie)).statusCode).toBe(403);
      expect((await qa.web(url, final, undefined, "https://other.test")).statusCode).toBe(403);
      expect((await qa.web(url, { ...final, csrf: randomBytes(32).toString("base64url") })).statusCode).toBe(403);
      expect((await qa.web(url, { ...final, confirmed: "true" })).statusCode).toBe(403);
      expect(await qa.notes()).toHaveLength(0);
      expect((await qa.web(url, final)).statusCode).toBe(200);
      const saved = await qa.notes();
      expect(saved).toHaveLength(1);
      expect(saved[0].sourceText === note.text).toBe(true);
      expect((await qa.web(url)).body.includes("danger")).toBe(false);
      expect(qa.network.mock.calls.length).toBe(0);
    } finally { await qa.close(); }
  });

  it("OAuth 연결을 철회하면 승인 직전의 웹 요청도 저장되지 않는다", async () => {
    const qa = await setup();
    try {
      const { call, revoke, rpc } = await qa.authorize();
      const { id } = await call("prepare_note", { timeZone, note: { date, text: "철회 테스트" } });
      const url = "/confirm/" + id;
      const { body } = await qa.web(url);
      const review = await qa.web(url, { action: "review", csrf: field(body, "csrf"), includeNote: "yes" });
      const final = { action: "confirm", csrf: field(review.body, "csrf"), proof: field(review.body, "proof") };
      expect((await revoke()).statusCode).toBe(200);
      expect((await rpc()).statusCode).toBe(401);
      expect((await qa.web(url, final)).statusCode).toBe(403);
      expect(await qa.notes()).toHaveLength(0);
    } finally { await qa.close(); }
  });

  it.each([false, true])("두 개의 할 일과 메모를 검토하고 선택한 항목만 저장한다 (메모 선택 %s)", async include => {
    const qa = await setup();
    try {
      const { call } = await qa.authorize();
      const note = { date, text: "함께 저장할 메모" };
      const tasks = [{ date, title: "첫째" }, { date, title: "둘째" }];
      const { id } = await call("prepare_tasks", { timeZone, tasks, note });
      const url = "/confirm/" + id;
      const { body } = await qa.web(url);
      const checkbox = body.match(/<input[^>]+name="includeNote"[^>]*>/)?.[0];
      expect(checkbox).toBeDefined();
      expect(checkbox).not.toContain("checked");
      const selected = new URLSearchParams({ action: "review", csrf: field(body, "csrf") });
      for (const [, value] of body.matchAll(/name="ids" value="([^"]+)"/g)) selected.append("ids", value);
      expect(selected.getAll("ids")).toHaveLength(2);
      if (include) selected.set("includeNote", "yes");
      const review = await qa.web(url, selected);
      expect(review.statusCode).toBe(200);
      expect(review.body.includes(note.text)).toBe(include);
      expect(await qa.notes()).toHaveLength(0);
      const final = { action: "confirm", csrf: field(review.body, "csrf"), proof: field(review.body, "proof") };
      expect((await qa.web(url, final)).statusCode).toBe(200);
      expect((await call("list_tasks", range)).tasks).toMatchObject(tasks);
      expect(await qa.notes()).toHaveLength(include ? 1 : 0);
      expect(qa.network.mock.calls.length).toBe(0);
    } finally { await qa.close(); }
  });

  it("검토 후 같은 날짜에 다른 저장이 먼저 끝나거나 메모 한도에 도달하면 모두 롤백한다", async () => {
    const qa = await setup();
    try {
      const { call } = await qa.authorize();
      async function prepare(title: string, includeNote: boolean) {
        const { id } = await call("prepare_tasks", {
          timeZone, tasks: [{ date, title }], ...(includeNote && { note: { date, text: "함께 저장" } }),
        });
        const url = "/confirm/" + id;
        const { body } = await qa.web(url);
        const review = await qa.web(url, {
          action: "review", csrf: field(body, "csrf"), ids: field(body, "ids"), ...(includeNote && { includeNote: "yes" }),
        });
        expect(review.statusCode).toBe(200);
        return () => qa.web(url, { action: "confirm", csrf: field(review.body, "csrf"), proof: field(review.body, "proof") });
      }
      const first = await prepare("보류", true);
      const second = await prepare("먼저 확정", false);
      expect((await second()).statusCode).toBe(200);
      expect((await first()).statusCode).toBe(409);
      const third = await prepare("한도 초과", true);
      await qa.exhaustQuota();
      expect((await third()).statusCode).toBe(429);
      expect((await call("list_tasks", range)).tasks).toMatchObject([{ title: "먼저 확정" }]);
      expect(await qa.notes()).toHaveLength(0);
    } finally { await qa.close(); }
  });
});

describe.skipIf(!isolated)("OAuth → MCP → Daylo 카드", { timeout: 20_000 }, () => {
  const tasks = [{ date, title: "산책하기", time: "08:15" }, { date, title: "책 읽기" }];
  const note = { date, text: "별도 메모 원문" };

  it("메모 쓰기 권한만으로 메모를 한 번 저장하고 재호출 시 원문과 확인값을 재전송하지 않는다", async () => {
    const qa = await setup("local");
    try {
      const { card, rpc, call } = await qa.authorize("notes:write");
      const input = { timeZone, note };
      const { id, proof } = await card("prepare_note", input);
      const review = await card("daylo_review", { id, proof, ids: [], includeNote: true });
      expect(await call("daylo_confirm", { id, proof: review.proof })).toEqual({
        saved: true, dryRun: false, taskCount: 0, noteSaved: true,
      });
      const retry = await rpc("prepare_note", input);
      expect(!!retry.json().result.structuredContent.receipt).toBe(true);
      for (const secret of [note.text, proof, review.proof]) expect(retry.body.includes(secret)).toBe(false);
      expect((await qa.notes()).map(row => row.sourceText)).toEqual([note.text]);
    } finally { await qa.close(); }
  });

  it.each(["local", "dry-run"] as const)("%s에서 선택한 항목만 검토하고 중복 확정해도 한 번만 처리한다", async mode => {
    const qa = await setup(mode);
    try {
      const { card, call } = await qa.authorize();
      const draft = await card("prepare_tasks", { timeZone, tasks, note });
      expect(draft.tasks).toMatchObject(tasks);
      expect(draft.note).toEqual(note);
      const reviewed = await card("daylo_review", {
        id: draft.id, proof: draft.proof, ids: [draft.tasks[0].id], includeNote: true,
      });
      expect(reviewed.tasks).toEqual([draft.tasks[0]]);
      expect(reviewed.note).toEqual(note);
      expect(reviewed.id).toBe(draft.id);
      expect(reviewed.proof !== draft.proof).toBe(true);
      expect((await call("list_tasks", range)).tasks).toEqual([]);
      expect(await qa.notes()).toHaveLength(0);
      const confirm = () => call("daylo_confirm", { id: reviewed.id, proof: reviewed.proof });
      const results = await Promise.all([confirm(), confirm()]);
      const retry = await confirm();
      const saved = mode === "local";
      expect(retry).toEqual({ saved, dryRun: !saved, taskCount: saved ? 1 : 0, noteSaved: saved });
      expect(results).toEqual([retry, retry]);
      expect((await call("list_tasks", range)).tasks).toEqual(saved ? [
        { title: tasks[0].title, date, scheduledAt: "2027-01-02T23:15:00.000Z", page: 1, done: false },
      ] : []);
      expect((await qa.notes()).map(row => row.sourceText)).toEqual(saved ? [note.text] : []);
      if (saved) {
        const writeOnly = await qa.authorize("tasks:create");
        const next = await writeOnly.card("prepare_tasks", { timeZone, tasks: [tasks[0]] });
        expect(next.tasks[0]).not.toHaveProperty("duplicate");
        await writeOnly.denied("prepare_note", { timeZone, note });
      }
    } finally { await qa.close(); }
  });

  it("카드 전용 도구는 모델에 숨기고 검토 전 확정, 다른 연결·계정, 취소 후 확정을 거절한다", async () => {
    const qa = await setup("local");
    try {
      const owner = await qa.authorize();
      const tools = (await owner.rpc()).json().result.tools;
      for (const name of ["daylo_review", "daylo_confirm", "daylo_cancel"]) {
        expect(tools.find((tool: { name: string }) => tool.name === name)?._meta?.ui.visibility).toEqual(["app"]);
      }
      const anotherGrant = await qa.authorize();
      const otherAccount = await qa.authorize(undefined, qa.other);
      const { id, proof } = await owner.card("prepare_note", { timeZone, note });
      const select = { id, proof, ids: [], includeNote: true };
      await owner.denied("daylo_confirm", { id, proof });
      await anotherGrant.denied("daylo_review", select);
      await otherAccount.denied("daylo_review", select);
      const review = await owner.card("daylo_review", select);
      expect(review.tasks).toEqual([]);
      expect(review.note).toEqual(note);
      const final = { id, proof: review.proof };
      await owner.denied("daylo_review", select);
      await owner.denied("daylo_confirm", { id, proof });
      await anotherGrant.denied("daylo_confirm", final);
      await otherAccount.denied("daylo_cancel", final);
      await owner.call("daylo_cancel", final);
      await owner.denied("daylo_confirm", final);
      expect((await qa.web("/confirm/" + id)).statusCode).toBe(403);
      expect(await qa.notes()).toHaveLength(0);
    } finally { await qa.close(); }
  });

  it.each(["local", "dry-run"] as const)("%s에서 웹으로 선택을 바꾸면 이전 카드 확정은 무효이고 웹 선택만 저장된다", async mode => {
    const qa = await setup(mode);
    try {
      const { card, denied, call } = await qa.authorize();
      const { id, proof, tasks: items } = await card("prepare_tasks", { timeZone, tasks, note });
      await denied("daylo_review", { id, proof, ids: [], includeNote: true });
      await denied("daylo_review", { id, proof, ids: [randomUUID()], includeNote: false });
      const review = await card("daylo_review", { id, proof, ids: [items[1].id], includeNote: false });
      expect(review.note).toBeUndefined();
      expect(review.tasks).toEqual([items[1]]);
      const url = "/confirm/" + id;
      const page = await qa.web(url);
      const web = await qa.web(url, {
        action: "review", csrf: field(page.body, "csrf"), ids: field(page.body, "ids"), includeNote: "yes",
      });
      expect(web.statusCode).toBe(200);
      await denied("daylo_confirm", { id, proof: review.proof });
      expect(await qa.notes()).toHaveLength(0);
      const final = { action: "confirm", csrf: field(web.body, "csrf"), proof: field(web.body, "proof") };
      expect((await qa.web(url, final)).statusCode).toBe(200);
      expect((await call("list_tasks", range)).tasks).toMatchObject([{ title: tasks[0].title }]);
      expect((await qa.notes()).map(row => row.sourceText)).toEqual([note.text]);
    } finally { await qa.close(); }
  });
  it("본문 한도 초과와 JSON 오류는 원문을 반환하거나 앱 로그로 출력하지 않는다", async () => {
    const qa = await setup();
    const sentinel = randomUUID();
    const output = vi.spyOn(qa.app.log, "error");
    try {
      for (const [payload, expected] of [[sentinel, 400], [sentinel.repeat(2048), 413]] as const) {
        const response = await qa.app.inject({
          method: "POST", url: "/mcp", headers: {
            host, "content-type": "application/json", authorization: "Bearer " + sentinel, cookie: "test=" + sentinel,
          }, payload,
        });
        expect(response.statusCode).toBe(expected);
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(response.body).not.toContain(sentinel);
        expect(response.json()).toEqual({ error: "request_failed" });
      }
      expect(output).not.toHaveBeenCalled();
    } finally { output.mockRestore(); await qa.close(); }
  });

  it("웹에서 한 연결만 해제하면 같은 소유자의 다른 연결과 재연결은 유지되고 이전 확인은 거부된다", async () => {
    const qa = await setup();
    try {
      const original = await qa.authorize();
      const preview = await original.call("prepare_note", { timeZone, note });
      const page = await qa.web("/account");
      expect(page.statusCode).toBe(200);
      const grant = { id: field(page.body, "id"), csrf: field(page.body, "csrf") };
      const second = await qa.authorize();
      const other = await qa.authorize(undefined, qa.other);
      expect((await qa.web("/account/disconnect", grant, qa.other.cookie)).statusCode).toBeGreaterThanOrEqual(400);
      expect((await original.rpc()).statusCode).toBe(200);
      expect((await qa.web("/account/disconnect", grant)).statusCode).toBe(303);
      expect((await original.rpc()).statusCode).toBe(401);
      expect((await second.rpc()).statusCode).toBe(200);
      expect((await other.rpc()).statusCode).toBe(200);
      const fresh = await qa.authorize();
      expect((await fresh.call("prepare_note", { timeZone, note })).id).not.toBe(preview.id);
      expect((await qa.web("/confirm/" + preview.id)).statusCode).toBe(403);
      expect(await qa.notes()).toHaveLength(0);
    } finally { await qa.close(); }
  });

  it("연결을 바꿔도 같은 계정의 분당 준비 한도를 공유하고 다른 계정은 독립적이다", async () => {
    const qa = await setup();
    try {
      const first = await qa.authorize();
      const second = await qa.authorize();
      const other = await qa.authorize(undefined, qa.other);
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(Math.ceil(Date.now() / 60000) * 60000);
      for (let i = 0; i < 15; i++) await first.call("prepare_note", { timeZone, note });
      const blocked = await second.rpc("prepare_tasks", { timeZone, tasks });
      expect(blocked.statusCode).toBe(429);
      expect(blocked.headers["retry-after"]).toBe("60");
      expect(blocked.body).not.toContain(tasks[0].title);
      expect((await second.call("list_tasks", range)).tasks).toEqual([]);
      await other.call("prepare_note", { timeZone, note });
      vi.advanceTimersByTime(60_000);
      await second.call("prepare_tasks", { timeZone, tasks });
      expect(await qa.notes()).toHaveLength(0);
    } finally { vi.useRealTimers(); await qa.close(); }
  });

});
