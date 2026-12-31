import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { prisma } from "../../common/prisma.js";
import { env } from "../../config/env.js";
import { getBearerToken, resolveUserIdFromSessionToken } from "../../common/auth/session.js";
import { sessionDigest, sessionExpiry } from "../../common/auth/session-token.js";
import { assertAuthenticatedWrite } from "../../common/auth/write-fence.js";
import { ensureDeletionIndex, isStaleLogin, connections, deleteMcpAccount, disconnect, disconnectBody } from "./mcp-connections.js";
import { InvalidIdentity, KeyServiceUnavailable, verifyNativeIdentity, type OAuthProvider } from "./native-identity.js";

class AccountLinkRequired extends Error {}
class AuthWriteBusy extends Error {}

const nativeAuthBody = z.object({
  identityToken: z.string().trim().min(1).max(16384),
  nonce: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional(),
  fullName: z.string().trim().max(512).nullish(),
});

/** 공급자와 sub로만 기존 사용자를 찾는다. 별도 연결 확인 없이 이메일만으로 계정 소유자를 바꾸지 않는다. */
async function signInWithProvider(provider: OAuthProvider, profile: Awaited<ReturnType<typeof verifyNativeIdentity>>, receivedAt: number) {
  const { providerUserId, email, name } = profile;
  const token = randomBytes(32).toString("hex");
  const now = new Date();
  const expiresAt = sessionExpiry(now, now.getTime(), env.AUTH_SESSION_TTL_DAYS);

  // 충돌 재시도 중 탈퇴·재가입이 먼저 끝나도 이전 로그인으로 새 계정을 만들거나 열지 않는다.
  let observedUserId: string | undefined;
  const saveSession = () => prisma.$transaction(async tx => {
    // 공급자 시계가 앞서도 검증 중 탈퇴한 사용자의 요청을 탈퇴 이후 로그인으로 보지 않는다.
    if (await isStaleLogin(tx, provider, providerUserId, Math.min(receivedAt, profile.issuedAt))) throw new InvalidIdentity();
    const account = await tx.account.findUnique({
      where: { provider_providerUserId: { provider, providerUserId } },
      include: { user: true },
    });
    if (observedUserId && observedUserId !== account?.user.id) throw new InvalidIdentity();
    observedUserId = account?.user.id;
    const owner = email && email !== account?.user.email
      ? await tx.user.findUnique({ where: { email }, select: { id: true } })
      : null;

    let userId: string;
    if (account) {
      userId = account.user.id;
      const data: { email?: string; name?: string } = {};
      if (email && !owner && email !== account.user.email) data.email = email;
      if (name && name !== account.user.name) data.name = name;
      // 세션이 비어 있어도 같은 사용자의 로그인끼리 쓰기 충돌이 발생하도록 사용자 문서에 표시한다.
      await tx.user.update({ where: { id: userId }, data: { ...data, thoughtWriteFence: randomUUID() } });
    } else {
      if (owner) throw new AccountLinkRequired();
      const user = await tx.user.create({ data: { email: email ?? `${provider}-${providerUserId}@oauth.local`, name } });
      userId = user.id;
      await tx.account.create({ data: { provider, providerUserId, userId } });
    }

    // 최신 세션만 남기는 기존 정책을 계정 등록과 같은 트랜잭션에서 처리한다.
    await tx.session.deleteMany({ where: { userId } });
    // 새 기기가 직접 등록하기 전까지 이전 기기의 푸시 권한을 유지하지 않는다.
    await tx.pushDeviceToken.updateMany({ where: { userId, isActive: true }, data: { isActive: false } });
    await tx.session.create({ data: { token: sessionDigest(token)!, userId, expiresAt } });
    return { token, userId };
  });

  return retryAuthWrite(saveSession);
}

/** 이미 소비한 nonce를 다시 검사하지 않고 충돌로 롤백된 트랜잭션만 재시도한다. */
async function retryAuthWrite<T>(write: () => Promise<T>) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await write();
    } catch (error) {
      if ((error as { code?: string } | null)?.code !== "P2034") throw error;
    }
  }
  throw new AuthWriteBusy();
}

async function resolveAuthorizedUserId(
  request: Pick<FastifyRequest, "headers">,
  reply: FastifyReply
) {
  const token = getBearerToken(request);
  if (!token) {
    await reply.code(401).send({ message: "로그인이 필요해요." });
    return null;
  }

  const userId = await resolveUserIdFromSessionToken(token, { refreshExpiresAt: false });
  if (!userId) {
    await reply.code(401).send({ message: "세션이 만료되었어요. 다시 로그인해 주세요." });
    return null;
  }

  return {
    userId,
    token,
  };
}

export async function registerAuthRoute(app: FastifyInstance) {
  // 네이티브 인증 시도마다 독립적인 PKCE 검증값을 발급하고 인증 전에는 DB에 쓰지 않는다.
  app.get("/auth/google/challenge", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!env.GOOGLE_CLIENT_ID) return reply.code(503).send({ message: "Google 로그인 설정을 확인해 주세요." });
    const codeVerifier = randomBytes(32).toString("base64url");
    return {
      state: randomBytes(32).toString("base64url"),
      nonce: randomBytes(32).toString("base64url"),
      codeVerifier,
      codeChallenge: createHash("sha256").update(codeVerifier).digest("base64url"),
    };
  });

  for (const provider of ["apple", "google"] as const) {
    app.post(`/auth/${provider}/native`, async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      const receivedAt = Date.now();
      const body = nativeAuthBody.safeParse(request.body);
      if (!body.success || (provider === "google" && !body.data.nonce)) {
        return reply.code(400).send({ message: "로그인 요청을 확인해 주세요." });
      }

      try {
        const profile = await verifyNativeIdentity(provider, body.data.identityToken, body.data.nonce);
        if (provider === "apple") profile.name = body.data.fullName || null;
        return reply.send(await signInWithProvider(provider, profile, receivedAt));
      } catch (error) {
        if (error instanceof InvalidIdentity) {
          return reply.code(401).send({ message: "로그인 정보가 유효하지 않아요. 다시 로그인해 주세요." });
        }
        if (error instanceof AccountLinkRequired) {
          return reply.code(409).send({ code: "ACCOUNT_LINK_REQUIRED", message: "같은 이메일로 가입한 계정이 있어요. 계정 연결이 필요해요." });
        }
        if (error instanceof AuthWriteBusy) {
          return reply.code(503).send({ message: "로그인이 겹쳤어요. 잠시 후 다시 로그인해 주세요." });
        }
        if (error instanceof KeyServiceUnavailable) {
          return reply.code(503).send({ message: "인증 정보를 확인할 수 없어요. 잠시 후 다시 시도해 주세요." });
        }
        request.log.error({ provider }, "[auth] native login failed");
        return reply.code(500).send({ message: "로그인 처리 중 오류가 발생했어요." });
      }
    });
  }

  app.post("/auth/logout", async (request, reply) => {
    const token = getBearerToken(request);
    const digest = token && sessionDigest(token);

    // 늦게 도착한 이전 세션의 로그아웃이 새 기기 등록을 지우지 않도록 삭제와 해제를 묶는다.
    if (token && digest) {
      await retryAuthWrite(() => prisma.$transaction(async tx => {
        const session = await tx.session.findFirst({
          where: { token: { in: [digest, token] } },
          select: { id: true, userId: true },
        });
        if (!session) return;
        await tx.session.delete({ where: { id: session.id } });
        await tx.pushDeviceToken.updateMany({
          where: { userId: session.userId, isActive: true },
          data: { isActive: false },
        });
      }));
    }

    return reply.send({ ok: true });
  });

  app.get("/auth/mcp/connections", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const auth = await resolveAuthorizedUserId(request, reply);
    if (!auth) return;
    return { connections: await connections(prisma, auth.userId) };
  });

  app.post("/auth/mcp/disconnect", { bodyLimit: 1024 }, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const auth = await resolveAuthorizedUserId(request, reply);
    if (!auth) return;
    const body = disconnectBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ message: "연결 정보를 확인해 주세요." });
    try {
      await retryAuthWrite(() => prisma.$transaction(async tx => {
        await assertAuthenticatedWrite(tx, { userId: auth.userId, sessionToken: auth.token });
        await disconnect(tx, auth.userId, body.data.id);
      }));
      return { ok: true };
    } catch (error) {
      if (error instanceof Error && error.message === "UNAUTHORIZED") return reply.code(401).send();
      return reply.code(503).send({ message: "연결 목록을 다시 확인해 주세요." });
    }
  });

  app.post("/auth/account/delete", async (request, reply) => {
    const auth = await resolveAuthorizedUserId(request, reply);
    if (!auth) {
      return;
    }

    const { userId } = auth;
    await ensureDeletionIndex(prisma);

    try {
      await retryAuthWrite(() => prisma.$transaction(async tx => {
        await assertAuthenticatedWrite(tx, { userId, sessionToken: auth.token });
        await deleteMcpAccount(tx, userId);
        await tx.achievementEvent.deleteMany({ where: { userId } });
        await tx.achievementProgress.deleteMany({ where: { userId } });
        await tx.pushDeviceToken.deleteMany({ where: { userId } });
        await tx.notificationSettings.deleteMany({ where: { userId } });
        await tx.routineTemplateWeekdayAssignment.deleteMany({ where: { userId } });
        await tx.recurringOccurrence.deleteMany({ where: { userId } });
        await tx.recurringTodo.deleteMany({ where: { userId } });
        await tx.routineTemplate.deleteMany({ where: { userId } });
        await tx.dailyRecap.deleteMany({ where: { userId } });
        await tx.activeFlow.deleteMany({ where: { userId } });
        await tx.executionRequest.deleteMany({ where: { userId } });
        await tx.breakdownRequest.deleteMany({ where: { userId } });
        await tx.todoCarry.deleteMany({ where: { userId } });
        await tx.thoughtRecord.deleteMany({ where: { userId } });
        await tx.thoughtQuota.deleteMany({ where: { userId } });
        await tx.pageCompletionEvent.deleteMany({ where: { userId } });
        await tx.dailyLog.deleteMany({ where: { userId } });
        await tx.taskSuggestionCandidate.deleteMany({ where: { userId } });
        await tx.task.deleteMany({ where: { userId } });
        await tx.taskCollection.deleteMany({ where: { userId } });
        await tx.session.deleteMany({ where: { userId } });
        await tx.account.deleteMany({ where: { userId } });
        await tx.user.deleteMany({ where: { id: userId } });
      }));
    } catch (error) {
      if (error instanceof Error && error.message === "UNAUTHORIZED") {
        return reply.code(401).send({ message: "세션이 만료되었어요. 다시 로그인해 주세요." });
      }
      throw error;
    }

    return reply.send({ ok: true });
  });
}
