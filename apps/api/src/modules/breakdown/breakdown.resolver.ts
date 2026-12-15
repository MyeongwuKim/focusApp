import { GraphQLError } from "graphql";
import { gql } from "graphql-tag";
import { getBearerToken } from "../../common/auth/session.js";
import { requireUserId } from "../../common/utils/require-user-id.js";
import { env } from "../../config/env.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { generateBreakdown } from "./breakdown-ai.js";
import { BreakdownService } from "./breakdown.service.js";

export const breakdownTypeDefs = gql`
  input SuggestTodoBreakdownInput {
    dateKey: String!
    todoId: String!
    expectedRevision: Int!
    requestId: String!
  }
  input ApplyTodoBreakdownInput {
    dateKey: String!
    todoId: String!
    expectedRevision: Int!
    requestId: String!
    titles: [String!]!
  }
  input SetTodoSubtaskDoneInput {
    dateKey: String!
    todoId: String!
    expectedRevision: Int!
    requestId: String!
    subtaskId: String!
    done: Boolean!
  }
  extend type Mutation {
    suggestTodoBreakdown(input: SuggestTodoBreakdownInput!): [String!]!
    applyTodoBreakdown(input: ApplyTodoBreakdownInput!): DailyLog!
    setTodoSubtaskDone(input: SetTodoSubtaskDoneInput!): DailyLog!
  }
`;

const messages: Record<string, string> = {
  UNAUTHORIZED: "로그인이 필요해요.",
  BREAKDOWN_UNAVAILABLE: "지금은 할 일을 나눌 수 없어요.",
  BREAKDOWN_INVALID: "하위 할 일의 내용과 개수를 확인해 주세요.",
  BREAKDOWN_BUSY: "AI가 정리하고 있어요. 잠시 후 다시 시도해 주세요.",
  BREAKDOWN_LIMIT: "오늘의 AI 사용 횟수를 모두 사용했어요.",
  BREAKDOWN_AI_FAILED: "할 일을 나누지 못했어요. 다시 시도해 주세요.",
  CONFLICT: "할 일이 변경되었어요. 다시 확인해 주세요.",
};

function mutation(action: "suggest" | "apply" | "check") {
  return async (_: unknown, args: { input: unknown }, ctx: GraphQLContext) => {
    const userId = requireUserId(ctx);
    try {
      const sessionToken = getBearerToken(ctx.request);
      if (!sessionToken) throw new Error("UNAUTHORIZED");
      if (action === "suggest" && !env.OPENAI_API_KEY) throw new Error("BREAKDOWN_UNAVAILABLE");
      const service = new BreakdownService(ctx.prisma, env.THOUGHT_DAILY_LIMIT, generateBreakdown);
      return await service[action]({ userId, sessionToken }, args.input);
    } catch (error) {
      const code = error instanceof Error && Object.hasOwn(messages, error.message) ? error.message : "BREAKDOWN_ERROR";
      throw new GraphQLError(messages[code] ?? "처리하지 못했어요. 다시 시도해 주세요.", { extensions: { code } });
    }
  };
}

/** 명시적 제안 요청만 AI에 전달한다. 적용·체크에는 기존 세션과 날짜 쓰기 보호를 사용한다. */
export const breakdownResolvers = {
  Mutation: {
    suggestTodoBreakdown: mutation("suggest"),
    applyTodoBreakdown: mutation("apply"),
    setTodoSubtaskDone: mutation("check"),
  },
};
