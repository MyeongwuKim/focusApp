import { generateKeyPairSync, sign } from "node:crypto";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerNotificationBatchRoute } from "./notification-batch.route.js";

const { db, env } = vi.hoisted(() => ({
  env: {
    BATCH_API_SECRET: undefined as string | undefined, NOTIFICATION_BATCH_TIMEZONE: "Asia/Seoul",
    BATCH_SCHEDULER_SUBJECT: undefined as string | undefined, BATCH_SCHEDULER_AUDIENCE: undefined as string | undefined,
  },
  db: {
    notificationSettings: { findMany: vi.fn(), update: vi.fn() },
    session: { findMany: vi.fn(), findFirst: vi.fn() },
    dailyLog: { findUnique: vi.fn() },
    pushDeviceToken: { findMany: vi.fn(), findFirst: vi.fn() },
  },
}));
vi.mock("../../common/prisma.js", () => ({ prisma: db }));
vi.mock("../../config/env.js", () => ({ env }));

describe("알림 배치 HTTP 접근과 개인정보 보호", () => {
  const userId = "private-fixture-user";
  const content = "private-fixture-todo";
  const secret = "fixture-batch-secret";
  let app: ReturnType<typeof Fastify>;
  let logs: string[];
  const send = (provided?: string, dryRun = true) => app.inject({
    method: "POST", url: "/api/notifications/batch/run",
    headers: provided ? { "x-batch-secret": provided } : {},
    payload: { force: true, dryRun },
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ data: [] })));
    logs = [];
    app = Fastify({ logger: { stream: { write: line => { logs.push(line); } } } });
    await registerNotificationBatchRoute(app);
    env.BATCH_API_SECRET = secret;
    env.BATCH_SCHEDULER_SUBJECT = env.BATCH_SCHEDULER_AUDIENCE = undefined;
    db.notificationSettings.findMany.mockResolvedValue([{
      userId, pushEnabled: true, typeIncomplete: true, systemPermission: "granted",
      intervalMinutes: 30, dayMode: "everyday", activeStartTime: "00:00", activeEndTime: "23:59",
    }]);
    db.session.findMany.mockResolvedValue([{ userId }]);
    db.session.findFirst.mockResolvedValue({ id: "fixture-session" });
    db.pushDeviceToken.findMany.mockResolvedValue([]);
    db.pushDeviceToken.findFirst.mockResolvedValue({ id: "fixture-device" });
    db.dailyLog.findUnique.mockResolvedValue({ todos: [{ content, done: false }], todoCount: 1 });
  });

  afterEach(async () => {
    await app.close();
    vi.unstubAllGlobals();
  });

  it.each([
    [undefined, undefined],
    [undefined, secret],
    [secret, undefined],
    [secret, "short"],
    [secret, "fixture-batch-secreX"],
  ])("서버 설정이나 호출자 인증이 유효하지 않으면 강제 실행도 거절한다 (%#)", async (configured, provided) => {
    env.BATCH_API_SECRET = configured;
    const response = await send(provided, false);
    expect(response.statusCode).toBe(401);
    expect(db.notificationSettings.findMany).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("스케줄러 인증 설정은 정확한 서비스 계정과 대상의 서명된 토큰을 추가로 요구한다", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const subject = "123456789012345678901";
    const audience = "https://api.example.invalid/api/notifications/batch/run";
    const iat = Math.floor(Date.now() / 1000);
    const encode = (data: object) => Buffer.from(JSON.stringify(data)).toString("base64url");
    const identity = (overrides: object) => {
      const body = encode({ alg: "RS256", kid: "scheduler" }) + "." + encode({
        iss: "https://accounts.google.com", sub: subject, aud: audience, iat, exp: iat + 3600, ...overrides,
      });
      return body + "." + sign("RSA-SHA256", Buffer.from(body), privateKey).toString("base64url");
    };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      keys: [{ ...publicKey.export({ format: "jwk" }), alg: "RS256", kid: "scheduler" }],
    })));
    const submit = (token: string) => app.inject({
      method: "POST", url: "/api/notifications/batch/run", payload: { dryRun: true, force: true },
      headers: { "x-batch-secret": secret, authorization: "Bearer " + token },
    });
    env.BATCH_SCHEDULER_SUBJECT = subject;
    expect((await submit(identity({}))).statusCode).toBe(401);
    env.BATCH_SCHEDULER_AUDIENCE = audience;
    expect((await send(secret)).statusCode).toBe(401);
    for (const claims of [{ sub: "other" }, { aud: "other" }, { exp: iat - 1 }]) {
      expect((await submit(identity(claims))).statusCode).toBe(401);
    }
    expect(db.notificationSettings.findMany).not.toHaveBeenCalled();
    expect((await submit(identity({}))).statusCode).toBe(200);
  });

  it("인증된 모의 발송의 HTTP 응답과 로그에는 집계만 남긴다", async () => {
    const response = await send(secret);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      checkedUsers: 1, eligibleUsers: 1, sentCount: 1, attemptedTokenCount: 0, dryRun: true, force: true,
    });
    const output = logs.join("");
    expect(output).toContain('"sentCount":1');
    for (const marker of [userId, content, secret, "deliveries"]) expect(output).not.toContain(marker);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("세션이 없으면 강제 실행해도 개인 기록이나 기기 토큰을 조회하지 않는다", async () => {
    db.session.findMany.mockResolvedValueOnce([]);
    const response = await send(secret, false);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ eligibleUsers: 0, sentCount: 0, attemptedTokenCount: 0 });
    expect(db.dailyLog.findUnique).not.toHaveBeenCalled();
    expect(db.pushDeviceToken.findMany).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["세션 만료", "기기 소유자 변경", "유효"])("발송 직전 상태가 %s인 기기를 다시 판정한다", async state => {
    db.pushDeviceToken.findMany.mockResolvedValueOnce([{ pushToken: "fixture-device-token" }]);
    if (state === "세션 만료") db.session.findFirst.mockResolvedValueOnce(null);
    if (state === "기기 소유자 변경") db.pushDeviceToken.findFirst.mockResolvedValueOnce(null);
    const response = await send(secret, false);
    expect(response.statusCode).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(state === "유효" ? 1 : 0);
    for (const marker of [userId, content, "fixture-device-token", "deliveries"]) {
      expect(response.body + logs.join("")).not.toContain(marker);
    }
  });

  it("처리 중 예외가 나도 오류의 개인 정보는 로그와 응답에 노출하지 않는다", async () => {
    db.dailyLog.findUnique.mockRejectedValueOnce(new Error(content));
    const response = await send(secret);
    expect(response.statusCode).toBe(500);
    expect(response.body + logs.join("")).not.toContain(content);
  });
});
