import { createHmac, createHash } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { EncryptJWT, jwtDecrypt } from "jose";
import { ObjectId, type ClientSession, type Db } from "mongodb";
import { z } from "zod";
import { sessionDigest } from "../../common/auth/session-token.js";
import { disableReviewer, isActive, prepareIdentity, resolveAccount, reviewerName, sessions, verifyReviewer } from "./accounts.js";
import { begin, exchange, random, reauthenticate, revokeApple, type AppleCredential, type Challenge, type Profile, type SocialConfig } from "./social.js";
import { deleteWebAccount } from "../issuer/account-data.js";
import { deletedPage, deletionPage, managementPage, type Connection, errorPage, language, loginPage, signupPage } from "./pages.js";

export { provisionReviewer, disableReviewer } from "./accounts.js";
export type IdentityOptions = SocialConfig & {
  db: Db;
  reviewerEnabled?: boolean;
  deleteEnabled?: boolean;
  connections?(accountId: string): Promise<Connection[]>;
  disconnect?(accountId: string, id: string): Promise<void>;
  testSubjects: ReadonlySet<string>;
  secret: Buffer;
  revoke: (accountId: string) => Promise<void>;
  termsUrl?: string;
  privacyUrl?: string;
};

type Binding = { accountId: string; webHash: string };
type Flow = { returnTo: string } & (
  | { kind: "login" }
  | { kind: "social"; challenge: Challenge; deletion?: Binding }
  | { kind: "confirm"; deletion: Binding; provider: Profile["provider"]; sub: string; credential?: AppleCredential }
  | { kind: "signup"; profile: Profile }
);
type FlowRecord = { _id: string; accountId?: string; payload: string; expiresAt: Date };
const transient = "__Host-daylo-login";
const web = "__Host-daylo-web";
const token = z.string().regex(/^[\w-]{43}$/);
const form = z.object({ csrf: token });
const callback = z.object({ state: token, code: z.string().min(1).max(4096) });
const languageOf = (req: FastifyRequest) => language(req.headers["accept-language"]);

function cookie(req: FastifyRequest, name: string) {
  const values = req.headers.cookie?.split(/;\s*/).filter(c => c.startsWith(name + "="));
  if (values?.length !== 1) return;
  return token.safeParse(values[0].slice(name.length + 1)).data;
}

function setCookie(reply: FastifyReply, key: string, value: string, seconds: number, crossSite = false) {
  reply.header("Set-Cookie", `${key}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=${crossSite ? "None" : "Lax"}`);
}

/** OAuth 상호작용에 필요한 브라우저 세션만 발급한다. 모바일 Session·pushDeviceToken은 조회하지 않는다. */
export async function registerIdentity(app: FastifyInstance, options: IdentityOptions) {
  const { db, origin, secret, termsUrl, privacyUrl } = options;
  if (options.deleteEnabled && termsUrl && privacyUrl) throw new Error("Signup must remain disabled during deletion tests");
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

  // 탈퇴와 같은 사용자 문서를 갱신해 늦게 완료된 인증이 삭제된 사용자의 세션을 쓰지 못하게 한다.
  async function withOwner(accountId: string, write: (session: ClientSession) => Promise<void>) {
    await db.client.withSession(session => session.withTransaction(async () => {
      const result = await db.collection("User").updateOne({ _id: new ObjectId(accountId) },
        { $inc: { mcpSessionRevision: 1 } }, { session });
      if (!result.matchedCount) throw new Error("Account unavailable");
      await write(session);
    }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" }, timeoutMS: 6000 }));
  }

  // Apple form_post에만 단기 상관 쿠키를 None으로 보낸다. 장기 세션과 다른 경로의 토큰은 사용할 수 없다.
  async function issue(reply: FastifyReply, flow: Flow) {
    const id = random();
    const _id = sessionDigest(id)!;
    const payload = await new EncryptJWT({ flow }).setAudience(_id).setExpirationTime("5m")
      .setProtectedHeader({ alg: "dir", enc: "A256GCM" }).encrypt(key);
    const record = { _id, payload, expiresAt: new Date(Date.now() + 300_000) };
    if ("deletion" in flow && flow.deletion) {
      const { accountId, webHash } = flow.deletion;
      await withOwner(accountId, async session => {
        if (!await sessions(db).findOne({ _id: webHash, accountId, expiresAt: { $gt: new Date() } }, { session })) {
          throw new Error("Session unavailable");
        }
        await flows.insertOne({ ...record, accountId }, { session });
      });
    } else await flows.insertOne(record);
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
    const row = { label, _id: sessionDigest(id)!, accountId, expiresAt: new Date(Date.now() + 900_000) };
    if (accountId.startsWith("demo:")) await sessions(db).insertOne(row);
    else await withOwner(accountId, async session => {
      await sessions(db).insertOne(row, { session });
    });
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
    const actionCsrf = (id: string, action: string) => csrf("manage:" + id + ":" + action);
    async function owner(req: FastifyRequest, action: string) {
      const session = await current(req);
      if (!session || session.accountId.startsWith("demo:") || req.headers.origin !== origin ||
          form.parse(req.body).csrf !== actionCsrf(session.id, action)) throw new Error("Invalid account action");
      return { accountId: session.accountId, webHash: sessionDigest(session.id)! };
    }

    if (options.connections && options.disconnect) {
      const { connections, disconnect } = options;
      routes.get("/account", async (req, reply) => {
        const accountId = await login(req, reply, "/account");
        if (!accountId) return reply;
        const session = await current(req);
        if (!session || session.accountId !== accountId || accountId.startsWith("demo:")) return errorPage(reply, languageOf(req));
        return managementPage(reply, languageOf(req), await label(req, accountId), await connections(accountId),
          action => actionCsrf(session.id, action), !!options.deleteEnabled);
      });
      routes.post("/account/disconnect", async (req, reply) => {
        const { id } = form.extend({ id: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(req.body);
        const { accountId } = await owner(req, "disconnect" + id);
        await disconnect(accountId, id);
        return reply.redirect("/account", 303);
      });
      routes.post("/account/logout", async (req, reply) => {
        await owner(req, "logout");
        await logout(req, reply);
        return reply.redirect("/account", 303);
      });
    }
    if (options.deleteEnabled) {
      routes.post("/account/delete/start", async (req, reply) => {
        const deletion = await owner(req, "delete/start");
        const account = await db.collection("Account").findOne({ userId: new ObjectId(deletion.accountId) });
        const provider = z.enum(["apple", "google"]).parse(account?.provider);
        const { challenge, url } = begin(options, provider, true);
        await issue(reply, { kind: "social", challenge, deletion, returnTo: "/account" });
        return reply.redirect(url, 303);
      });
      async function confirmation(req: FastifyRequest) {
        const session = await current(req);
        const { flow, csrf, _id } = await read(req);
        if (!session || flow.kind !== "confirm" || flow.deletion.accountId !== session.accountId ||
            flow.deletion.webHash !== sessionDigest(session.id)) throw new Error("Invalid deletion proof");
        return { flow, csrf, _id };
      }
      routes.get("/account/delete/confirm", async (req, reply) => {
        const state = await confirmation(req);
        return deletionPage(reply, languageOf(req), state.csrf, await label(req, state.flow.deletion.accountId));
      });
      routes.post("/account/delete/confirm", async (req, reply) => {
        const { flow, csrf, _id } = await confirmation(req);
        const body = form.extend({ decision: z.enum(["delete", "cancel"]) }).strict().parse(req.body);
        if (body.csrf !== csrf || req.headers.origin !== origin) return errorPage(reply, languageOf(req));
        setCookie(reply, transient, "", 0);
        if (body.decision === "cancel") {
          await consume(_id);
          return reply.redirect("/account", 303);
        }
        const { accountId, webHash } = flow.deletion;
        // 재인증 증명과 동일 계정·세션을 삭제와 함께 소비한다. 철회 요청은 커밋 후에만 보낸다.
        await db.client.withSession(session => session.withTransaction(async () => {
          const consumed = await flows.deleteOne({ _id, accountId, expiresAt: { $gt: new Date() } }, { session });
          const webSession = await sessions(db).deleteOne({ _id: webHash, accountId, expiresAt: { $gt: new Date() } }, { session });
          const accounts = await db.collection("Account").find({ userId: new ObjectId(accountId) }, { session }).limit(2).toArray();
          if (!consumed.deletedCount || !webSession.deletedCount || accounts.length !== 1 ||
              accounts[0].provider !== flow.provider || accounts[0].providerUserId !== flow.sub) throw new Error("Invalid deletion");
          await deleteWebAccount(db, session, accountId);
        }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" }, timeoutMS: 10_000 }));
        setCookie(reply, web, "", 0);
        const manual = flow.provider === "apple" && !await revokeApple(options, flow.credential);
        return deletedPage(reply, languageOf(req), manual);
      });
    }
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
          // Apple form_post에는 Lax 웹 쿠키가 없을 수 있다. 원래 세션 확인은 같은 출처로 복귀한 뒤 수행한다.
          if (flow.deletion) {
            if (!options.deleteEnabled) return errorPage(reply, languageOf(req));
            const { profile, credential } = await reauthenticate(options, flow.challenge, code);
            const { accountId } = flow.deletion;
            if (profile.provider !== provider || !allowed(profile) || !await active(accountId) ||
                await resolveAccount(db, profile, false) !== accountId) return errorPage(reply, languageOf(req));
            await issue(reply, { kind: "confirm", deletion: flow.deletion, returnTo: "/account", provider,
              sub: profile.sub, credential });
            return reply.redirect("/account/delete/confirm", 303);
          }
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
