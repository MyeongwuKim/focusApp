import { isDeepStrictEqual } from "node:util";
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { PrismaClient } from "@prisma/client";
import { sessionDigest } from "../common/auth/session-token.js";
import { MongoClient } from "mongodb";
import { expect, it, vi } from "vitest";
import { createMcpApp } from "./app.js";
import { readMcpConfig } from "./config.js";
import { provisionReviewer } from "./identity/index.js";

const uri = process.env.DAYLO_TEST_MONGO_URL;
const isolated = uri && /^mongodb:\/\/127\.0\.0\.1:\d+\/daylo_test_[a-zA-Z0-9_-]+\?replicaSet=daylo-test-rs$/.test(uri);

// 외부 네트워크만 Fastify inject로 바꾼다. 웹 로그인, 동의, SDK 전송과 철회는 같은 서버를 통과한다.
it.skipIf(!isolated)("심사자 로그인 → 권한 동의 → SDK 카드 호출 → 철회 → 새 로그인·동의 후 재연결 및 이전 토큰 거부", { timeout: 20_000 }, async () => {
  const host = "daylo.test";
  const origin = "https://" + host;
  const resource = origin + "/mcp";
  const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "jwk" });
  const config = readMcpConfig({
    MCP_ENV: "local", MCP_ORIGIN: origin, MCP_DATABASE_URL: uri, MCP_PROBE: "1", MCP_REVIEWER_ENABLED: "1",
    MCP_CLIENT_ID: randomUUID(), MCP_CLIENT_SECRET: randomBytes(32).toString("hex"),
    MCP_SECRET: randomBytes(32).toString("hex"), MCP_REDIRECT_URI: "https://client.test/return",
    MCP_JWKS: JSON.stringify({ keys: [{ ...key, kid: "test" }] }),
  });
  const app = await createMcpApp(config);
  const mongo = new MongoClient(config.uri);
  const prisma = new PrismaClient({ datasourceUrl: config.uri });
  vi.doMock("../common/prisma.js", () => ({ prisma }));
  vi.doMock("../config/env.js", () => ({ env: { AUTH_SESSION_REFRESH_WINDOW_DAYS: 0 } }));
  const client = new Client({ name: "daylo-test", version: "1" });
  const reconnected = new Client({ name: "daylo-test", version: "1" });
  const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected outbound request"));
  try {
    const username = randomUUID();
    const password = randomBytes(24).toString("hex");
    await provisionReviewer(mongo.db(), username, password);
    const jar = new Map<string, { value: string; path: string }>();
    async function browse(location: string, data?: Record<string, string>) {
      const url = new URL(location, origin);
      expect(url.origin).toBe(origin);
      const cookie = [...jar].filter(([, c]) => url.pathname.startsWith(c.path))
        .map(([name, c]) => name + "=" + c.value).join("; ");
      const result = await app.inject({
        method: data ? "POST" : "GET", url: url.pathname + url.search,
        headers: { host, cookie, "accept-language": "en", ...(data && { origin, "content-type": "application/x-www-form-urlencoded" }) },
        payload: data && new URLSearchParams(data).toString(),
      });
      for (const c of result.cookies) {
        if (!c.value) jar.delete(c.name);
        else jar.set(c.name, { value: c.value, path: c.path ?? "/" });
      }
      return result;
    }

    const authorization = "Basic " + Buffer.from(config.clientId + ":" + config.clientSecret).toString("base64");
    const post = (url: string, fields: Record<string, string>) => app.inject({
      method: "POST", url, headers: { host, authorization, "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams(fields).toString(),
    });

    // 재연결에서도 이전 브라우저 세션과 PKCE 값을 재사용하지 않는다.
    async function authorizeInFreshBrowser(): Promise<string> {
      jar.clear();
      const verifier = randomBytes(48).toString("base64url");
      const state = randomUUID();
      const start = await browse("/oauth/authorize?" + new URLSearchParams({
        response_type: "code", client_id: config.clientId, redirect_uri: config.redirectUri,
        resource, state, scope: "tasks:read", code_challenge_method: "S256",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      }));
      expect(start.statusCode).toBe(303);
      const signIn = await browse(start.headers.location!);
      expect(signIn.statusCode).toBe(303);
      const page = await browse(signIn.headers.location!);
      expect(page.statusCode).toBe(200);
      // no-referrer이면 Chromium의 폼 POST가 Origin: null로 전송되어 정상 사용자가 거부된다.
      expect(page.headers["referrer-policy"]).toBe("same-origin");
      const csrf = (html: string) => html.match(/name="csrf" value="([^"]+)"/)?.[1] ?? "";
      const loggedIn = await browse("/account/reviewer", { csrf: csrf(page.body), username, password });
      expect(loggedIn.statusCode).toBe(303);
      const consent = await browse(loggedIn.headers.location!);
      expect(consent.statusCode).toBe(200);
      expect(consent.headers["referrer-policy"]).toBe("same-origin");
      expect(consent.body.includes("Read tasks")).toBe(true);
      expect(consent.body.includes("Create tasks")).toBe(false);
      const approved = await browse(loggedIn.headers.location!, { csrf: csrf(consent.body), decision: "allow" });
      expect(approved.statusCode).toBe(303);
      const resume = await browse(approved.headers.location!);
      expect(resume.statusCode).toBe(303);
      const callback = new URL(resume.headers.location!);
      expect(callback.origin + callback.pathname).toBe(config.redirectUri);
      expect(callback.searchParams.get("state")).toBe(state);
      expect(callback.searchParams.get("iss")).toBe(origin);

      const exchanged = await post("/oauth/token", {
        grant_type: "authorization_code", resource, code: callback.searchParams.get("code")!,
        redirect_uri: config.redirectUri, code_verifier: verifier,
      });
      expect(exchanged.statusCode).toBe(200);
      const token = exchanged.json().access_token;
      expect(typeof token).toBe("string");
      return token;
    }

    const native = randomBytes(32).toString("hex");
    const user = await prisma.user.create({ data: { email: randomUUID() + "@example.test",
      sessions: { create: { token: sessionDigest(native)!, expiresAt: new Date(Date.now() + 60_000) } },
    } });
    const push = await prisma.pushDeviceToken.create({
      data: { userId: user.id, pushToken: randomUUID(), platform: "ios" },
    });
    const sessions = () => prisma.session.findMany({ where: { userId: user.id } });
    const before = await sessions();

    const token = await authorizeInFreshBrowser();
    // 세 종류의 유효한 자격을 다른 두 경로에 각각 넣어 6가지 교차 사용을 확인한다.
    const web = jar.get("__Host-daylo-web")!.value;
    const { resolveUserIdFromSessionToken } = await import("../common/auth/session.js");
    expect(await resolveUserIdFromSessionToken(native)).toBe(user.id);
    for (const credential of [web, token]) expect(await resolveUserIdFromSessionToken(credential)).toBeNull();
    for (const credential of [web, native]) {
      const response = await app.inject({ method: "POST", url: "/mcp", payload: {},
        headers: { host, authorization: "Bearer " + credential } });
      expect(response.statusCode).toBe(401);
    }
    for (const credential of [token, native]) {
      jar.clear();
      const next = await browse("/oauth/authorize?" + new URLSearchParams({
        response_type: "code", client_id: config.clientId, redirect_uri: config.redirectUri,
        resource, scope: "tasks:read", state: randomUUID(), code_challenge_method: "S256",
        code_challenge: createHash("sha256").update(randomBytes(48)).digest("base64url"),
      }));
      jar.set("__Host-daylo-web", { value: credential, path: "/" });
      expect((await browse(next.headers.location!)).headers.location).toBe("/account/login");
    }
    expect(await resolveUserIdFromSessionToken(native)).toBe(user.id);

    const transport = (token: string) => new StreamableHTTPClientTransport(new URL(resource), {
      requestInit: { headers: { authorization: "Bearer " + token } },
      fetch: async (url, init) => {
        expect(String(url)).toBe(resource);
        const result = await app.inject({
          method: init?.method === "GET" ? "GET" : "POST", url: "/mcp",
          headers: { host, ...Object.fromEntries(new Headers(init?.headers)) },
          payload: typeof init?.body === "string" ? init.body : undefined,
        });
        const headers = new Headers();
        for (const [name, value] of Object.entries(result.headers)) {
          if (value != null) headers.set(name, String(value));
        }
        return new Response(result.body || null, { status: result.statusCode, headers });
      },
    });
    await client.connect(transport(token));
    const { tools } = await client.listTools();
    expect(tools.map(t => t.name)).toContain("daylo_probe");
    const probe = await client.callTool({ name: "daylo_probe", arguments: {} });
    expect(probe.isError).not.toBe(true);
    expect(typeof probe._meta?.proof).toBe("string");
    // 철회 전 유효한 토큰이라도 심사를 닫은 인스턴스에서 사용할 수 없다.
    const closed = await createMcpApp({ ...config, reviewerEnabled: false });
    try {
      const denied = await closed.inject({ method: "POST", url: "/mcp",
        headers: { host, authorization: "Bearer " + token, accept: "application/json, text/event-stream" },
        payload: { jsonrpc: "2.0", id: 1, method: "tools/list" } });
      expect(denied.statusCode).toBe(401);
      expect(denied.headers["www-authenticate"]).toContain("invalid_token");
    } finally {
      await closed.close();
    }
    const revoke = await post("/oauth/revoke", { token, token_type_hint: "access_token" });
    expect(revoke.statusCode).toBe(200);
    await expect(client.listTools()).rejects.toMatchObject({ code: 401 });

    const renewed = await authorizeInFreshBrowser();
    expect(renewed === token).toBe(false);
    await reconnected.connect(transport(renewed));
    const result = await reconnected.callTool({ name: "daylo_probe", arguments: {} });
    expect(result.isError).not.toBe(true);
    expect(typeof result._meta?.proof).toBe("string");
    await expect(client.listTools()).rejects.toMatchObject({ code: 401 });
    expect(await resolveUserIdFromSessionToken(native)).toBe(user.id);
    // 비교 실패 시에도 세션과 푸시 토큰의 실제 값을 출력하지 않는다.
    expect(isDeepStrictEqual(await sessions(), before)).toBe(true);
    const devices = await prisma.pushDeviceToken.findMany({ where: { userId: user.id } });
    expect(isDeepStrictEqual(devices, [push])).toBe(true);
    await prisma.pushDeviceToken.delete({ where: { id: push.id } });
    await prisma.session.deleteMany({ where: { userId: user.id } });
    await prisma.user.delete({ where: { id: user.id } });

    expect(network.mock.calls.length).toBe(0);
  } finally {
    network.mockRestore();
    vi.doUnmock("../common/prisma.js");
    vi.doUnmock("../config/env.js");
    await Promise.all([client.close(), reconnected.close(), app.close(), mongo.close(), prisma.$disconnect()]);
  }
});
