import { GraphQLError } from "graphql";
import { gql } from "graphql-tag";
import { getBearerToken } from "../../common/auth/session.js";
import { requireUserId } from "../../common/utils/require-user-id.js";
import { env } from "../../config/env.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { refreshReminderScheduleForUser } from "../notification-batch/notification-reminder-schedule.js";
import { PlanningService } from "./planning.service.js";

export const planningTypeDefs = gql`
  input SchedulePreviewInput { today: String!, command: String!, availableMinutes: Int }
  input ScheduleTimeInput { dateKey: String!, todoId: ID!, expectedRevision: Int!, scheduledStartAt: String! }
  type ScheduleItem { id: ID!, content: String!, scheduledStartAt: String, targetFocusMinutes: Int }
  type SchedulePreview {
    dateKey: String!
    targetDateKey: String!
    expectedRevision: Int!
    scheduledStartAt: String
    items: [ScheduleItem!]!
    reason: String!
  }
  extend type Mutation {
    previewSchedule(input: SchedulePreviewInput!): SchedulePreview!
    confirmScheduleTime(input: ScheduleTimeInput!): Boolean!
  }
`;

const messages: Record<string, string> = {
  UNAUTHORIZED: "로그인이 필요해요.",
  PLAN_INVALID: "옮길 할 일과 날짜 또는 시각을 더 자세히 적어 주세요.",
  PLAN_NOT_FOUND: "해당 날짜에서 옮길 수 있는 할 일을 찾지 못했어요.",
  PLAN_AMBIGUOUS: "비슷한 할 일이 여러 개예요. 정확한 이름을 적어 주세요.",
  PLAN_FITS: "예상 시간이 있는 할 일은 지금 가능한 시간 안에 들어와요.",
  PLAN_DURATION: "시간에 맞춰 제안하려면 할 일의 목표 시간을 먼저 정해 주세요.",
  PLAN_CLOCK: "같은 날짜의 시각만 변경할 수 있어요. 앞으로의 시각을 골라 주세요.",
  PLAN_CONFLICT: "일정이 변경됐어요. 다시 확인해 주세요.",
  PLAN_LIMIT: "오늘 AI 사용 한도를 모두 사용했어요.",
  PLAN_BUSY: "다른 AI 작업이 진행 중이에요. 잠시 뒤 다시 시도해 주세요.",
  PLAN_AI: "일정을 해석하지 못했어요. 날짜와 할 일을 간단하게 적어 주세요.",
};

/** 명령 원문이나 공급자 응답이 오류 로그·GraphQL 응답으로 전달되지 않게 한다. */
function mutation(action: "preview" | "confirmTime") {
  return async (_: unknown, args: { input: unknown }, ctx: GraphQLContext) => {
    const userId = requireUserId(ctx);
    try {
      const sessionToken = getBearerToken(ctx.request);
      if (!sessionToken) throw new Error("UNAUTHORIZED");
      const service = new PlanningService(ctx.prisma, env.NOTIFICATION_BATCH_TIMEZONE, {
        apiKey: env.OPENAI_API_KEY, model: env.OPENAI_THOUGHT_MODEL ?? env.OPENAI_MODEL, limit: env.THOUGHT_DAILY_LIMIT,
      });
      const result = await service[action]({ userId, sessionToken }, args.input);
      if (action === "confirmTime") {
        try { await refreshReminderScheduleForUser({ prisma: ctx.prisma, userId, timezone: env.NOTIFICATION_BATCH_TIMEZONE }); }
        catch { ctx.request.log.warn({ requestId: ctx.request.id }, "schedule reminder refresh deferred"); }
      }
      return result;
    } catch (error) {
      const code = error instanceof Error && Object.hasOwn(messages, error.message) ? error.message : "PLAN_ERROR";
      throw new GraphQLError(messages[code] ?? "일정 요청을 처리하지 못했어요.", { extensions: { code } });
    }
  };
}

export const planningResolvers = {
  Mutation: { previewSchedule: mutation("preview"), confirmScheduleTime: mutation("confirmTime") },
};
