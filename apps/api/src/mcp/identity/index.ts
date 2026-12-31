import { createHmac, createHash } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { EncryptJWT, jwtDecrypt } from "jose";
import type { Db } from "mongodb";
import { z } from "zod";
import { sessionDigest } from "../../common/auth/session-token.js";
import { disableReviewer, isActive, prepareIdentity, resolveAccount, reviewerName, sessions, verifyReviewer } from "./accounts.js";
import { begin, exchange, random, type Challenge, type Profile, type SocialConfig } from "./social.js";
import { errorPage, language, loginPage, signupPage } from "./pages.js";

export { provisionReviewer, disableReviewer } from "./accounts.js";
export type IdentityOptions = SocialConfig & {
  db: Db;
  reviewerEnabled?: boolean;
  testSubjects: ReadonlySet<string>;
  secret: Buffer;
  revoke: (accountId: string) => Promise<void>;
  termsUrl?: string;
  privacyUrl?: string;
};

type Flow = { returnTo: string } & (
  | { kind: "login" }
  | { kind: "social"; challenge: Challenge }
  | { kind: "signup"; profile: Profile }
);
type FlowRecord = { _id: string; payload: string; expiresAt: Date };
const transient = "__Host-daylo-login";
const web = "__Host-daylo-web";
const token = z.string().regex(/^[\w-]{43}$/);
const form = z.object({ csrf: token });
const callback = z.object({ state: token, code: z.string().min(1).max(4096) });
const languageOf = (req: FastifyRequest) => language(req.headers["accept-language"]);

function cookie(req: FastifyRequest, name: string) {
  const value = req.headers.cookie?.split(/;\s*/).find(c => c.startsWith(name + "="))?.slice(name.length + 1);
  return token.safeParse(value).data;
}

function setCookie(reply: FastifyReply, key: string, value: string, seconds: number, crossSite = false) {
  reply.header("Set-Cookie", `${key}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=${crossSite ? "None" : "Lax"}`);
}

/** OAuth 상호작용에 필요한 브라우저 세션만 발급한다. 모바일 Session·pushDeviceToken은 조회하지 않는다. */
export async function registerIdentity(app: FastifyInstance, options: IdentityOptions) {
  const { db, origin, secret, termsUrl, privacyUrl } = options;
  const flows = db.collection<FlowRecord>("McpLoginFlow");
  await prepareIdentity(db);
  await flows.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  const key = createHmac("sha256", secret).update("web-identity:" + origin).digest();
  const csrf = (id: string) => createHmac("sha256", key).update("csrf:" + id).digest("base64url");
  // 공개된 개발 URL로 임의의 소셜 계정이 기존 개발 DB에 가입하는 것을 막는다.
  const allowed = ({ provider, sub }: Profile) => options.testSubjects.has(
    provider + ":" + createHash("sha256").update(sub).digest("hex"),
  );
  const active = (accountId: string) => isActive(db, accountId, allowed, options.reviewerEnabled);

  // Apple form_post에만 단기 상관 쿠키를 None으로 보낸다. 장기 세션과 다른 경로의 토큰은 사용할 수 없다.
  async function issue(reply: FastifyReply, flow: Flow) {
    const id = random();
    const _id = sessionDigest(id)!;
    const payload = await new EncryptJWT({ flow }).setAudience(_id).setExpirationTime("5m")
      .setProtectedHeader({ alg: "dir", enc: "A256GCM" }).encrypt(key);
    await flows.insertOne({ _id, payload, expiresAt: new Date(Date.now() + 300_000) });
    setCookie(reply, transient, id, 300, flow.kind === "social" && flow.challenge.provider === "apple");
    return csrf(id);
  }

  async function read(req: FastifyRequest) {
    const id = cookie(req, transient);
    if (!id) throw new Error("Missing correlation");
    const _id = sessionDigest(id)!;
    const record = await flows.findOne({ _id, expiresAt: { $gt: new Date() } });
    if (!record) throw new Error("Expired flow");
    const { payload } = await jwtDecrypt(record.payload, key, {
      audience: _id, keyManagementAlgorithms: ["dir"], contentEncryptionAlgorithms: ["A256GCM"],
    });
    return { _id, csrf: csrf(id), flow: payload.flow as Flow };
  }

  async function consume(_id: string) {
    const result = await flows.deleteOne({ _id, expiresAt: { $gt: new Date() } });
    if (!result.deletedCount) throw new Error("Already used");
  }

  async function submit(req: FastifyRequest, kind: "login" | "signup") {
    if (req.headers.origin !== origin) throw new Error("Invalid origin");
    const state = await read(req);
    if (state.flow.kind !== kind || form.parse(req.body).csrf !== state.csrf) throw new Error("Invalid form");
    await consume(state._id);
    return state.flow;
  }

  async function logout(req: FastifyRequest, reply: FastifyReply) {
    const id = cookie(req, web);
    if (id) await sessions(db).deleteOne({ _id: sessionDigest(id)! });
    setCookie(reply, web, "", 0);
  }

  async function finish(req: FastifyRequest, reply: FastifyReply, accountId: string, returnTo: string, profile?: Profile) {
    if (!await active(accountId)) return errorPage(reply, languageOf(req));
    const old = cookie(req, web);
    if (old) await sessions(db).deleteOne({ _id: sessionDigest(old)! });
    const id = random();
    const email = profile?.email;
    const hint = email && !email.endsWith("@oauth.local") ? email.slice(0, 2) + "***@" + email.split("@")[1] : "";
    const label = profile ? (profile.provider === "apple" ? "Apple" : "Google") + " " + hint : "Demo";
    await sessions(db).insertOne({ label, _id: sessionDigest(id)!, accountId, expiresAt: new Date(Date.now() + 900_000) });
    setCookie(reply, transient, "", 0);
    setCookie(reply, web, id, 900);
    return reply.redirect(returnTo, 303);
  }

  async function label(req: FastifyRequest, accountId: string) {
    const id = cookie(req, web);
    if (!id) return "";
    const session = await sessions(db).findOne({ _id: sessionDigest(id)!, accountId, expiresAt: { $gt: new Date() } });
    return session?.label ?? "";
  }

  async function current(req: FastifyRequest) {
    const id = cookie(req, web);
    if (id) {
      const session = await sessions(db).findOne({ _id: sessionDigest(id)!, expiresAt: { $gt: new Date() } });
      if (session && await active(session.accountId)) return { accountId: session.accountId, id };
    }
    return null;
  }

  async function login(req: FastifyRequest, reply: FastifyReply, returnTo: string) {
    const session = await current(req);
    if (session) return session.accountId;
    if (!/^\/(?!\/)/.test(returnTo) || new URL(returnTo, origin).origin !== origin) throw new Error("Invalid continuation");
    await issue(reply, { kind: "login", returnTo });
    reply.header("Cache-Control", "no-store").redirect("/account/login", 303);
    return null;
  }

  app.register(async routes => {
    routes.addHook("onRequest", async (_, reply) => {
      reply.header("Cache-Control", "no-store").header("Referrer-Policy", "same-origin");
    });
    // OAuth code, 가입 정보, DB 오류는 응답 및 일반 오류 로그에 싣지 않는다.
    routes.setErrorHandler((_error, req, reply) => errorPage(reply, languageOf(req)));
    routes.get("/account/login", async (req, reply) => {
      const state = await read(req);
      if (state.flow.kind !== "login") return errorPage(reply, languageOf(req));
      return loginPage(reply, languageOf(req), state.csrf, options);
    });
    routes.post("/account/start", async (req, reply) => {
      const { provider } = form.extend({ provider: z.enum(["apple", "google"]) }).parse(req.body);
      const { returnTo } = await submit(req, "login");
      const { challenge, url } = begin(options, provider);
      await issue(reply, { kind: "social", returnTo, challenge });
      return reply.redirect(url, 303);
    });
    if (options.reviewerEnabled) {
      routes.post("/account/reviewer", async (req, reply) => {
        const { username, password } = form.extend({
          username: z.string().regex(reviewerName), password: z.string().min(1).max(256),
        }).parse(req.body);
        const { returnTo } = await submit(req, "login");
        const accountId = await verifyReviewer(db, username, password);
        return accountId ? finish(req, reply, accountId, returnTo) : errorPage(reply, languageOf(req));
      });
    }

    for (const provider of ["google", "apple"] as const) {
      routes.route({
        method: provider === "apple" ? "POST" : "GET",
        url: "/account/callback/" + provider,
        async handler(req, reply) {
          const { code, state } = callback.parse(provider === "apple" ? req.body : req.query);
          const { _id, flow } = await read(req);
          if (flow.kind !== "social" || flow.challenge.provider !== provider || flow.challenge.state !== state) {
            return errorPage(reply, languageOf(req));
          }
          await consume(_id);
          const profile = await exchange(options, flow.challenge, code);
          if (!allowed(profile)) return errorPage(reply, languageOf(req));
          const accountId = await resolveAccount(db, profile, false);
          if (accountId) return finish(req, reply, accountId, flow.returnTo, profile);
          if (!termsUrl || !privacyUrl) return errorPage(reply, languageOf(req));
          const csrf = await issue(reply, { kind: "signup", profile, returnTo: flow.returnTo });
          return signupPage(reply, languageOf(req), csrf, termsUrl, privacyUrl);
        },
      });
    }
    routes.post("/account/signup", async (req, reply) => {
      const flow = await submit(req, "signup");
      const body = form.extend({ agree: z.literal("yes").optional(), cancel: z.literal("yes").optional() }).parse(req.body);
      if (flow.kind !== "signup" || !allowed(flow.profile) || body.cancel || !body.agree || !termsUrl || !privacyUrl) {
        return errorPage(reply, languageOf(req));
      }
      const accountId = await resolveAccount(db, flow.profile, true);
      if (!accountId) return errorPage(reply, languageOf(req));
      return finish(req, reply, accountId, flow.returnTo, flow.profile);
    });
  });

  return { current, login, label, active, logout, disableReviewer: (id: string) => disableReviewer(db, id, options.revoke) };
}
