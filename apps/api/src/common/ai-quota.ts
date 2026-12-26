import { randomUUID } from "node:crypto";
import { env } from "../config/env.js";
import { prisma } from "./prisma.js";
import { assertAuthenticatedWrite } from "./auth/write-fence.js";
import { resolveUserIdFromSessionToken } from "./auth/session.js";

/** 인증된 사용자별로 AI 호출 한 건을 먼저 차감하고, 외부 호출은 트랜잭션 밖에서 실행한다. */
export async function withAiQuota<T>(
  userId: string, sessionToken: string, id: string, run: () => Promise<T>,
): Promise<T> {
  if (!env.OPENAI_API_KEY) throw Object.assign(new Error("OPENAI_KEY_MISSING"), { code: "OPENAI_KEY_MISSING" });
  const attemptId = randomUUID();
  await prisma.$transaction(async tx => {
    await assertAuthenticatedWrite(tx, { userId, sessionToken });
    const quota = await tx.thoughtQuota.findUnique({ where: { userId } });
    const now = new Date();
    const dayKey = now.toISOString().slice(0, 10);
    const count = quota?.dayKey === dayKey ? quota.count : 0;
    if ((quota?.leaseUntil && quota.leaseUntil > now) || count >= env.THOUGHT_DAILY_LIMIT) {
      throw new Error("AI_LIMIT");
    }
    const usage = {
      count: count + 1, dayKey, activeRecordId: id, activeAttemptId: attemptId,
      leaseUntil: new Date(now.getTime() + 30_000),
    };
    await tx.thoughtQuota.upsert({ where: { userId }, create: { userId, ...usage }, update: usage });
  });
  try {
    const result = await run();
    if (await resolveUserIdFromSessionToken(sessionToken, { refreshExpiresAt: false }) !== userId) {
      throw new Error("UNAUTHORIZED");
    }
    return result;
  } finally {
    // 늦은 응답이 다음 요청의 잠금을 풀지 않게 시도 ID까지 확인한다.
    await prisma.thoughtQuota.updateMany({
      where: { userId, activeRecordId: id, activeAttemptId: attemptId },
      data: { activeRecordId: null, activeAttemptId: null, leaseUntil: null },
    });
  }
}
