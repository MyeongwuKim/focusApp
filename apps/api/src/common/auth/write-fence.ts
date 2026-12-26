import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { activeSessionFilter, sessionDigest } from "./session-token.js";

/** 새 개인 기록의 저장과 계정 삭제·로그아웃이 같은 트랜잭션 경계에서 교차하지 않게 한다. */
export async function assertAuthenticatedWrite(
  tx: Prisma.TransactionClient,
  owner: { userId: string; sessionToken: string },
) {
  const digest = sessionDigest(owner.sessionToken);
  if (!digest) throw new Error("UNAUTHORIZED");
  const fenceId = randomUUID();
  const user = await tx.user.updateMany({ where: { id: owner.userId }, data: { thoughtWriteFence: fenceId } });
  if (user.count !== 1) throw new Error("UNAUTHORIZED");
  // 전환 직전부터 진행 중이던 작업도 소유자·만료 조건은 동일하게 검사한다.
  const session = await tx.session.updateMany({
    where: {
      userId: owner.userId,
      token: { in: [digest, owner.sessionToken] },
      ...activeSessionFilter(new Date()),
    },
    data: { thoughtWriteFence: fenceId },
  });
  if (session.count !== 1) throw new Error("UNAUTHORIZED");
}
