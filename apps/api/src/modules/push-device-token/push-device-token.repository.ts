import type { PrismaClient, PushDeviceToken } from "@prisma/client";
import { assertAuthenticatedWrite } from "../../common/auth/write-fence.js";

interface RegisterPushDeviceTokenInput {
  sessionToken: string;
  userId: string;
  pushToken: string;
  platform: string;
}

export class PushDeviceTokenRepository {
  constructor(private readonly prisma: PrismaClient) {}

  /** 활성 세션에서만 기기 토큰을 교체하고, 이전 계정에 연결된 같은 기기는 새 소유자로 전환한다. */
  registerToken(input: RegisterPushDeviceTokenInput): Promise<PushDeviceToken> {
    return this.prisma.$transaction(async tx => {
      await assertAuthenticatedWrite(tx, input);
      const { userId, pushToken, platform } = input;
      await tx.pushDeviceToken.updateMany({
        where: { userId, isActive: true, pushToken: { not: pushToken } },
        data: { isActive: false },
      });
      const registration = { userId, platform, isActive: true, lastSeenAt: new Date() };
      return tx.pushDeviceToken.upsert({
        where: { pushToken },
        create: { ...registration, pushToken },
        update: registration,
      });
    });
  }

  deactivateToken(input: { userId: string; sessionToken: string; pushToken: string }): Promise<boolean> {
    return this.prisma.$transaction(async tx => {
      await assertAuthenticatedWrite(tx, input);
      const result = await tx.pushDeviceToken.updateMany({
        where: { userId: input.userId, pushToken: input.pushToken },
        data: { isActive: false },
      });
      return result.count > 0;
    });
  }

  deactivateTokens(pushTokens: string[]): Promise<number> {
    if (pushTokens.length === 0) {
      return Promise.resolve(0);
    }

    return this.prisma.pushDeviceToken
      .updateMany({
        where: {
          pushToken: { in: pushTokens },
        },
        data: {
          isActive: false,
        },
      })
      .then((result) => result.count);
  }

  findActiveTokensByUserIds(userIds: string[]) {
    if (userIds.length === 0) {
      return Promise.resolve([] as PushDeviceToken[]);
    }

    return this.prisma.pushDeviceToken.findMany({
      where: {
        userId: { in: userIds },
        isActive: true,
      },
      orderBy: {
        updatedAt: "desc",
      },
    });
  }
}
