import { createHash, randomBytes, randomUUID } from "node:crypto";
import formbody from "@fastify/formbody";
import Fastify from "fastify";
import { MongoClient, ObjectId } from "mongodb";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { sessionDigest } from "../../common/auth/session-token.js";
import { resolveAccount, sessions } from "./accounts.js";
import { registerIdentity } from "./index.js";
import * as social from "./social.js";

const url = process.env.DAYLO_TEST_MONGO_URL;
const local = !!url && /^mongodb:\/\/127\.0\.0\.1:\d+\/daylo_test_[a-zA-Z0-9_-]+\?replicaSet=daylo-test-rs$/.test(url);
const origin = "https://daylo.example.test";

describe.skipIf(!local)("웹 계정 관리 · 격리된 사용자", () => {
  const client = new MongoClient(local ? url! : "mongodb://127.0.0.1:1/unused");
  const db = client.db("daylo_test_" + randomUUID());
  const app = Fastify();
  const testSubjects = new Set<string>();
  const id = "a".repeat(64);
  const disconnect = vi.fn(async (_accountId: string, _id: string) => {});
  beforeAll(async () => {
    await Promise.all([
      db.collection("User").createIndex({ email: 1 }, { unique: true }),
      db.collection("Account").createIndex({ provider: 1, providerUserId: 1 }, { unique: true }),
    ]);
    await app.register(formbody);
    await registerIdentity(app, {
      db, origin, testSubjects, secret: randomBytes(32), deleteEnabled: true,
      connections: async () => [{ id, createdAt: new Date().toISOString(), expiresAt: new Date().toISOString(), scopes: ["tasks:read"] }],
      disconnect, revoke: async () => {},
      google: { clientId: "web", clientSecret: "fixture" },
      apple: { clientId: "web", teamId: "team", keyId: "key", privateKey: "fixture" },
    });
  });
  afterEach(() => { vi.restoreAllMocks(); });
  afterAll(async () => {
    await app.close();
    await db.dropDatabase();
    await client.close();
  });

  const post = (url: string, cookie: string, payload: Record<string,string>, from = origin) =>
    app.inject({ method: "POST", url, headers: { cookie, origin: from, "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams(payload).toString() });
  const get = (url: string, cookie: string) => app.inject({ url, headers: { cookie } });
  const transient = (response: { cookies: { name: string; value: string }[] }) =>
    "__Host-daylo-login=" + response.cookies.find(c => c.name === "__Host-daylo-login")!.value;
  const csrf = (body: string, action: string) =>
    body.split('action="/account/' + action + '"')[1].match(/name="csrf" value="([^"]+)"/)![1];
  const confirm = "/account/delete/confirm";

  async function setup(provider: social.Provider = "google") {
    const profile = { provider, sub: randomUUID(), email: null };
    testSubjects.add(provider + ":" + createHash("sha256").update(profile.sub).digest("hex"));
    const accountId = (await resolveAccount(db, profile, true))!;
    const userId = new ObjectId(accountId);
    async function open() {
      const raw = social.random();
      await sessions(db).insertOne({ accountId, _id: sessionDigest(raw)!, label: "fixture", expiresAt: new Date(Date.now() + 60_000) });
      return "__Host-daylo-web=" + raw;
    }
    const web = await open();
    const page = await get("/account", web);
    expect(page.statusCode).toBe(200);
    const start = async () => {
      const response = await post("/account/delete/start", web, { csrf: csrf(page.body, "delete/start") });
      const state = new URL(response.headers.location!).searchParams.get("state")!;
      const token = transient(response);
      return () => provider === "apple"
        ? post("/account/callback/apple", token, { state, code: "test" }, "https://appleid.apple.com")
        : get("/account/callback/google?code=test&state=" + state, token + "; " + web);
    };
    async function proof() {
      const callback = await start();
      const response = await callback();
      expect(response.statusCode).toBe(303);
      expect(response.headers.location).toBe(confirm);
      expect((await callback()).statusCode).toBe(401);
      const flow = transient(response);
      const cookie = flow + "; " + web;
      const page = await get(confirm, cookie);
      expect(page.statusCode).toBe(200);
      return { flow, cookie, body: { decision: "delete", csrf: csrf(page.body, "delete/confirm") } };
    }
    return { web, open, profile, accountId, userId, page, start, proof };
  }

  it("웹 연결 해제는 현재 사용자와 연결 ID에 묶이고 로그아웃은 현재 세션만 폐기한다", async () => {
    const a = await setup();
    const b = await setup();
    const body = { id, csrf: csrf(a.page.body, "disconnect") };
    const path = "/account/disconnect";
    expect((await post(path, b.web, body)).statusCode).toBe(401);
    expect((await post(path, a.web, { ...body, id: "b".repeat(64) })).statusCode).toBe(401);
    expect((await post(path, a.web, body, "https://example.test")).statusCode).toBe(401);
    expect(disconnect).not.toHaveBeenCalled();
    expect((await post(path, a.web, body)).statusCode).toBe(303);
    expect(disconnect).toHaveBeenCalledWith(a.accountId, id);
    expect((await post("/account/logout", a.web, { csrf: csrf(a.page.body, "logout") })).statusCode).toBe(303);
    expect((await get("/account", a.web)).statusCode).toBe(303);
    expect((await get("/account", b.web)).statusCode).toBe(200);
  });

  it("다른 소셜 계정 재인증, 세션 변경, 교차 출처와 취소 뒤 삭제를 거부한다", async () => {
    const a = await setup();
    const b = await setup();
    const auth = vi.spyOn(social, "reauthenticate").mockResolvedValue({ profile: b.profile, credential: undefined });
    expect((await (await a.start())()).statusCode).toBe(401);
    auth.mockResolvedValue({ profile: a.profile, credential: undefined });
    const { flow, cookie, body } = await a.proof();
    for (const other of [b.web, await a.open(), ""]) {
      expect((await post(confirm, flow + "; " + other, body)).statusCode).toBe(401);
    }
    expect((await post(confirm, cookie, body, "https://example.test")).statusCode).toBe(401);
    expect((await post(confirm, cookie, { ...body, decision: "cancel" })).statusCode).toBe(303);
    expect((await post(confirm, cookie, body)).statusCode).toBe(401);
    expect((await get("/account", a.web)).statusCode).toBe(200);
  });

  it("웹 세션이 끝났거나 재인증 증명이 만료되면 최종 확인을 거절한다", async () => {
    const a = await setup();
    vi.spyOn(social, "reauthenticate").mockResolvedValue({ profile: a.profile, credential: undefined });
    const expired = await a.proof();
    const _id = sessionDigest(expired.flow.split("=")[1])!;
    await db.collection<{ _id: string; expiresAt: Date }>("McpLoginFlow").updateOne({ _id }, { $set: { expiresAt: new Date(0) } });
    expect((await post(confirm, expired.cookie, expired.body)).statusCode).toBe(401);
    const valid = await a.proof();
    await sessions(db).deleteMany({ accountId: a.accountId });
    expect((await post(confirm, valid.cookie, valid.body)).statusCode).toBe(401);
    expect(await db.collection("User").countDocuments({ _id: a.userId })).toBe(1);
  });

  it("Apple 철회 실패 시에도 본인 데이터만 한 번 삭제하고 수동 해제를 안내한다", async () => {
    const a = await setup("apple");
    const b = await setup();
    const credential = { token: social.random(), hint: "refresh_token" as const };
    vi.spyOn(social, "reauthenticate").mockResolvedValue({ profile: a.profile, credential });
    const revoke = vi.spyOn(social, "revokeApple").mockResolvedValue(false);
    const second = await a.open();
    const { cookie, body } = await a.proof();
    expect(revoke).not.toHaveBeenCalled();
    expect(JSON.stringify(await db.collection("McpLoginFlow").find().toArray()).includes(credential.token)).toBe(false);
    const results = await Promise.all([post(confirm, cookie, body), post(confirm, cookie, body)]);
    expect(results.map(result => result.statusCode).sort()).toEqual([200, 401]);
    expect(results.find(result => result.statusCode === 200)!.body).toContain("support.apple.com");
    expect(revoke).toHaveBeenCalledTimes(1);
    expect(revoke.mock.calls[0][1]?.token === credential.token).toBe(true);
    expect(await db.collection("User").countDocuments({ _id: a.userId })).toBe(0);
    expect(await db.collection("Account").countDocuments({ userId: a.userId })).toBe(0);
    expect((await get("/account", second)).statusCode).toBe(303);
    expect((await get("/account", b.web)).statusCode).toBe(200);
  });
});
