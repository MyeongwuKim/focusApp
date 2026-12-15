import { gql } from "graphql-tag";
import { GraphQLError } from "graphql";
import type { GraphQLContext } from "../../graphql/context.js";
import { requireUserId } from "../../common/utils/require-user-id.js";

export const activityTypeDefs = gql`
  type PlanSuggestion {
    id: ID!
    todoId: ID!
    title: String!
  }

  input PlanSelection {
    id: ID!
    title: String!
  }

  type ThoughtSuggestion {
    id: ID!
    sourceText: String!
    dateKey: String!
    days: Int!
    title: String!
  }

  type DailyRecap {
    reflection: ThoughtSuggestion
    suggestions: [PlanSuggestion!]!
    dateKey: String!
    summary: String!
    stale: Boolean!
    generatedAt: String!
  }

  input CarryTodosInput {
    thoughtSuggestionId: ID
    suggestions: [PlanSelection!]
    dateKey: String!
    targetDateKey: String!
    targetPageId: ID
    todoIds: [ID!]!
    requestId: ID!
    expectedRevision: Int!
  }

  type TodoCarry {
    thoughtSuggestionId: ID
    sourceTodoIds: [ID!]!
    id: ID!
    dateKey: String!
    targetDateKey: String!
    targetPageId: ID!
    titles: [String!]!
    undone: Boolean!
    canUndo: Boolean!
  }

  extend type Query {
    activityDates(monthKey: String!): [String!]!
    recapDates(monthKey: String!): [String!]!
    dailyRecap(dateKey: String!): DailyRecap
    todoCarries(dateKey: String!): [TodoCarry!]!
  }

  extend type Mutation {
    generateDailyRecap(dateKey: String!, includePastIdeas: Boolean = false): DailyRecap!
    carryTodos(input: CarryTodosInput!): TodoCarry!
    undoTodoCarry(id: ID!): TodoCarry!
  }
`;

/** 두 월간 조회 모두 인증된 사용자와 지정 월로 읽기 범위를 제한한다. */
function monthScope(ctx: GraphQLContext, monthKey: string) {
  const userId = requireUserId(ctx);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey)) {
    throw new GraphQLError("INVALID_MONTH", { extensions: { code: "BAD_USER_INPUT" } });
  }
  return { userId, dateKey: { gte: monthKey + "-01", lte: monthKey + "-31" } };
}

/** 최초 생성 대기나 실패로 날짜만 예약된 회고는 표시하지 않는다. */
function savedRecaps(ctx: GraphQLContext, scope: ReturnType<typeof monthScope>) {
  return ctx.prisma.dailyRecap.findMany({
    where: { ...scope, generatedAt: { not: null } },
    select: { dateKey: true },
  });
}

export const activityResolvers = {
  Query: {
    /** 월간 회고 심볼에 사용할 날짜만 최신순으로 반환한다. */
    async recapDates(_: unknown, { monthKey }: { monthKey: string }, ctx: GraphQLContext) {
      const scope = monthScope(ctx, monthKey);
      try {
        const rows = await savedRecaps(ctx, scope);
        return [...new Set(rows.map(row => row.dateKey))].sort().reverse();
      } catch {
        throw new GraphQLError("회고 날짜를 불러오지 못했어요.", { extensions: { code: "ACTIVITY_ERROR" } });
      }
    },
    // 월 목록에는 원문이나 회고 본문을 내려보내지 않는다.
    async activityDates(_: unknown, { monthKey }: { monthKey: string }, ctx: GraphQLContext) {
      const { userId, dateKey } = monthScope(ctx, monthKey);
      const [logs, thoughts, carries, recaps] = await Promise.all([
        ctx.prisma.dailyLog.findMany({ where: { userId, monthKey, OR: [
          { todoCount: { gt: 0 } }, { memo: { not: null } },
          { stoppedFocusSeconds: { gt: 0 } }, { restAccumulatedSeconds: { gt: 0 } },
        ] }, select: { dateKey: true } }),
        ctx.prisma.thoughtRecord.findMany({ where: { userId, recordedDateKey: dateKey }, select: { recordedDateKey: true }, distinct: ["recordedDateKey"] }),
        ctx.prisma.todoCarry.findMany({ where: { userId, dateKey, undone: false }, select: { dateKey: true } }),
        savedRecaps(ctx, { userId, dateKey }),
      ]).catch(() => {
        throw new GraphQLError("활동 날짜를 불러오지 못했어요.", { extensions: { code: "ACTIVITY_ERROR" } });
      });
      const dates = new Set([...logs, ...carries, ...recaps].map(row => row.dateKey));
      for (const record of thoughts) dates.add(record.recordedDateKey);
      return [...dates].sort().reverse();
    },
  },
};
