import { GraphQLError } from "graphql";
import { getBearerToken } from "../../common/auth/session.js";
import { requireUserId } from "../../common/utils/require-user-id.js";
import { env } from "../../config/env.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { refreshReminderAfterCommit } from "../daily-log/daily-log.resolver.js";
import { activeTimers } from "./execution.state.js";
import { execute, readActiveFlow } from "./execution.service.js";

const messages: Record<string, string> = {
  UNAUTHORIZED: "로그인이 필요해요.",
  CONFLICT: "실행 상태가 변경되었어요. 다시 확인해 주세요.",
  FLOW_BUSY: "이미 진행 중인 실행이 있어요.",
  INVALID_EXECUTION: "실행할 할 일을 다시 확인해 주세요.",
};

async function handle(context: GraphQLContext, action: "activeTimer" | "activeFlow" | "startFlow" | "controlFlow" | "stopTodoFocus", input?: unknown) {
  const userId = requireUserId(context);
  try {
    const db = context.prisma;
    if (action === "activeTimer") return (await activeTimers(db, userId))[0] ?? null;
    if (action === "activeFlow") return await db.$transaction(tx => readActiveFlow(tx, userId));
    const sessionToken = getBearerToken(context.request);
    if (!sessionToken) throw new Error("UNAUTHORIZED");
    const result = await execute(db, { userId, sessionToken }, action, input, env.NOTIFICATION_BATCH_TIMEZONE);
    if (result.refresh) await refreshReminderAfterCommit(context, userId);
    if (action === "stopTodoFocus") return result.dailyLog;
    return action === "startFlow" ? result.flow : result;
  } catch (error) {
    const code = error instanceof Error && Object.hasOwn(messages, error.message) ? error.message : "EXECUTION_ERROR";
    throw new GraphQLError(messages[code] ?? "실행 상태를 확인하지 못했어요.", { extensions: { code } });
  }
}

/** 계정별 복귀 정보와 실행 요청을 기존 세션으로 처리한다. 완료·집중 종료 후에만 알림을 다시 계산한다. */
export const executionResolvers = {
  Query: {
    activeFlow: (_: unknown, __: unknown, ctx: GraphQLContext) => handle(ctx, "activeFlow"),
    activeTimer: (_: unknown, __: unknown, ctx: GraphQLContext) => handle(ctx, "activeTimer"),
  },
  Mutation: {
    startFlow: (_: unknown, args: { input: unknown }, ctx: GraphQLContext) => handle(ctx, "startFlow", args.input),
    controlFlow: (_: unknown, args: { input: unknown }, ctx: GraphQLContext) => handle(ctx, "controlFlow", args.input),
    stopTodoFocus: (_: unknown, args: { input: unknown }, ctx: GraphQLContext) => handle(ctx, "stopTodoFocus", args.input),
  },
};
