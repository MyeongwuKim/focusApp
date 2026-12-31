import { createHmac, timingSafeEqual, randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ObjectId, type ClientSession, type Db } from "mongodb";
import type { Access } from "../core/contracts.js";
import type { JWK } from "jose";
import { Provider, errors } from "oidc-provider";
import { language, page } from "../identity/pages.js";
import { oauthStorage } from "./storage.js";

interface Options {
  db: Db;
  timeZone?: string;
  origin: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  jwks: { keys: JWK[] };
  secret: Buffer;
  label?(req: FastifyRequest, accountId: string): Promise<string>;
  login(req: FastifyRequest, reply: FastifyReply, returnTo: string): Promise<string | null>;
  logout(req: FastifyRequest, reply: FastifyReply): Promise<void>;
  active(accountId: string): Promise<boolean>;
}

const consentPath = "/oauth/consent";
const routes = {
  authorization: "/oauth/authorize", token: "/oauth/token",
  revocation: "/oauth/revoke", jwks: "/oauth/jwks",
};
const permissions = new Map([
  ["tasks:read", { ko: "할 일 조회", en: "Read tasks" }],
  ["tasks:create", { ko: "할 일 등록", en: "Create tasks" }],
  ["notes:write", { ko: "메모 저장", en: "Save notes" }],
]);
const scopes = [...permissions.keys()];

/** ChatGPT 한 client와 하나의 MCP 리소스에만 인가 코드와 opaque 토큰을 발급한다. */
export async function createIssuer(app: FastifyInstance, options: Options) {
  const { db, origin, clientId, clientSecret, redirectUri, jwks, secret, active } = options;
  const host = new URL(origin).host;
  const resource = origin + "/mcp";
  const storage = await oauthStorage(db, secret, origin, options.timeZone);
  const sign = (parts: string[]) => createHmac("sha256", secret).update(JSON.stringify(parts)).digest("hex");
  const cookie = { secure: true, signed: true, httpOnly: true, sameSite: "lax" as const };
  const provider = new Provider(origin, {
    adapter: storage.adapter, jwks, routes,
    clients: [{
      client_id: clientId, client_secret: clientSecret, redirect_uris: [redirectUri],
      response_types: ["code"], grant_types: ["authorization_code", "refresh_token"],
      token_endpoint_auth_method: "client_secret_basic",
    }],
    cookies: { keys: [sign(["cookies", origin])], short: cookie, long: cookie },
    clientBasedCORS: () => false,
    clientAuthMethods: ["client_secret_basic"],
    responseTypes: ["code"], scopes: [],
    features: {
      devInteractions: { enabled: false },
      userinfo: { enabled: false },
      rpInitiatedLogout: { enabled: false },
      pushedAuthorizationRequests: { enabled: false },
      requestObjects: { enabled: false },
      revocation: {
        enabled: true,
        allowedPolicy: (_ctx, client, token) => token.clientId === client.clientId,
      },
      resourceIndicators: {
        enabled: true,
        getResourceServerInfo(_ctx, indicator) {
          if (indicator !== resource) throw new errors.InvalidTarget();
          return { audience: resource, scope: scopes.join(" "), accessTokenFormat: "opaque" };
        },
      },
    },
    ttl: {
      Session: 600, Interaction: 600, AuthorizationCode: 60, Grant: 90 * 86400,
      AccessToken: 900, RefreshToken: 30 * 86400,
    },
    pkce: { required: () => true },
    issueRefreshToken: () => true,
    rotateRefreshToken: true,
    revokeGrantPolicy: () => true,
    expiresWithSession: () => false,
    interactions: { url: () => consentPath },
    async findAccount(_ctx, accountId) {
      if (!await active(accountId)) return undefined;
      return { accountId, claims: async () => ({ sub: accountId }) };
    },
    renderError(ctx) {
      ctx.body = "인증 요청을 확인해 주세요. Invalid authorization request.";
    },
  });
  // 외부 입력의 프록시 헤더를 사용하지 않고 검증한 공개 origin으로 callback을 만든다.
  provider.proxy = true;
  provider.use(async (ctx, next) => {
    await next();
    if (ctx.path.startsWith("/.well-known/") && ctx.status === 200) {
      Object.assign(ctx.body as object, { scopes_supported: scopes, response_modes_supported: ["query"] });
    }
  });
  const callback = provider.callback();

  // 앱 자체 세션 검사와 분리하며 라이브러리의 임의 라우트가 노출되지 않게 한다.
  function mount(method: "GET" | "POST", url: string) {
    // Fastify가 먼저 읽는 token·revoke 폼에도 oidc-provider의 스트림 상한을 적용한다.
    app.route({ method, url, bodyLimit: 56 * 1024, async handler(req, reply) {
      if (req.headers.host !== host) return reply.code(400).send({ error: "invalid_request" });
      if (url === routes.authorization) {
        const p = new URL(req.url, origin).searchParams;
        if (p.get("resource") !== resource || p.getAll("resource").length !== 1) {
          return reply.code(400).send({ error: "invalid_target" });
        }
        if (!p.get("scope")?.split(" ").every(value => permissions.has(value))) {
          return reply.code(400).send({ error: "invalid_scope" });
        }
        if (p.has("response_mode") && p.get("response_mode") !== "query") {
          return reply.code(400).send({ error: "invalid_request" });
        }
      }
      if (method === "POST") {
        if (req.headers["content-type"]?.split(";")[0] !== "application/x-www-form-urlencoded") {
          return reply.code(415).send({ error: "invalid_request" });
        }
        const body = req.body as Record<string, unknown>;
        // 이 서버는 단일 resource만 지원한다. 중복 필드는 provider 재직렬화 전에 거부한다.
        if (!body || Object.values(body).some(value => typeof value !== "string")) {
          return reply.code(400).send({ error: "invalid_request" });
        }
        if (url === routes.token) {
          if (body?.resource !== resource) return reply.code(400).send({ error: "invalid_target" });
          if (body.grant_type === "authorization_code" && body.redirect_uri !== redirectUri) {
            return reply.code(400).send({ error: "invalid_grant" });
          }
        }
        Object.assign(req.raw, { body });
      }
      req.headers["x-forwarded-proto"] = "https";
      req.headers["x-forwarded-host"] = host;
      reply.hijack();
      await callback(req.raw, reply.raw);
    } });
  }

  mount("GET", "/.well-known/oauth-authorization-server");
  mount("GET", "/.well-known/openid-configuration");
  mount("GET", routes.authorization);
  mount("GET", routes.authorization + "/:uid");
  mount("GET", routes.jwks);
  mount("POST", routes.token);
  mount("POST", routes.revocation);

  // 사용자가 본 계정과 interaction이 다르면 기존 동의 버튼을 재사용할 수 없다.
  app.route({ method: ["GET", "POST"], url: consentPath, async handler(req, reply) {
    reply.header("Cache-Control", "no-store");
    if (req.headers.host !== host || (req.method === "POST" && req.headers.origin !== origin)) {
      return reply.code(403).send();
    }
    const flow = await provider.interactionDetails(req.raw, reply.raw).catch(error => {
      if (!(error instanceof errors.SessionNotFound)) throw error;
      return null;
    });
    if (!flow || flow.result || flow.params.client_id !== clientId || flow.params.resource !== resource) {
      return reply.code(400).send({ error: "invalid_request" });
    }
    const requested = String(flow.params.scope).split(" ");
    if (!requested.every(value => permissions.has(value))) return reply.code(400).send();
    const accountId = await options.login(req, reply, consentPath);
    if (!accountId) return;
    const web = req.headers.cookie?.split(/;\s*/).find(pair => pair.startsWith("__Host-daylo-web="));
    const csrf = sign(["consent", flow.uid, accountId, web ?? ""]);
    if (req.method === "GET") {
      const label = (await options.label?.(req, accountId) || "Daylo").replace(/[^a-zA-Z0-9@._* +~-]/g, "");
      const lang = language(req.headers["accept-language"]);
      const ko = lang === "ko";
      const items = requested.map(value => "<li>" + permissions.get(value)![lang] + "</li>").join("");
      return page(reply, lang, ko ? "ChatGPT에 Daylo 연결" : "Connect Daylo to ChatGPT",
        `<p>${label}</p>${options.timeZone ? `<p>${ko ? "시간대" : "Time zone"} · ${options.timeZone}</p>` : ""}<ul>${items}</ul>
        <p>${ko ? "개발 테스트 전용입니다. 토큰을 철회하면 연결이 해제됩니다." : "Development only. Revoke the token to disconnect."}</p>
        <p><a href="/account" target="_blank" rel="noopener noreferrer">${ko ? "연결 관리" : "Manage connections"}</a></p>
        <form method="post"><input type="hidden" name="csrf" value="${csrf}">
        <button name="decision" value="deny">${ko ? "거절" : "Deny"}</button>
        <button name="decision" value="switch">${ko ? "계정 변경" : "Switch account"}</button>
        <button name="decision" value="allow">${ko ? "동의" : "Allow"}</button></form>`, redirectUri);
    }
    const body = req.body as Record<string, unknown>;
    if (typeof body?.csrf !== "string" || !/^[0-9a-f]{64}$/.test(body.csrf)
      || !timingSafeEqual(Buffer.from(csrf), Buffer.from(body.csrf))) return reply.code(403).send();
    if (body.decision === "switch") {
      await options.logout(req, reply);
      return reply.redirect(consentPath, 303);
    }
    if (body.decision === "deny") {
      const location = await provider.interactionResult(req.raw, reply.raw, { error: "access_denied" });
      return reply.redirect(location, 303);
    }
    if (body.decision !== "allow" || !await active(accountId)) return reply.code(403).send();
    const grant = new provider.Grant({ accountId, clientId });
    grant.addResourceScope(resource, requested);
    const grantId = await grant.save();
    try {
      const location = await provider.interactionResult(req.raw, reply.raw, {
        login: { accountId, remember: false }, consent: { grantId },
      });
      return reply.redirect(location, 303);
    } catch (error) {
      await grant.destroy();
      if (error instanceof errors.SessionNotFound) return reply.code(409).send();
      throw error;
    }
  } });

  async function verify(token: string) {
    const access = await provider.AccessToken.find(token);
    if (!access?.accountId || access.clientId !== clientId || access.aud !== resource || !access.grantId) return null;
    const grant = await provider.Grant.find(access.grantId);
    if (!grant || grant.clientId !== clientId || grant.accountId !== access.accountId || !await active(access.accountId)) return null;
    const granted = new Set(grant.getResourceScope(resource).split(" "));
    const selected = [...access.scopes];
    if (!selected.length || !selected.every(scope => permissions.has(scope) && granted.has(scope))) return null;
    return { accountId: access.accountId, scopes: selected, grantId: access.grantId };
  }
  // 웹 확인에는 Bearer를 전달하지 않는다. 서버에 묶어 둔 권한을 현재 grant와 다시 대조한다.
  async function canUseCore(access: Access) {
    if (!options.timeZone || !/^[a-f0-9]{24}$/.test(access.accountId) || !await active(access.accountId)) return false;
    const grant = await provider.Grant.find(access.grantId);
    if (!grant || grant.clientId !== clientId || grant.accountId !== access.accountId) return false;
    const granted = new Set(grant.getResourceScope(resource).split(" "));
    return access.scopes.length > 0 && access.scopes.every(scope => granted.has(scope) && permissions.has(scope))
      && await storage.checkGrant(access.grantId, access.accountId);
  }

  async function fence(session: ClientSession, access: Access) {
    if (!await canUseCore(access) || !await storage.checkGrant(access.grantId, access.accountId, session)) {
      throw new Error("Authorization expired");
    }
    const user = await db.collection("User").updateOne({ _id: new ObjectId(access.accountId) },
      { $set: { thoughtWriteFence: randomUUID() } }, { session });
    if (!user.matchedCount) throw new Error("Account unavailable");
  }
  return { verify, revoke: storage.revoke, canUseCore, fence,
    family: storage.family, connections: storage.connections, disconnect: storage.disconnect };
}
