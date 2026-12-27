import { GraphQLError } from "graphql";
import { gql } from "graphql-tag";
import { getBearerToken } from "../../common/auth/session.js";
import { requireUserId } from "../../common/utils/require-user-id.js";
import { env } from "../../config/env.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { refreshReminderScheduleForUser } from "../notification-batch/notification-reminder-schedule.js";
import type { ThoughtOwner } from "../thought/thought.repository.js";
import { RecurringRepository } from "./recurring.repository.js";

export const recurringTypeDefs = gql`
  type RecurringTodo {
    id: ID!
    content: String!
    weekdays: [Int!]!
    startDateKey: String!
    endDateKey: String
    scheduledTimeHHmm: String
    timeZone: String!
    sourceTodoId: ID
  }

  input CreateRecurringTodoInput {
    clientRequestId: String!
    content: String!
    weekdays: [Int!]!
    startDateKey: String!
    endDateKey: String
    scheduledTimeHHmm: String
    timeZone: String!
    sourceTodoId: ID
  }

  extend type Query {
    recurringTodos: [RecurringTodo!]!
  }

  extend type Mutation {
    createRecurringTodo(input: CreateRecurringTodoInput!): RecurringTodo!
    stopRecurringTodo(id: ID!): Boolean!
    materializeRecurringTodos(dateKey: String!): Int!
  }
`;

const messages: Record<string, string> = {
  UNAUTHORIZED: "로그인이 필요해요.",
  INVALID_RECURRENCE: "반복할 내용과 요일, 날짜, 시간을 확인해 주세요.",
  RECURRENCE_CONFLICT: "반복 설정이나 할 일이 바뀌었어요. 새로고침 후 확인해 주세요.",
  RECURRENCE_DUPLICATE: "해당 요일과 시간에 같은 반복 할 일이 있어요.",
  RECURRENCE_LIMIT: "반복 설정이 너무 많아요. 사용하지 않는 설정을 종료해 주세요.",
};

/** 요청의 인증 사용자만 전달하고 저장소 오류에 포함된 입력값은 응답에 넣지 않는다. */
async function authenticated<T>(ctx: GraphQLContext, action: (repo: RecurringRepository, owner: ThoughtOwner) => Promise<T>) {
  const userId = requireUserId(ctx);
  const sessionToken = getBearerToken(ctx.request);
  try {
    if (!sessionToken) throw new Error("UNAUTHORIZED");
    return await action(new RecurringRepository(ctx.prisma), { userId, sessionToken });
  } catch (error) {
    const code = error instanceof Error && Object.hasOwn(messages, error.message) ? error.message : "RECURRENCE_ERROR";
    throw new GraphQLError(messages[code] ?? "반복 할 일을 처리하지 못했어요.", { extensions: { code } });
  }
}

export const recurringResolvers = {
  Query: {
    recurringTodos: (_: unknown, _args: unknown, ctx: GraphQLContext) =>
      authenticated(ctx, (repo, owner) => repo.list(owner.userId)),
  },
  Mutation: {
    createRecurringTodo: (_: unknown, { input }: { input: unknown }, ctx: GraphQLContext) =>
      authenticated(ctx, (repo, owner) => repo.create(owner, input)),
    stopRecurringTodo: (_: unknown, { id }: { id: string }, ctx: GraphQLContext) =>
      authenticated(ctx, (repo, owner) => repo.stop(owner, id)),
    materializeRecurringTodos: (_: unknown, { dateKey }: { dateKey: string }, ctx: GraphQLContext) =>
      authenticated(ctx, async (repo, owner) => {
        const count = await repo.materialize(owner, dateKey);
        if (count > 0) {
          try {
            await refreshReminderScheduleForUser({ prisma: ctx.prisma, userId: owner.userId, timezone: env.NOTIFICATION_BATCH_TIMEZONE });
          } catch {
            ctx.request.log.warn({ requestId: ctx.request.id }, "recurring reminder refresh deferred");
          }
        }
        return count;
      }),
  },
};
