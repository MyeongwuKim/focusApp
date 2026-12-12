import { GraphQLError } from "graphql";
import { getBearerToken } from "../../common/auth/session.js";
import { requireUserId } from "../../common/utils/require-user-id.js";
import { env } from "../../config/env.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { isDateKey } from "../thought/thought-extraction.js";
import { summarizeDay } from "./recap-ai.js";
import { RecapService } from "./recap.service.js";

const messages: Record<string, string> = {
  UNAUTHORIZED: "로그인이 필요해요.",
  RECAP_UNAVAILABLE: "지금은 하루 회고를 사용할 수 없어요.",
  RECAP_DATE: "날짜를 다시 확인해 주세요.",
  RECAP_EMPTY: "이날은 아직 회고할 기록이 없어요.",
  RECAP_BUSY: "AI가 기록을 정리하고 있어요. 잠시 후 다시 확인해 주세요.",
  RECAP_LIMIT: "오늘의 AI 사용 횟수를 모두 사용했어요.",
  RECAP_TOO_LONG: "하루 회고에 담을 수 있는 기록 분량을 초과했어요.",
  RECAP_CHANGED: "기록이 변경되었어요. 다시 시도해 주세요.",
  RECAP_AI_FAILED: "회고를 만들지 못했어요. 잠시 후 다시 시도해 주세요.",
};

async function handle(ctx: GraphQLContext, dateKey: string, generate: boolean, includePastIdeas = false) {
  const userId = requireUserId(ctx);
  try {
    if (!env.DAYLO_RENEWAL_ENABLED || (generate && !env.OPENAI_API_KEY)) throw new Error("RECAP_UNAVAILABLE");
    if (!isDateKey(dateKey)) throw new Error("RECAP_DATE");
    const service = new RecapService(ctx.prisma, env.THOUGHT_DAILY_LIMIT, facts => summarizeDay(facts, {
      apiKey: env.OPENAI_API_KEY, model: env.OPENAI_THOUGHT_MODEL ?? env.OPENAI_MODEL,
    }));
    if (!generate) return await service.read(userId, dateKey);
    const sessionToken = getBearerToken(ctx.request);
    if (!sessionToken) throw new Error("UNAUTHORIZED");
    return await service.generate({ userId, sessionToken }, dateKey, includePastIdeas);
  } catch (error) {
    const code = error instanceof Error && Object.hasOwn(messages, error.message) ? error.message : "RECAP_ERROR";
    throw new GraphQLError(messages[code] ?? "회고를 처리하지 못했어요. 다시 시도해 주세요.", { extensions: { code } });
  }
}

/** 저장된 회고는 조회만 하며 명시적으로 생성을 요청할 때만 AI 호출을 허용한다. */
export const recapResolvers = {
  Query: {
    dailyRecap: (_: unknown, args: { dateKey: string }, ctx: GraphQLContext) => handle(ctx, args.dateKey, false),
  },
  Mutation: {
    generateDailyRecap: (_: unknown, args: { dateKey: string; includePastIdeas?: boolean | null }, ctx: GraphQLContext) =>
      handle(ctx, args.dateKey, true, args.includePastIdeas === true),
  },
};
