import { createHash, generateKeyPairSync, sign } from "node:crypto";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerAuthRoute } from "./auth.route.js";

const db = vi.hoisted(() => ({
  $runCommandRaw: vi.fn(),
  account: { findUnique: vi.fn(), create: vi.fn() },
  user: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  pushDeviceToken: { updateMany: vi.fn() },
  session: { deleteMany: vi.fn(), create: vi.fn() },
  oAuthNonce: { create: vi.fn(), deleteMany: vi.fn() },
}));
vi.mock("../../common/prisma.js", () => ({
  prisma: { ...db, $transaction: (run: (tx: typeof db) => Promise<unknown>) => run(db) },
}));
vi.mock("../../config/env.js", () => ({
  env: { GOOGLE_CLIENT_ID: "test-ios", APPLE_CLIENT_IDS: ["test-apple"], AUTH_SESSION_TTL_DAYS: 30 },
}));

const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const publicJwk = { ...keys.publicKey.export({ format: "jwk" }), kid: "fixture", alg: "RS256", use: "sig" };
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
function signed(claims: object, alg = "RS256") {
  const iat = Math.floor(Date.now() / 1000);
  const input = encode({ alg, kid: "fixture" }) + "." + encode({
    iss: "https://accounts.google.com", sub: "12345", aud: "test-ios", iat, exp: iat + 3600,
    email: "fixture@example.test", email_verified: true, ...claims,
  });
  return input + "." + sign("RSA-SHA256", Buffer.from(input), keys.privateKey).toString("base64url");
}

describe("네이티브 로그인", () => {
  let app: ReturnType<typeof Fastify>;
  beforeEach(async () => {
    app = Fastify();
    await registerAuthRoute(app);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ keys: [publicJwk] })));
    db.$runCommandRaw.mockResolvedValue({ ok: 1, cursor: { firstBatch: [] } });
    db.user.create.mockResolvedValue({ id: "new-user" });
  });
  afterEach(async () => {
    await app.close();
    vi.unstubAllGlobals();
  });

  it("캐시되지 않는 서로 다른 PKCE S256 인증 데이터를 생성한다", async () => {
    const result = await app.inject("/auth/google/challenge");
    expect(result.statusCode).toBe(200);
    expect(result.headers["cache-control"]).toBe("no-store");
    const fields = result.json();
    for (const field of ["state", "nonce", "codeVerifier", "codeChallenge"]) {
      expect(fields[field]).toMatch(/^[A-Za-z0-9_-]{43}$/);
    }
    expect(fields.codeChallenge).toBe(createHash("sha256").update(fields.codeVerifier).digest("base64url"));
    expect((await app.inject("/auth/google/challenge")).json().nonce).not.toBe(fields.nonce);
    expect(db.oAuthNonce.create).not.toHaveBeenCalled();
  });
  const login = (identityToken: string, nonce: string) =>
    app.inject({ method: "POST", url: "/auth/google/native", payload: { identityToken, nonce } });

  it("공급자 시계가 앞서도 삭제 이력의 기준은 요청 수신 시각을 넘지 않는다", async () => {
    const { guardDuration } = await import("../../mcp/issuer/account-data.js");
    const { nonce } = (await app.inject("/auth/google/challenge")).json();
    const result = await login(signed({ nonce, iat: Math.floor(Date.now() / 1000) + 45 }), nonce);
    expect(result.statusCode).toBe(200);
    const cutoff = db.$runCommandRaw.mock.lastCall![0].pipeline[0].$match.expiresAt.$gt.$date;
    expect(Date.parse(cutoff)).toBeLessThanOrEqual(Date.now() + guardDuration);
  });

  it("Google 서명과 nonce를 확인하고 최초 로그인에만 새 계정과 세션을 만든다", async () => {
    const { nonce } = (await app.inject("/auth/google/challenge")).json();
    const identityToken = signed({ nonce });
    const result = await login(identityToken, nonce);
    expect(result.statusCode).toBe(200);
    expect(result.json()).toMatchObject({ userId: "new-user", token: expect.stringMatching(/^[a-f0-9]{64}$/) });
    const stored = db.session.create.mock.calls[0][0].data.token;
    expect(stored).toBe("sha256:" + createHash("sha256").update(result.json().token).digest("hex"));
    expect(db.account.create).toHaveBeenCalledWith({ data: { provider: "google", providerUserId: "12345", userId: "new-user" } });
    expect(db.oAuthNonce.create).toHaveBeenCalledWith({ data: {
      id: createHash("sha256").update(nonce).digest("hex"), expiresAt: expect.any(Date),
    } });
    db.oAuthNonce.create.mockRejectedValueOnce({ code: "P2002" });
    expect((await login(identityToken, nonce)).statusCode).toBe(401);
    expect(db.session.create).toHaveBeenCalledTimes(1);
  });

  it("이메일이 기존 다른 사용자와 겹쳐도 provider와 sub에 연결된 계정만 사용한다", async () => {
    const { nonce } = (await app.inject("/auth/google/challenge")).json();
    db.user.findUnique.mockResolvedValue({ id: "unrelated" });
    db.account.findUnique.mockResolvedValue({ user: { id: "original", email: "old@oauth.local" } });
    const result = await login(signed({ nonce }), nonce);
    expect(result.json().userId).toBe("original");
    expect(db.user.update).toHaveBeenCalledWith({ where: { id: "original" }, data: { thoughtWriteFence: expect.any(String) } });
    expect(db.account.create).not.toHaveBeenCalled();
  });

  it("인증은 한 번만 하고 트랜잭션 쓰기 충돌은 최대 두 번 재시도한다", async () => {
    const { nonce } = (await app.inject("/auth/google/challenge")).json();
    db.account.findUnique.mockRejectedValue({ code: "P2034" });
    expect((await login(signed({ nonce }), nonce)).statusCode).toBe(503);
    expect(db.account.findUnique).toHaveBeenCalledTimes(3);
    expect(db.oAuthNonce.create).toHaveBeenCalledTimes(1);
  });

  it.each([null, { user: { id: "new-owner", email: "test@example.test" } }])(
    "로그인 재시도 중 기존 계정이 사라지거나 바뀌면 새 가입·세션 발급을 중단한다", async replacement => {
      const { nonce } = (await app.inject("/auth/google/challenge")).json();
      db.account.findUnique.mockResolvedValueOnce({ user: { id: "original", email: "test@example.test" } })
        .mockResolvedValueOnce(replacement);
      db.user.update.mockRejectedValueOnce({ code: "P2034" });
      expect((await login(signed({ nonce }), nonce)).statusCode).toBe(401);
      expect(db.user.create).not.toHaveBeenCalled();
      expect(db.session.create).not.toHaveBeenCalled();
      expect(db.account.findUnique).toHaveBeenCalledTimes(2);
    });

  it("가입 이메일만 일치하면 다른 사용자의 데이터에 자동으로 연결하지 않는다", async () => {
    const { nonce } = (await app.inject("/auth/google/challenge")).json();
    db.user.findUnique.mockResolvedValue({ id: "unrelated" });
    const result = await login(signed({ nonce }), nonce);
    expect(result.statusCode).toBe(409);
    expect(result.json().code).toBe("ACCOUNT_LINK_REQUIRED");
    expect(db.session.create).not.toHaveBeenCalled();
    expect(db.account.create).not.toHaveBeenCalled();
  });

  it("서명·환경·발급자·만료 시간·nonce가 잘못되면 DB에 접근하지 않는다", async () => {
    const { nonce } = (await app.inject("/auth/google/challenge")).json();
    const valid = signed({ nonce });
    const cases = [{ iss: "test" }, { exp: 1 }, { sub: "" }, { aud: "other-ios" },
      { nonce: "different" }, { azp: "other-ios" }, { iat: 1 }, { exp: "invalid" }];
    for (const token of [
      ...cases.map(fields => signed({ nonce, ...fields })),
      signed({ nonce }, "HS256"), valid + ".extra", valid.replace(/\.[^.]+$/, ".AAAA"),
    ]) {
      expect((await login(token, nonce)).statusCode).toBe(401);
    }
    expect(db.oAuthNonce.create).not.toHaveBeenCalled();
    expect(db.account.findUnique).not.toHaveBeenCalled();
  });

  it("Apple nonce가 서로 다르거나 한쪽에만 있으면 거부하고 검증된 로그인도 한 번만 허용한다", async () => {
    const nonce = "N".repeat(43);
    const claims = { iss: "https://appleid.apple.com", aud: "test-apple" };
    const apple = (identityToken: string, code?: string) => app.inject({
      method: "POST", url: "/auth/apple/native", payload: { identityToken, nonce: code },
    });
    const token = signed({ ...claims, nonce });
    expect((await apple(token)).statusCode).toBe(401);
    expect((await apple(token, "A".repeat(43))).statusCode).toBe(401);
    expect((await apple(signed(claims), nonce)).statusCode).toBe(401);
    expect(db.oAuthNonce.create).not.toHaveBeenCalled();
    expect((await apple(token, nonce)).statusCode).toBe(200);
    db.oAuthNonce.create.mockRejectedValueOnce({ code: "P2002" });
    expect((await apple(token, nonce)).statusCode).toBe(401);
    expect(db.session.create).toHaveBeenCalledTimes(1);
  });

  it("기존 Apple 앱의 nonce 없는 토큰도 중복해서 사용할 수 없다", async () => {
    const payload = { identityToken: signed({ iss: "https://appleid.apple.com", aud: "test-apple" }) };
    const submit = () => app.inject({ method: "POST", url: "/auth/apple/native", payload });
    expect((await submit()).statusCode).toBe(200);
    db.oAuthNonce.create.mockRejectedValueOnce({ code: "P2002" });
    expect((await submit()).statusCode).toBe(401);
    expect(db.oAuthNonce.create.mock.calls[1][0]).toEqual(db.oAuthNonce.create.mock.calls[0][0]);
    expect(db.session.create).toHaveBeenCalledTimes(1);
  });

  it("Apple 네이티브 로그인은 유지하고 이전 웹·네이티브 로그인 경로는 닫는다", async () => {
    const apple = await app.inject({ method: "POST", url: "/auth/apple/native", payload: {
      identityToken: signed({ iss: "https://appleid.apple.com", aud: "test-apple" }),
    } });
    expect(apple.statusCode).toBe(200);
    expect(db.account.create).toHaveBeenCalledWith({ data: { provider: "apple", providerUserId: "12345", userId: "new-user" } });
    for (const provider of ["kakao", "naver"]) {
      expect((await app.inject({ method: "POST", url: `/auth/${provider}/native` })).statusCode).toBe(404);
      expect((await app.inject(`/auth/${provider}/start`)).statusCode).toBe(404);
      expect((await app.inject(`/auth/${provider}/callback`)).statusCode).toBe(404);
    }
  });
});
