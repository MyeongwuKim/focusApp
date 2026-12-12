import { GraphQLError } from "graphql";
import { getBearerToken } from "../../common/auth/session.js";
import { requireUserId } from "../../common/utils/require-user-id.js";
import { env } from "../../config/env.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { refreshReminderScheduleForUser } from "../notification-batch/notification-reminder-schedule.js";
import type { ThoughtOwner } from "../thought/thought.repository.js";
import { CarryRepository } from "./carry.repository.js";

const messages: Record<string, string> = {
  INVALID_CARRY: "할 일과 이월할 날짜를 확인해 주세요.",
  UNAUTHORIZED: "로그인이 필요해요.",
  CARRY_DUPLICATE: "같은 시간에 같은 할 일이 있어요. 선택한 항목을 확인해 주세요.",
  CARRY_CONFLICT: "할 일이나 페이지가 변경됐어요. 새로고침 후 확인해 주세요.",
  CARRY_SCHEDULE: "해당 날짜에 예약할 수 없는 시각이 있어요.",
  DAYLO_RENEWAL_DISABLED: "현재 이월을 사용할 수 없어요.",
};

async function safe<T>(ctx: GraphQLContext, action: (repo: CarryRepository, userId: string) => Promise<T>) {
  const userId = requireUserId(ctx);
  try {
    if (!env.DAYLO_RENEWAL_ENABLED) throw new Error("DAYLO_RENEWAL_DISABLED");
    return await action(new CarryRepository(ctx.prisma, env.NOTIFICATION_BATCH_TIMEZONE), userId);
  } catch (error) {
    const code = error instanceof Error && Object.hasOwn(messages, error.message) ? error.message : "CARRY_ERROR";
    throw new GraphQLError(messages[code] ?? "이월 기록을 처리하지 못했어요.", { extensions: { code } });
  }
}

function write<T>(ctx: GraphQLContext, action: (repo: CarryRepository, owner: ThoughtOwner) => Promise<T>) {
  return safe(ctx, async (repo, userId) => {
    const sessionToken = getBearerToken(ctx.request);
    if (!sessionToken) throw new Error("UNAUTHORIZED");
    const result = await action(repo, { userId, sessionToken });
    // 이월은 이미 커밋됐다. 알림 재계산 실패로 클라이언트가 이월을 반복하지 않게 한다.
    try { await refreshReminderScheduleForUser({ prisma: ctx.prisma, userId, timezone: env.NOTIFICATION_BATCH_TIMEZONE }); }
    catch { ctx.request.log.warn({ requestId: ctx.request.id }, "carry reminder refresh deferred"); }
    return result;
  });
}

/** 인증 사용자에게 출발일 이력과 이월·취소 결과만 반환한다. */
export const carryResolvers = {
  Query: {
    todoCarries: (_: unknown, { dateKey }: { dateKey: string }, ctx: GraphQLContext) => safe(ctx, (repo, userId) => repo.list(userId, dateKey)),
  },
  Mutation: {
    carryTodos: (_: unknown, { input }: { input: unknown }, ctx: GraphQLContext) => write(ctx, (repo, owner) => repo.carry(owner, input)),
    undoTodoCarry: (_: unknown, { id }: { id: string }, ctx: GraphQLContext) => write(ctx, (repo, owner) => repo.undo(owner, id)),
  },
};
