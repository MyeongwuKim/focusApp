import { hkdfSync } from "node:crypto";
import Fastify from "fastify";
import formbody from "@fastify/formbody";
import { MongoClient } from "mongodb";
import type { McpConfig } from "./config.js";
import { registerIdentity } from "./identity/index.js";
import { createIssuer } from "./issuer/index.js";
import { createIntents } from "./core/intents.js";
import { registerConfirmation } from "./core/web.js";
import { createLimits } from "./limits.js";
import { registerResource } from "./resource.js";

/** 기존 API 플러그인·GraphQL·배치·로거를 로드하지 않는 개발용 서버다. */
export async function createMcpApp(config: McpConfig) {
  const { origin, clientId, clientSecret, redirectUri, jwks, google, apple, termsUrl, privacyUrl } = config;
  const host = new URL(origin).host;
  const derive = (purpose: string) =>
    Buffer.from(hkdfSync("sha256", config.secret, origin, purpose, 32));
  const app = Fastify({
    logger: false, bodyLimit: 64 * 1024, requestTimeout: 15000,
    exposeHeadRoutes: false, maxRequestsPerSocket: 100,
  });
  const mongo = new MongoClient(config.uri, { maxPoolSize: 8, serverSelectionTimeoutMS: 5000,
    readPreference: "primary", writeConcern: { w: "majority" }, });
  const db = mongo.db();
  app.addHook("onClose", async () => {
    await mongo.close();
  });
  app.setErrorHandler((error, _req, reply) => {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    reply.code(status >= 400 && status < 500 ? status : 500).send({ error: "request_failed" });
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send());
  try {
    const limits = await createLimits(db, derive("limits"), clientId);
    app.addHook("onRequest", async (req, reply) => {
      // provider는 raw 응답을 사용하므로 Fastify의 onSend 이전에 보호 헤더를 지정한다.
      reply.raw.setHeader("Cache-Control", "no-store");
      reply.raw.setHeader("Referrer-Policy", "no-referrer");
      reply.raw.setHeader("X-Content-Type-Options", "nosniff");
      reply.raw.setHeader("X-Frame-Options", "DENY");
      if (!config.local && req.headers["x-forwarded-proto"] !== "https") return reply.code(403).send();
      if (req.headers.host !== host || !req.url.startsWith("/") || req.url.startsWith("//")) {
        return reply.code(400).send();
      }
      // 신뢰 경계를 확인하지 않은 X-Forwarded-For 값은 한도 키로 사용하지 않는다.
      // 공유 프록시 한도가 갱신·철회·웹 확인을 차단하지 않도록 로그인 시작 경로만 묶는다.
      if (req.method !== "POST" || !["/account/start", "/account/reviewer"].includes(req.routeOptions.url ?? "")) return;
      const wait = await limits.ingress(req.ip, "login");
      if (wait) return reply.code(429).header("Retry-After", wait).send({ error: "rate_limited" });
    });
    await app.register(formbody);
    const identity = await registerIdentity(app, {
      db, origin, google, apple, termsUrl, privacyUrl, testSubjects: config.testSubjects, secret: derive("identity"),
      reviewerEnabled: config.reviewerEnabled, deleteEnabled: config.deleteEnabled,
      connections: accountId => issuer.connections(accountId),
      disconnect: (accountId, id) => issuer.disconnect(accountId, id),
      revoke: accountId => issuer.revoke(accountId),
    });
    const issuer: Awaited<ReturnType<typeof createIssuer>> = await createIssuer(app, {
      db, origin, clientId, clientSecret, redirectUri, jwks, secret: derive("issuer"),
      timeZone: config.coreEnabled ? config.timeZone : undefined,
      label: identity.label, login: identity.login, logout: identity.logout, active: identity.active,
    });
    const core = config.coreEnabled ? {
      db, origin, timeZone: config.timeZone, cursorKey: derive("cursor"), active: issuer.canUseCore,
      intents: await createIntents({ cardMode: config.cardMode, mongo, origin, clientId, secret: derive("intent"),
        active: issuer.canUseCore, fence: issuer.fence, family: issuer.family }),
    } : undefined;
    if (core) registerConfirmation(app, identity, core.intents, origin, derive("web-confirmation"));
    registerResource(app, {
      core, limits,
      origin, secret: derive("probe"), verify: issuer.verify, probe: config.probe,
    });
    await app.ready();
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}
