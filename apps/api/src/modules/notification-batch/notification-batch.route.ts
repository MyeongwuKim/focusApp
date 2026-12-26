import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { env } from "../../config/env.js";
import { prisma } from "../../common/prisma.js";
import { captureServerError, resolveErrorCode } from "../../common/observability/sentry.js";
import { getBearerToken } from "../../common/auth/session.js";
import { verifySchedulerIdentity } from "../auth/native-identity.js";
import { runNotificationBatch } from "./notification-batch.service.js";

const requestSchema = z.object({
  dryRun: z.boolean().optional(),
  force: z.boolean().optional(),
});

async function isAuthorized(request: FastifyRequest) {
  // 내부 타이머는 HTTP 인증과 무관하다. 외부 실행은 비밀값이 설정된 경우에만 허용한다.
  if (!env.BATCH_API_SECRET) return false;

  const provided = request.headers["x-batch-secret"];
  if (typeof provided !== "string") return false;
  const secret = Buffer.from(env.BATCH_API_SECRET);
  const candidate = Buffer.from(provided);
  if (candidate.length !== secret.length || !timingSafeEqual(candidate, secret)) return false;

  // 기존 헤더 인증을 유지하되 OIDC 설정이 하나라도 있으면 두 검사를 모두 통과해야 한다.
  const { BATCH_SCHEDULER_SUBJECT: subject, BATCH_SCHEDULER_AUDIENCE: audience } = env;
  if (!subject && !audience) return true;
  const token = getBearerToken(request);
  if (!subject || !audience || !token) return false;
  try {
    await verifySchedulerIdentity(token, subject, audience);
    return true;
  } catch {
    return false;
  }
}

function replyUnauthorized(reply: FastifyReply) {
  return reply.code(401).send({
    message: "배치 실행 권한이 없어요.",
  });
}

export async function registerNotificationBatchRoute(app: FastifyInstance) {
  app.post("/api/notifications/batch/run", async (request, reply) => {
    if (!await isAuthorized(request)) {
      return replyUnauthorized(reply);
    }

    const parsed = requestSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({
        message: "요청 본문 형식이 올바르지 않아요.",
      });
    }

    try {
      const result = await runNotificationBatch({
        prisma,
        dryRun: parsed.data.dryRun ?? false,
        force: parsed.data.force ?? false,
        timezone: env.NOTIFICATION_BATCH_TIMEZONE,
        logger: request.log,
      });

      const { checkedUsers, eligibleUsers, sentCount, attemptedTokenCount, dryRun, force } = result;
      return reply.send({ checkedUsers, eligibleUsers, sentCount, attemptedTokenCount, dryRun, force });
    } catch (error) {
      request.log.error("[notification-batch] run failed");
      captureServerError(error, {
        requestId: request.id,
        method: request.method,
        route: request.routeOptions.url ?? "unmatched",
        statusCode: 500,
        errorCode: resolveErrorCode(error),
      });
      return reply.code(500).send({
        message: "알림 배치 실행 중 오류가 발생했어요.",
      });
    }
  });
}
