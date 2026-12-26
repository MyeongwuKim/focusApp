import { createHash } from "node:crypto";

const HASH_PREFIX = "sha256:";
const MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;

/** DB에 저장한 문자열 자체는 어떤 인증·로그아웃 경로에서도 토큰으로 사용하지 않는다. */
export function sessionDigest(token: string) {
  if (!token || token.startsWith(HASH_PREFIX)) return null;
  return HASH_PREFIX + createHash("sha256").update(token).digest("hex");
}

/** 갱신을 반복한 세션도 최초 로그인 후 90일이 지나면 요청·저장·알림에서 모두 제외한다. */
export function activeSessionFilter(now: Date) {
  return { expiresAt: { gt: now }, createdAt: { gt: new Date(now.getTime() - MAX_AGE_MS) } };
}

export function sessionExpiry(createdAt: Date, now: number, ttlDays: number) {
  return new Date(Math.min(createdAt.getTime() + MAX_AGE_MS, now + ttlDays * 86_400_000));
}
