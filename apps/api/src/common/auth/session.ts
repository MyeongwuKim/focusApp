import type { FastifyRequest } from "fastify";
import { prisma } from "../prisma.js";
import { env } from "../../config/env.js";
import { activeSessionFilter, sessionDigest, sessionExpiry } from "./session-token.js";

export function getBearerToken(request: Pick<FastifyRequest, "headers">): string | null {
  const authHeader = request.headers.authorization;
  return authHeader?.startsWith("Bearer ")
    ? authHeader.replace("Bearer ", "")
    : null;
}

type ResolveSessionOptions = {
  refreshExpiresAt?: boolean;
  now?: number;
};

/** 기존 32바이트 토큰은 첫 사용 시에만 변환한다. 다른 요청이 먼저 교체했어도 같은 해시로 재조회한다. */
export async function resolveUserIdFromSessionToken(
  token: string,
  options: ResolveSessionOptions = {}
): Promise<string | null> {
  const digest = sessionDigest(token);
  if (!digest) return null;
  const now = options.now ?? Date.now();
  const active = activeSessionFilter(new Date(now));
  const readSession = () => prisma.session.findUnique({
    where: { token: digest, ...active },
    select: { userId: true, createdAt: true, expiresAt: true },
  });
  let session = await readSession();
  if (!session && /^[a-f0-9]{64}$/.test(token)) {
    await prisma.session.updateMany({
      where: { token, ...active },
      data: { token: digest },
    });
    session = await readSession();
  }
  if (!session) return null;

  const refreshWindowMs = env.AUTH_SESSION_REFRESH_WINDOW_DAYS * 86_400_000;
  if ((options.refreshExpiresAt ?? true) && session.expiresAt.getTime() - now <= refreshWindowMs) {
    const nextExpiresAt = sessionExpiry(session.createdAt, now, env.AUTH_SESSION_TTL_DAYS);
    // 먼저 갱신한 요청의 만료 시각을 줄이거나 삭제된 세션을 복구하지 않는다.
    if (nextExpiresAt > session.expiresAt) {
      await prisma.session.updateMany({
        where: { token: digest, expiresAt: session.expiresAt },
        data: { expiresAt: nextExpiresAt },
      });
    }
  }

  return session.userId;
}
