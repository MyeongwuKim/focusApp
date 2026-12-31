import { createHash, randomBytes, randomUUID } from "node:crypto";
import formbody from "@fastify/formbody";
import { PrismaClient } from "@prisma/client";
import Fastify from "fastify";
import { MongoClient } from "mongodb";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { provisionReviewer, registerIdentity } from "./index.js";
import { deleteWebAccount, deletionCollection, deletionKey, guardDuration } from "../issuer/account-data.js";
import { resolveAccount } from "./accounts.js";
import * as social from "./social.js";

const url = process.env.DAYLO_TEST_MONGO_URL;
const local = !!url && /^mongodb:\/\/127\.0\.0\.1:\d+\/daylo_test_[a-zA-Z0-9_-]+\?replicaSet=daylo-test-rs$/.test(url);
const origin = "https://daylo.example.test";

describe.skipIf(!local)("웹 세션 격리 · 임시 MongoDB", () => {
  const prisma = new PrismaClient({ datasourceUrl: local ? url : "mongodb://127.0.0.1:1/unused" });
  const client = new MongoClient(local ? url! : "mongodb://127.0.0.1:1/unused");
  const db = client.db();
  const app = Fastify();
  let identity: Awaited<ReturnType<typeof registerIdentity>>;
  const revoke = vi.fn(async (_id: string) => {});
  const secret = randomBytes(32);
  const sub = randomUUID();
  const profile = { provider: "google" as const, sub, email: sub + "@example.test" };

  const testSubjects = new Set(["google", "apple"].map(p => p + ":" + createHash("sha256").update(sub).digest("hex")));
  beforeAll(async () => {
    await app.register(formbody);
    identity = await registerIdentity(app, {
      testSubjects,
      db, origin, secret, revoke, reviewerEnabled: true,
      google: { clientId: "web", clientSecret: "fixture" },
      apple: { clientId: "web", keyId: "key", teamId: "team", privateKey: "fixture" },
      termsUrl: origin + "/terms", privacyUrl: origin + "/privacy",
    });
    app.get("/test", async (req, reply) => {
      const id = await identity.login(req, reply, "/test");
      if (id) return { id };
      return reply;
    });
  });

  afterAll(async () => {
    const accounts = await prisma.account.findMany({ where: { providerUserId: { startsWith: sub } } });
    for (const { userId } of accounts) {
      await prisma.pushDeviceToken.deleteMany({ where: { userId } });
      await prisma.session.deleteMany({ where: { userId } });
      await prisma.account.deleteMany({ where: { userId } });
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await Promise.all([app.close(), client.close(), prisma.$disconnect()]);
  });

  const csrf = (body: string) => body.match(/name="csrf" value="([^"]+)"/)![1];
  const cookie = (res: { cookies: { name: string; value: string }[] }, name = "__Host-daylo-login") =>
    name + "=" + res.cookies.find(c => c.name === name)!.value;
  const post = (url: string, cookie: string, body: Record<string, string>, from = origin) =>
    app.inject({ method: "POST", url, headers: { cookie, origin: from, "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams(body).toString() });
  async function loginForm() {
    const res = await app.inject("/test");
    expect(res.statusCode).toBe(303);
    const id = cookie(res);
    const page = await app.inject({ url: "/account/login", headers: { cookie: id } });
    expect(page.headers["cache-control"]).toBe("no-store");
    expect(page.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    return { id, csrf: csrf(page.body) };
  }
  async function start(provider = "google") {
    const form = await loginForm();
    const res = await post("/account/start", form.id, { provider, csrf: form.csrf });
    const state = new URL(res.headers.location!).searchParams.get("state")!;
    return { state, id: cookie(res), res };
  }

  it("Apple form_post는 단기 쿠키와 state가 모두 일치해야 하며 가입 취소 시 쓰지 않는다", async () => {
    const mocked = vi.spyOn(social, "exchange").mockResolvedValue({ ...profile, provider: "apple" });
    const { id, state, res } = await start("apple");
    expect(res.cookies[0]).toMatchObject({ sameSite: "None", httpOnly: true, secure: true });
    const submit = (cookie: string, token: string) => post("/account/callback/apple", cookie,
      { code: "fixture", state: token }, "https://appleid.apple.com");
    expect((await submit("", state)).statusCode).toBe(401);
    expect((await submit(id, social.random())).statusCode).toBe(401);
    expect(mocked).not.toHaveBeenCalled();
    const signup = await submit(id, state);
    expect(signup.statusCode).toBe(200);
    expect((await submit(id, state)).statusCode).toBe(401);
    expect((await post("/account/signup", cookie(signup), { csrf: csrf(signup.body), cancel: "yes" })).statusCode).toBe(401);
    expect(await prisma.account.count({ where: { provider: "apple", providerUserId: sub } })).toBe(0);
  });

  it("허용되지 않은 제공자 sub로 가입 화면이나 계정을 만들지 않는다", async () => {
    const other = sub + "-denied";
    vi.spyOn(social, "exchange").mockResolvedValue({ ...profile, sub: other });
    const { id, state } = await start();
    const result = await app.inject({ url: "/account/callback/google?code=test&state=" + state, headers: { cookie: id } });
    expect(result.statusCode).toBe(401);
    expect(result.cookies.some(c => c.name === "__Host-daylo-web")).toBe(false);
    expect(await prisma.account.count({ where: { providerUserId: other } })).toBe(0);
  });

  it("명시적 가입 후 다시 로그인해도 모바일 세션·푸시·사용자 ID를 보존한다", async () => {
    vi.spyOn(social, "exchange").mockResolvedValue(profile);
    const callback = async () => {
      const { id, state } = await start();
      return app.inject({ url: "/account/callback/google?code=test&state=" + state, headers: { cookie: id } });
    };
    const signup = await callback();
    expect(await prisma.user.count({ where: { email: profile.email } })).toBe(0);
    const agreed = { csrf: csrf(signup.body), agree: "yes" };
    const responses = await Promise.all([1, 2].map(() => post("/account/signup", cookie(signup), agreed)));
    expect(responses.map(r => r.statusCode).sort()).toEqual([303, 401]);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: profile.email } });
    const userId = user.id;
    const session = await prisma.session.create({ data: { userId, token: social.random(), expiresAt: new Date(Date.now() + 60_000) } });
    const push = await prisma.pushDeviceToken.create({ data: { userId, platform: "ios", pushToken: social.random() } });
    const signedIn = await callback();
    const web = cookie(signedIn, "__Host-daylo-web");
    expect((await app.inject({ url: "/test", headers: { cookie: web } })).json()).toEqual({ id: userId });
    expect((await app.inject({ url: "/test", headers: { cookie: "__Host-daylo-web=" + session.token } })).statusCode).toBe(303);
    const granted = [...testSubjects];
    testSubjects.clear();
    try {
      expect(await identity.active(userId)).toBe(false);
      expect((await app.inject({ url: "/test", headers: { cookie: web } })).statusCode).toBe(303);
    } finally {
      for (const subject of granted) testSubjects.add(subject);
    }
    expect(await prisma.session.findMany({ where: { userId } })).toEqual([session]);
    expect(await prisma.pushDeviceToken.findMany({ where: { userId } })).toEqual([push]);
    await expect(resolveAccount(db, { ...profile, provider: "apple" }, true)).rejects.toThrow();
    expect(await prisma.user.findUnique({ where: { id: userId } })).toEqual(user);
  });

  it("같은 sub 동시 가입은 하나의 사용자만 만든다", async () => {
    const first = { ...profile, sub: sub + "-parallel", email: null };
    const users = await Promise.all([1, 2, 3].map(() => resolveAccount(db, first, true)));
    expect(new Set(users).size).toBe(1);
    expect(await prisma.account.count({ where: { providerUserId: first.sub } })).toBe(1);
  });

  it("탈퇴 전 시작한 인증의 지연 도착을 거절하고 이후의 명시적 가입은 허용한다", async () => {
    const original = { ...profile, sub: sub + "-deleted", email: null, startedAt: Date.now() - 2000,
      iat: Math.floor(Date.now() / 1000) - 2 };
    const userId = (await resolveAccount(db, original, true))!;
    await client.withSession(session => session.withTransaction(() => deleteWebAccount(db, session, userId)));
    const tombstones = db.collection<{ _id: string; expiresAt: Date }>(deletionCollection);
    const _id = deletionKey(original.provider, original.sub);
    const guard = (await tombstones.findOne({ _id }))!;
    expect(Object.keys(guard).sort()).toEqual(["_id", "expiresAt"]);
    const later = guard.expiresAt.getTime() - guardDuration + 2000;
    const iat = Math.floor(later / 1000);
    await expect(resolveAccount(db, { ...original, iat }, true)).rejects.toThrow("Sign in again");
    expect(await prisma.account.count({ where: { providerUserId: original.sub } })).toBe(0);
    const next = await resolveAccount(db, { ...original, startedAt: later, iat }, true);
    expect(next).toBeTruthy();
    expect(next).not.toBe(userId);
    await expect(resolveAccount(db, original, false)).rejects.toThrow("Sign in again");
    await tombstones.updateOne({ _id }, { $set: { expiresAt: new Date(0) } });
    expect(await resolveAccount(db, original, false)).toBe(next);
  });

  it("모바일에서 만든 계정은 웹에서 이메일이 없어도 같은 sub와 ID를 유지한다", async () => {
    const providerUserId = sub + "-native";
    const original = await prisma.user.create({
      data: {
        email: providerUserId + "@example.test",
        accounts: { create: { provider: "apple", providerUserId } },
      },
    });
    const result = await resolveAccount(db, { provider: "apple", sub: providerUserId, email: null }, false);
    expect(result).toBe(original.id);
    expect(await prisma.user.findUnique({ where: { id: original.id } })).toEqual(original);
  });

  it("이전 로그인 화면의 만료된 CSRF 요청은 TTL 정리 전에 거부한다", async () => {
    const form = await loginForm();
    const { sessionDigest } = await import("../../common/auth/session-token.js");
    const _id = sessionDigest(form.id.split("=")[1])!;
    await db.collection<{ _id: string; expiresAt: Date }>("McpLoginFlow").updateOne({ _id },
      { $set: { expiresAt: new Date(0) } });
    const response = await post("/account/start", form.id, { provider: "google", csrf: form.csrf });
    expect(response.statusCode).toBe(401);
  });

  it("심사 자격은 CSRF·Origin·일회성을 검사하고 비활성화 즉시 세션을 거절한다", async () => {
    const username = randomUUID();
    const password = social.random();
    const accountId = await provisionReviewer(db, username, password);
    const form = await loginForm();
    const data = { username, password, csrf: form.csrf };
    const route = "/account/reviewer";
    expect((await post(route, form.id, data, "https://other.test")).statusCode).toBe(401);
    expect((await post(route, form.id, { ...data, csrf: social.random() })).statusCode).toBe(401);
    const result = await post(route, form.id, data);
    expect(result.statusCode).toBe(303);
    expect((await post(route, form.id, data)).statusCode).toBe(401);
    const access = () => app.inject({ url: "/test", headers: { cookie: cookie(result, "__Host-daylo-web") } });
    expect((await access()).json()).toEqual({ id: accountId });
    expect(accountId).toMatch(/^demo:/);
    // 같은 DB와 키를 쓰는 심사 종료 후 서버에서도 기존 세션과 신규 로그인을 모두 막는다.
    const closed = Fastify();
    try {
      await closed.register(formbody);
      const auth = await registerIdentity(closed, { db, origin, secret, revoke, testSubjects,
        google: { clientId: "web", clientSecret: "fixture" } });
      closed.get("/test", async (req, reply) => (await auth.login(req, reply, "/test")) ?? reply);
      const previous = await closed.inject({ url: "/test", headers: { cookie: cookie(result, "__Host-daylo-web") } });
      expect(previous.statusCode).toBe(303);
      expect(await auth.active(accountId)).toBe(false);
      const loginCookie = cookie(previous);
      const page = await closed.inject({ url: "/account/login", headers: { cookie: loginCookie } });
      expect(page.body.includes("Google")).toBe(true);
      expect(page.body.includes(route)).toBe(false);
      const denied = await closed.inject({ method: "POST", url: route,
        headers: { cookie: loginCookie, origin, "content-type": "application/x-www-form-urlencoded" },
        payload: new URLSearchParams({ ...data, csrf: csrf(page.body) }).toString() });
      expect(denied.statusCode).toBe(404);
    } finally {
      await closed.close();
    }
    await identity.disableReviewer(accountId);
    expect(revoke).toHaveBeenCalledWith(accountId);
    expect(await identity.active(accountId)).toBe(false);
    expect((await access()).statusCode).toBe(303);
    const fresh = await loginForm();
    expect((await post(route, fresh.id, { ...data, csrf: fresh.csrf })).statusCode).toBe(401);
  });
});
