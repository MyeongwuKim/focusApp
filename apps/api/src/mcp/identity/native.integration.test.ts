import { createHash, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import formbody from "@fastify/formbody";
import { PrismaClient } from "@prisma/client";
import Fastify from "fastify";
import { SignJWT } from "jose";
import { MongoClient } from "mongodb";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { registerIdentity } from "./index.js";
import { random, type Provider } from "./social.js";

const url = process.env.DAYLO_TEST_MONGO_URL;
const isolated = url && /^mongodb:\/\/127\.0\.0\.1:\d+\/daylo_test_[a-zA-Z0-9_-]+\?replicaSet=daylo-test-rs$/.test(url);
const origin = "https://mcp.example.test";

// 외부 공급자 대신 합성 키로 서명한다. 앱과 웹은 서로 다른 audience와 실제 인증 라우트를 사용한다.
describe.skipIf(!isolated)("앱 ↔ MCP 계정 일치 · 임시 MongoDB", () => {
  const uri = isolated ? url! : "mongodb://127.0.0.1:1/unused";
  const prisma = new PrismaClient({ datasourceUrl: uri });
  const mongo = new MongoClient(uri);
  const native = Fastify();
  const web = Fastify();
  const subjects = new Set<string>();
  const prefix = randomUUID();
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const codes = new Map<string, { endpoint: string; token: string }>();
  const nonces: string[] = [];

  beforeAll(async () => {
    vi.doMock("../../common/prisma.js", () => ({ prisma }));
    vi.doMock("../../config/env.js", () => ({ env: {
      GOOGLE_CLIENT_ID: "google-app", APPLE_CLIENT_IDS: ["apple-app"], AUTH_SESSION_TTL_DAYS: 30,
    } }));
    vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit) => {
      if (init.method === "POST") {
        const code = (init.body as URLSearchParams).get("code")!;
        const exchange = codes.get(code);
        codes.delete(code);
        if (!exchange || String(input) !== exchange.endpoint) return new Response(null, { status: 400 });
        return Response.json({ id_token: exchange.token });
      }
      if (!["https://appleid.apple.com/auth/keys", "https://www.googleapis.com/oauth2/v3/certs"].includes(String(input))) {
        throw new Error("Unexpected request");
      }
      return Response.json({ keys: [{ ...rsa.publicKey.export({ format: "jwk" }), kid: "test" }] });
    });
    const { registerAuthRoute } = await import("../../modules/auth/auth.route.js");
    await registerAuthRoute(native);
    await web.register(formbody);
    const identity = await registerIdentity(web, {
      db: mongo.db(), origin, testSubjects: subjects, secret: randomBytes(32), revoke: async () => {},
      google: { clientId: "google-web", clientSecret: "fixture" },
      apple: { clientId: "apple-web", teamId: "team", keyId: "key",
        privateKey: generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "pem", type: "pkcs8" }).toString() },
      termsUrl: origin + "/terms", privacyUrl: origin + "/privacy",
    });
    web.get("/test", async (req, reply) => {
      const userId = await identity.login(req, reply, "/test");
      return userId ? { userId } : reply;
    });
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    vi.doUnmock("../../common/prisma.js");
    vi.doUnmock("../../config/env.js");
    const accounts = await prisma.account.findMany({ where: { providerUserId: { startsWith: prefix } } });
    const ids = accounts.map(a => a.userId);
    const where = { userId: { in: ids } };
    await mongo.db().collection("McpWebSession").deleteMany({ accountId: { $in: ids } });
    await prisma.oAuthNonce.deleteMany({ where: { id: { in: nonces } } });
    await prisma.pushDeviceToken.deleteMany({ where });
    await prisma.session.deleteMany({ where });
    await prisma.account.deleteMany({ where });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await Promise.all([native.close(), web.close(), mongo.close(), prisma.$disconnect()]);
  });

  function persona(provider: Provider) {
    const sub = prefix + randomUUID();
    const email = sub + (provider === "apple" ? "@privaterelay.appleid.com" : "@example.test");
    subjects.add(provider + ":" + createHash("sha256").update(sub).digest("hex"));
    const sign = (client: string, nonce: string, address?: string) => new SignJWT({
      sub, nonce, email: address, email_verified: true,
      iss: provider === "apple" ? "https://appleid.apple.com" : "https://accounts.google.com",
      aud: provider + "-" + client,
    }).setIssuedAt().setExpirationTime("5m").setProtectedHeader({ kid: "test", alg: "RS256" }).sign(rsa.privateKey);

    async function appLogin(address?: string) {
      const nonce = random();
      nonces.push(createHash("sha256").update(provider === "apple" ? "apple:nonce:" + nonce : nonce).digest("hex"));
      return native.inject({ method: "POST", url: "/auth/" + provider + "/native",
        payload: { nonce, identityToken: await sign("app", nonce, address) } });
    }

    async function browserLogin(address?: string, signup = false) {
      const jar = new Map<string, string>();
      async function browse(url: string, data?: Record<string, string>, from = origin) {
        const response = await web.inject({ method: data ? "POST" : "GET", url,
          headers: { cookie: [...jar.values()].join("; "), ...(data && { origin: from, "content-type": "application/x-www-form-urlencoded" }) },
          payload: data && new URLSearchParams(data).toString() });
        for (const c of response.cookies) jar.set(c.name, c.name + "=" + c.value);
        return response;
      }
      const csrf = (body: string) => body.match(/name="csrf" value="([^"]+)"/)![1];
      expect((await browse("/test")).statusCode).toBe(303);
      const login = await browse("/account/login");
      const start = await browse("/account/start", { provider, csrf: csrf(login.body) });
      const params = new URL(start.headers.location!).searchParams;
      const code = random();
      codes.set(code, {
        endpoint: provider === "apple" ? "https://appleid.apple.com/auth/token" : "https://oauth2.googleapis.com/token",
        token: await sign("web", params.get("nonce")!, address),
      });
      const data = { code, state: params.get("state")! };
      let result = provider === "apple"
        ? await browse("/account/callback/apple", data, "https://appleid.apple.com")
        : await browse("/account/callback/google?" + new URLSearchParams(data));
      if (signup) {
        expect(result.statusCode).toBe(200);
        result = await browse("/account/signup", { csrf: csrf(result.body), agree: "yes" });
      }
      expect(result.statusCode).toBe(303);
      const session = await browse("/test");
      expect(session.statusCode).toBe(200);
      return session.json().userId as string;
    }
    return { email, appLogin, browserLogin };
  }

  it.each(["apple", "google"] as const)("%s 앱 가입 → 웹 로그인 시 기존 세션과 푸시를 보존한다", async provider => {
    const profile = persona(provider);
    const login = await profile.appLogin(profile.email);
    expect(login.statusCode).toBe(200);
    const { userId, token } = login.json();
    const sessions = () => prisma.session.findMany({ where: { userId } });
    const before = await sessions();
    const push = await prisma.pushDeviceToken.create({ data: { userId, platform: "ios", pushToken: random() } });
    expect(await profile.browserLogin(provider === "apple" ? undefined : profile.email)).toBe(userId);
    const { resolveUserIdFromSessionToken } = await import("../../common/auth/session.js");
    expect(await resolveUserIdFromSessionToken(token, { refreshExpiresAt: false })).toBe(userId);
    expect(isDeepStrictEqual(await sessions(), before)).toBe(true);
    expect(isDeepStrictEqual(await prisma.pushDeviceToken.findMany({ where: { userId } }), [push])).toBe(true);
  });

  it.each(["apple", "google"] as const)("%s 웹 가입 → 앱 로그인 시 같은 사용자만 허용한다", async provider => {
    const profile = persona(provider);
    const userId = await profile.browserLogin(profile.email, true);
    const login = await profile.appLogin(provider === "apple" ? undefined : profile.email);
    expect(login.statusCode).toBe(200);
    expect(login.json().userId).toBe(userId);
    const other = persona(provider === "apple" ? "google" : "apple");
    const conflict = await other.appLogin(profile.email);
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().code).toBe("ACCOUNT_LINK_REQUIRED");
    expect(await prisma.account.count({ where: { userId } })).toBe(1);
  });
});
