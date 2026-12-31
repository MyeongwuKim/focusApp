import { createHash, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import formBody from "@fastify/formbody";
import { MongoClient } from "mongodb";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { deleteWebAccount, ownerTag } from "./account-data.js";
import { oauthStorage } from "./storage.js";
import { createIssuer } from "./index.js";

const uri = process.env.DAYLO_TEST_MONGO_URL;
const isolated = uri && /^mongodb:\/\/127\.0\.0\.1:\d+\/daylo_test_[a-zA-Z0-9_-]+\?replicaSet=daylo-test-rs$/.test(uri);

// 실제 provider와 두 Fastify 인스턴스를 사용하되 웹 로그인 결과와 OAuth client는 모의한다.
describe.skipIf(!isolated)("Daylo MCP authorization", () => {
  const host = "mcp.example.test";
  const origin = "https://" + host;
  const resource = origin + "/mcp";
  const redirectUri = "https://client.example.test/redirect";
  const clientId = "test-client";
  const clientSecret = randomBytes(32).toString("hex");
  const authorization = "Basic " + Buffer.from(clientId + ":" + clientSecret).toString("base64");
  const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "jwk" });
  const secret = randomBytes(32);
  const apps = [Fastify(), Fastify()];
  const mongo = new MongoClient(isolated ? uri! : "mongodb://127.0.0.1:1");
  const db = mongo.db();
  const accountId = "demo:" + randomUUID();
  let principal = accountId;
  let enabled = true;
  let issuer: Awaited<ReturnType<typeof createIssuer>>;
  beforeAll(async () => {
    for (const app of apps) {
      await app.register(formBody);
      issuer = await createIssuer(app, {
        db, origin, clientId, clientSecret, redirectUri, secret,
        jwks: { keys: [{ ...key, kid: "dev" }] },
        login: async () => principal, logout: async () => {},
        active: async id => enabled && id === accountId,
      });
      await app.ready();
    }
  });
  afterAll(async () => {
    await Promise.all(apps.map(app => app.close()));
    await mongo.close();
  });

  function request(extra: Record<string, string> = {}) {
    const verifier = randomBytes(48).toString("base64url");
    const query = new URLSearchParams({
      client_id: clientId, response_type: "code", scope: "tasks:read tasks:create", resource,
      redirect_uri: redirectUri, code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      state: randomUUID(), ...extra,
    });
    return { verifier, url: "/oauth/authorize?" + query };
  }

  function post(app: FastifyInstance, url: string, data: Record<string, string>, cookie = "") {
    return app.inject({
      method: "POST", url, payload: new URLSearchParams(data).toString(),
      headers: { host, cookie, ...(url === "/oauth/consent" ? { origin } : { authorization }), "content-type": "application/x-www-form-urlencoded" },
    });
  }

  async function consent(scope?: string) {
    const { verifier, url } = request(scope ? { scope } : {});
    const redirect = await apps[0].inject({ url, headers: { host } });
    expect(redirect.statusCode).toBe(303);
    const cookie = redirect.cookies.map(c => c.name + "=" + c.value).join("; ");
    const page = await apps[1].inject({ url: "/oauth/consent", headers: { host, cookie } });
    expect(page.headers["referrer-policy"]).toBe("same-origin");
    expect(page.headers["content-security-policy"]).toContain("form-action 'self' https://client.example.test");
    const csrf = page.body.match(/name="csrf" value="([^"]+)"/)?.[1];
    expect(csrf).toBeTruthy();
    const submit = (decision: string, proof = csrf!) =>
      post(apps[0], "/oauth/consent", { csrf: proof, decision }, cookie);
    const finish = async (decision: string) => {
      const next = await submit(decision);
      expect(next.statusCode).toBe(303);
      const target = new URL(next.headers.location!);
      const last = await apps[1].inject({ url: target.pathname, headers: { host, cookie } });
      expect(last.statusCode).toBe(303);
      const callback = new URL(last.headers.location!);
      expect(callback.searchParams.get("iss")).toBe(origin);
      expect(callback.searchParams.get("state")).toBe(new URL(url, origin).searchParams.get("state"));
      return callback.searchParams;
    };
    return { finish, submit, verifier };
  }

  async function codeExchange(scope?: string) {
    const { finish, verifier } = await consent(scope);
    const code = (await finish("allow")).get("code");
    expect(code).toBeTruthy();
    return { grant_type: "authorization_code", resource, code: code!, code_verifier: verifier, redirect_uri: redirectUri };
  }
  const exchange = (payload: Record<string, string>) => post(apps[0], "/oauth/token", payload);
  const refresh = (refresh_token: string) => exchange({ refresh_token, resource, grant_type: "refresh_token" });

  it.each(["/oauth/token", "/oauth/revoke"])("%s 폼 크기와 중복 필드를 검증한다", async url => {
    const form = "application/x-www-form-urlencoded";
    const send = (payload: string, type = form) => apps[0].inject({
      method: "POST", url, payload, headers: { host, authorization, "content-type": type },
    });
    const valid = url === "/oauth/token"
      ? new URLSearchParams(await codeExchange()).toString()
      : "token=unknown";
    const boundary = (valid + "&padding=").padEnd(56 * 1024, "x");
    expect((await send("{}", "application/json")).statusCode).toBe(415);
    expect((await send(boundary + "x")).statusCode).toBe(413);
    expect((await send(valid + "&extra=1&%65xtra=2")).statusCode).toBe(400);
    expect((await send(boundary)).statusCode).toBe(200);
  });

  it("refresh 직접 철회 시 같은 연결만 종료하고 다른 연결은 유지한다", async () => {
    const first = (await exchange(await codeExchange())).json();
    const other = (await exchange(await codeExchange())).json();
    expect(await issuer.verify(first.access_token)).toBeTruthy();
    const revoked = await post(apps[1], "/oauth/revoke", { token: first.refresh_token, token_type_hint: "refresh_token" });
    expect(revoked.statusCode).toBe(200);
    expect(await issuer.verify(first.access_token)).toBeNull();
    expect((await refresh(first.refresh_token)).statusCode).toBe(400);
    expect(await issuer.verify(other.access_token)).toBeTruthy();
    expect((await refresh(other.refresh_token)).statusCode).toBe(200);
  });

  it("고정 issuer와 S256만 게시하고 잘못된 client, resource, redirect, PKCE, scope를 거절한다", async () => {
    const metadata = await apps[0].inject({ url: "/.well-known/oauth-authorization-server",
      headers: { host, "x-forwarded-host": "wrong.example.test" } });
    expect(metadata.json()).toMatchObject({
      issuer: origin, authorization_endpoint: origin + "/oauth/authorize",
      code_challenge_methods_supported: ["S256"], authorization_response_iss_parameter_supported: true,
      scopes_supported: ["tasks:read", "tasks:create", "notes:write"],
    });
    const invalid: Record<string, string>[] = [{ resource: "https://wrong.test" }, { code_challenge_method: "plain" },
      { client_id: "unregistered-client" }, { scope: "unknown" }, { redirect_uri: redirectUri + "/other" }];
    for (const overrides of invalid) {
      const result = await apps[0].inject({ url: request(overrides).url, headers: { host } });
      expect(result.cookies.some(c => c.name === "_interaction")).toBe(false);
      expect(result.statusCode >= 400 || result.headers.location?.includes("error=")).toBe(true);
    }
  });

  it("브라우저 계정 변경, CSRF 및 동의 거절 시 코드를 발급하지 않는다", async () => {
    const { submit, finish } = await consent();
    expect((await submit("allow", "bogus")).statusCode).toBe(403);
    principal = "another";
    try {
      expect((await submit("deny")).statusCode).toBe(403);
    } finally { principal = accountId; }
    const result = await finish("deny");
    expect(result.get("error")).toBe("access_denied");
    expect(result.get("code")).toBeNull();
  });

  it("동일 코드를 한 번만 소비하고 재사용 시 grant를 폐기한다", async () => {
    const params = await codeExchange();
    expect((await exchange({ ...params, resource: origin })).statusCode).toBe(400);
    expect((await exchange({ ...params, code_verifier: randomBytes(48).toString("base64url") })).statusCode).toBe(400);
    const first = await exchange(params);
    expect(first.statusCode, first.statusCode === 400 ? first.json().error_description : "").toBe(200);
    const { access_token } = first.json();
    expect(await issuer.verify(access_token)).toMatchObject({ accountId, scopes: ["tasks:read", "tasks:create"] });
    expect((await exchange(params)).statusCode).toBe(400);
    expect(await issuer.verify(access_token)).toBeNull();
  });

  it("토큰을 암호화하고 refresh 회전·재사용 감지 시 전체 family를 차단한다", async () => {
    const { access_token, refresh_token } = (await exchange(await codeExchange())).json();
    expect(await issuer.verify(refresh_token)).toBeNull();
    const stored = await db.collection("McpAuthorization").find().toArray();
    const serialized = JSON.stringify(stored);
    for (const value of [access_token, refresh_token, accountId]) expect(serialized.includes(value)).toBe(false);
    const renewed = await refresh(refresh_token);
    expect(renewed.statusCode).toBe(200);
    const tokens = renewed.json();
    expect(tokens.refresh_token !== refresh_token).toBe(true);
    expect(await issuer.verify(tokens.access_token)).toBeTruthy();
    expect((await refresh(refresh_token)).statusCode).toBe(400);
    expect(await issuer.verify(tokens.access_token)).toBeNull();
    expect((await refresh(tokens.refresh_token)).statusCode).toBe(400);
  });

  it.each(["tasks:read", "tasks:read tasks:create notes:write"])(
    "15분 뒤 웹 로그인 없이 동의한 권한만 갱신하고 이전 refresh 재사용을 차단한다 · %s", async scope => {
      const original = (await exchange(await codeExchange(scope))).json();
      const access = await issuer.verify(original.access_token);
      expect(access?.scopes).toEqual(scope.split(" "));
      const now = Date.now();
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        vi.setSystemTime(now + 901_000);
        expect(await issuer.verify(original.access_token)).toBeNull();
        const response = await refresh(original.refresh_token);
        expect(response.statusCode).toBe(200);
        const renewed = response.json();
        expect(renewed.refresh_token !== original.refresh_token).toBe(true);
        expect(await issuer.verify(renewed.access_token)).toEqual(access);
        expect((await refresh(original.refresh_token)).statusCode).toBe(400);
        expect(await issuer.verify(renewed.access_token)).toBeNull();
        expect((await refresh(renewed.refresh_token)).statusCode).toBe(400);
      } finally { vi.useRealTimers(); }
    });

  it("TTL 정리 전에도 15분 지난 토큰 및 30일 지난 refresh를 거부한다", async () => {
    const { access_token, refresh_token } = (await exchange(await codeExchange())).json();
    expect(await issuer.verify(access_token)).toBeTruthy();
    const now = Date.now();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(now + 901_000);
      expect(await issuer.verify(access_token)).toBeNull();
      vi.setSystemTime(now + 31 * 86400_000);
      expect((await refresh(refresh_token)).statusCode).toBe(400);
    } finally { vi.useRealTimers(); }
  });

  it("30일 이내에 계속 갱신해도 동의 후 90일이 되면 해당 연결로 접근할 수 없다", async () => {
    let tokens = (await exchange(await codeExchange())).json();
    const now = Date.now();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      for (const days of [29, 58, 87, 89]) {
        vi.setSystemTime(now + days * 86400_000);
        const renewed = await refresh(tokens.refresh_token);
        expect(renewed.statusCode).toBe(200);
        tokens = renewed.json();
      }
      vi.setSystemTime(now + 90 * 86400_000 - 60000);
      tokens = (await refresh(tokens.refresh_token)).json();
      expect(await issuer.verify(tokens.access_token)).toBeTruthy();
      vi.setSystemTime(now + 90 * 86400_000 + 1000);
      expect(await issuer.verify(tokens.access_token)).toBeNull();
      expect((await refresh(tokens.refresh_token)).statusCode).toBe(400);
    } finally { vi.useRealTimers(); }
  });

  it("연결 목록에는 권한과 기한만 표시하고 본인 연결만 선택적으로 해제한다", async () => {
    const first = (await exchange(await codeExchange("tasks:create"))).json();
    const second = (await exchange(await codeExchange())).json();
    const access = (await issuer.verify(first.access_token))!;
    const id = issuer.family(access.grantId);
    const list = await issuer.connections(accountId);
    expect(list.find(item => item.id === id)).toEqual({
      id, scopes: ["tasks:create"], createdAt: expect.any(String), expiresAt: expect.any(String),
    });
    await issuer.disconnect("demo:" + randomUUID(), id);
    expect(await issuer.verify(first.access_token)).toEqual(access);
    await issuer.disconnect(accountId, id);
    expect(await issuer.verify(first.access_token)).toBeNull();
    expect((await refresh(first.refresh_token)).statusCode).toBe(400);
    expect(await issuer.verify(second.access_token)).toBeTruthy();
  });

  it("이전 연결의 색인을 복구하고 탈퇴·연결 해제 후 늦게 도착하는 자격 발급을 거부한다", async () => {
    const user = await db.collection("User").insertOne({ email: randomUUID() + "@example.test" });
    const accountId = user.insertedId.toHexString();
    const tag = ownerTag(accountId);
    const grantId = randomUUID();
    const storage = await oauthStorage(db, secret, origin);
    const family = storage.family(grantId);
    const grants = db.collection<{ _id: string; ownerTag?: string }>("McpAuthorization");
    await storage.adapter("Grant").upsert(grantId, { accountId, iat: Math.floor(Date.now() / 1000) }, 3600);
    await grants.updateOne({ _id: family }, { $unset: { ownerTag: "", createdAt: "", scopes: "" } });
    await oauthStorage(db, secret, origin);
    expect(await grants.countDocuments({ _id: family, ownerTag: tag })).toBe(1);
    const issue = () => storage.adapter("RefreshToken").upsert(randomUUID(), { accountId, grantId }, 3600);
    const [, revoke] = await Promise.allSettled([issue(), storage.disconnect(accountId, family)]);
    expect(revoke.status).toBe("fulfilled");
    await expect(issue()).rejects.toThrow();
    expect(await grants.countDocuments({ ownerTag: tag })).toBe(0);
    await mongo.withSession(session => session.withTransaction(() => deleteWebAccount(db, session, accountId)));
    await expect(storage.adapter("Grant").upsert(randomUUID(), { accountId }, 3600)).rejects.toThrow();
    expect(await grants.countDocuments({ ownerTag: tag })).toBe(0);
  });

  it("병렬 refresh에서 두 번째 소비가 감지되면 승자 토큰도 거절한다", async () => {
    const { refresh_token } = (await exchange(await codeExchange())).json();
    const responses = await Promise.all([refresh(refresh_token), refresh(refresh_token)]);
    expect(responses.map(r => r.statusCode).sort()).toEqual([200, 400]);
    const renewed = responses.find(r => r.statusCode === 200)!.json();
    expect(await issuer.verify(renewed.access_token)).toBeNull();
    expect((await refresh(renewed.refresh_token)).statusCode).toBe(400);
  });

  it("기존 사용자 비활성화, 전용 token 철회 및 사용자 연결 해제를 즉시 반영한다", async () => {
    const first = (await exchange(await codeExchange())).json();
    const second = (await exchange(await codeExchange())).json();
    enabled = false;
    try {
      expect(await issuer.verify(first.access_token)).toBeNull();
      expect((await refresh(first.refresh_token)).statusCode).toBe(400);
    } finally { enabled = true; }
    const revoked = await post(apps[1], "/oauth/revoke", { token: first.access_token });
    expect(revoked.statusCode).toBe(200);
    expect(await issuer.verify(first.access_token)).toBeNull();
    expect((await refresh(first.refresh_token)).statusCode).toBe(400);
    expect(await issuer.verify(second.access_token)).toBeTruthy();
    await issuer.revoke(accountId);
    expect(await issuer.verify(second.access_token)).toBeNull();
    expect((await refresh(second.refresh_token)).statusCode).toBe(400);
  });
});
