import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";

/** 새 개인 기록의 저장과 계정 삭제·로그아웃이 같은 트랜잭션 경계에서 교차하지 않게 한다. */
export async function assertAuthenticatedWrite(
  tx: Prisma.TransactionClient,
  owner: { userId: string; sessionToken: string },
) {
  const fenceId = randomUUID();
  const user = await tx.user.updateMany({ where: { id: owner.userId }, data: { thoughtWriteFence: fenceId } });
  if (user.count !== 1) throw new Error("UNAUTHORIZED");
  const session = await tx.session.updateMany({ where: { token: owner.sessionToken, userId: owner.userId, expiresAt: { gt: new Date() } }, data: { thoughtWriteFence: fenceId } });
  if (session.count !== 1) throw new Error("UNAUTHORIZED");
}
