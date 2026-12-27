import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import Fastify from "fastify";
import { sessionDigest } from "../../common/auth/session-token.js";
import { describe, expect, it, vi } from "vitest";

const url = process.env.DAYLO_TEST_MONGO_URL;
const allowed = Boolean(url && /^mongodb:\/\/127\.0\.0\.1:\d+\/daylo_test_[a-zA-Z0-9_-]+\?replicaSet=daylo-test-rs$/.test(url));

// 테스트 전용 MongoDB에서 서명 검증 이후의 중복 요청 처리와 실제 세션 저장을 함께 확인한다.
describe.skipIf(!allowed)("Google 네이티브 인증 MongoDB 통합", () => {
  it("동시 로그인, 기존 세션 전환, 로그아웃과 탈퇴 시 세션·기기 소유권을 검증한다", { timeout: 20_000 }, async () => {
    const db = new PrismaClient({ datasourceUrl: url! });
    const app = Fastify();
    const sub = randomUUID();
    const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const consumed: string[] = [];
    vi.doMock("../../common/prisma.js", () => ({ prisma: db }));
    vi.doMock("../../config/env.js", () => ({
      env: { GOOGLE_CLIENT_ID: "fixture", AUTH_SESSION_TTL_DAYS: 30 },
    }));
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      keys: [{ ...keys.publicKey.export({ format: "jwk" }), alg: "RS256", kid: "test" }],
    })));
    async function requestBody() {
      const { nonce } = (await app.inject("/auth/google/challenge")).json();
      consumed.push(createHash("sha256").update(nonce).digest("hex"));
      const iat = Math.floor(Date.now() / 1000);
      const data = encode({ kid: "test", alg: "RS256" }) + "." + encode({
        iss: "https://accounts.google.com", aud: "fixture", iat, exp: iat + 3600, sub, nonce,
      });
      return { identityToken: data + "." + sign("RSA-SHA256", Buffer.from(data), keys.privateKey).toString("base64url"), nonce };
    }

    const where = { provider: "google", providerUserId: sub };
    try {
      const { registerAuthRoute } = await import("./auth.route.js");
      await registerAuthRoute(app);
      const submit = (payload: object) => app.inject({ method: "POST", url: "/auth/google/native", payload });
      const first = await requestBody();
      const responses = await Promise.all([submit(first), submit(first)]);
      expect(responses.map(result => result.statusCode).sort()).toEqual([200, 401]);
      const next = await submit(await requestBody());
      expect(next.statusCode).toBe(200);
      expect(await db.account.count({ where })).toBe(1);
      expect(await db.session.count({ where: { userId: next.json().userId } })).toBe(1);
      expect(await db.session.count({ where: { token: next.json().token } })).toBe(0);
      expect(await db.session.count({ where: { token: sessionDigest(next.json().token)! } })).toBe(1);

      // 세션이 없어 deleteMany가 쓰기 충돌을 일으키지 않는 경우에도 마지막 로그인만 살아야 한다.
      const userId = next.json().userId;
      await db.session.deleteMany({ where: { userId } });
      const attempts = await Promise.all([requestBody(), requestBody()]);
      const concurrent = await Promise.all(attempts.map(submit));
      expect(concurrent.map(result => result.statusCode)).toEqual([200, 200]);
      expect(await db.session.count({ where: { userId } })).toBe(1);
      expect(await db.session.count({ where: { userId, token: { in: concurrent.map(r => sessionDigest(r.json().token)!) } } })).toBe(1);

      // 실제 저장소에서 원본 세션 이전, 잘못된 인증 거부, 쓰기 권한, 기기 해제, 탈퇴를 연속 검증한다.
      const { resolveUserIdFromSessionToken } = await import("../../common/auth/session.js");
      const { PushDeviceTokenRepository } = await import("../push-device-token/push-device-token.repository.js");
      const push = new PushDeviceTokenRepository(db);
      const legacyToken = createHash("sha256").update(randomUUID()).digest("hex");
      const digest = sessionDigest(legacyToken)!;
      const query = (token: string) => resolveUserIdFromSessionToken(token, { refreshExpiresAt: false });
      const post = (url: string, token: string) => app.inject({ method: "POST", url, headers: { authorization: "Bearer " + token } });
      await db.session.deleteMany({ where: { userId } });
      await db.session.create({ data: { token: legacyToken, userId, expiresAt: new Date(Date.now() + 60_000) } });
      expect(await Promise.all([query(legacyToken), query(legacyToken)])).toEqual([userId, userId]);
      expect(await db.session.count({ where: { token: digest } })).toBe(1);
      expect(await query(digest)).toBeNull();

      const registration = { userId, sessionToken: legacyToken, pushToken: "ExpoPushToken[" + sub + "]", platform: "ios" };
      await push.registerToken(registration);
      await post("/auth/logout", digest);
      expect(await query(legacyToken)).toBe(userId);
      expect((await post("/auth/logout", legacyToken)).statusCode).toBe(200);
      expect(await query(legacyToken)).toBeNull();
      await expect(push.registerToken(registration)).rejects.toThrow("UNAUTHORIZED");
      expect(await db.pushDeviceToken.count({ where: { userId, isActive: true } })).toBe(0);

      const final = await submit(await requestBody());
      const token = final.json().token;
      await push.registerToken({ ...registration, sessionToken: token });
      await post("/auth/logout", legacyToken);
      expect(await db.pushDeviceToken.count({ where: { userId, isActive: true } })).toBe(1);
      await db.recurringTodo.create({ data: {
        id: randomUUID(), userId, content: "반복", weekdays: [1], timeZone: "Asia/Seoul", startDateKey: "2026-12-26",
      } });
      await db.recurringOccurrence.create({ data: { id: randomUUID(), userId } });
      await db.routineTemplateWeekdayAssignment.create({ data: { userId, weekday: 1 } });
      expect((await post("/auth/account/delete", legacyToken)).statusCode).toBe(401);
      expect((await post("/auth/account/delete", token)).statusCode).toBe(200);
      expect(await db.recurringTodo.count({ where: { userId } })).toBe(0);
      expect(await db.recurringOccurrence.count({ where: { userId } })).toBe(0);
      expect(await db.routineTemplateWeekdayAssignment.count({ where: { userId } })).toBe(0);
      expect(await db.pushDeviceToken.count({ where: { userId } })).toBe(0);
      expect(await db.session.count({ where: { userId } })).toBe(0);
      expect(await db.user.count({ where: { id: userId } })).toBe(0);
    } finally {
      await app.close();
      vi.unstubAllGlobals();
      const account = await db.account.findFirst({ where });
      if (account) {
        await db.pushDeviceToken.deleteMany({ where: { userId: account.userId } });
        await db.recurringTodo.deleteMany({ where: { userId: account.userId } });
        await db.recurringOccurrence.deleteMany({ where: { userId: account.userId } });
        await db.routineTemplateWeekdayAssignment.deleteMany({ where: { userId: account.userId } });
        await db.session.deleteMany({ where: { userId: account.userId } });
        await db.account.deleteMany({ where });
        await db.user.deleteMany({ where: { id: account.userId } });
      }
      await db.oAuthNonce.deleteMany({ where: { id: { in: consumed } } });
      await db.$disconnect();
    }
  });
});
