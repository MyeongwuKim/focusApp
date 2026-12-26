import { suggestFirstStep } from "./later-ai.js";
import type { LaterChoice } from "./later-plan.js";
import { gql } from "graphql-tag";
import { GraphQLError } from "graphql";
import { z } from "zod";
import { env } from "../../config/env.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { getBearerToken } from "../../common/auth/session.js";
import { requireUserId } from "../../common/utils/require-user-id.js";
import { refreshReminderScheduleForUser } from "../notification-batch/notification-reminder-schedule.js";
import { extractThought, isDateKey, isTimezone, MAX_THOUGHT_LENGTH } from "./thought-extraction.js";
import { ThoughtRepository, recordView } from "./thought.repository.js";
import { ThoughtService } from "./thought.service.js";
import { dayloHistory, dayloSearch, type DayloSearchOptions } from "./daylo-discovery.js";

export const thoughtTypeDefs = gql`
  type ThoughtResult {
    historyDateKey: String
    classification: String
    explicitDate: String
    title: String!
    start: Int!
    end: Int!
    dateKey: String!
    pageId: ID
    todoId: ID
    status: String!
  }
  type ThoughtLinkedTodo {
    title: String!
    dateKey: String!
    pageId: ID
    todoId: ID
    status: String!
    currentTitle: String
    done: Boolean
    linkState: String!
  }
  type ThoughtRecord {
    id: ID!
    clientRecordId: ID
    sourceText: String!
    recordedDateKey: String!
    targetDateKey: String!
    targetPageId: ID
    mode: String!
    state: String!
    errorCode: String
    createdAt: String!
    results: [ThoughtResult!]!
    historySuggestions: [ThoughtResult!]!
    affectedDates: [String!]!
  }
  type LaterThought {
    recordId: ID!
    start: Int!
    title: String!
    recordedDateKey: String!
    suggestion: String
  }
  type LaterPage {
    items: [LaterThought!]!
    nextCursor: String
  }
  type LaterResolution {
    status: String!
    dateKey: String
    todoId: ID
  }
  type ThoughtArchivePage {
    items: [ThoughtRecord!]!
    nextCursor: String
  }
  enum DayloSearchFilter {
    THOUGHT
    TODO
    OPEN
    DONE
    LATER
  }
  type DayloSearchItem {
    kind: String!
    id: ID!
    dateKey: String!
    text: String!
    done: Boolean
  }
  type DayloSearchPage {
    items: [DayloSearchItem!]!
    nextCursor: String
  }
  type DayloHistoryEntry {
    todoId: ID!
    title: String!
    dateKey: String!
    focusMinutes: Int
    completedHour: Int
    completedDateKey: String
    carryCount: Int!
    done: Boolean!
  }
  type PageCompletionDay {
    dateKey: String!
    completedPageCount: Int!
  }
  input CreateThoughtInput {
    clientRecordId: ID!
    sourceText: String!
    recordedDateKey: String!
    timezone: String!
    targetDateKey: String!
    targetPageId: ID
    mode: String!
  }
  extend type Query {
    dayloRenewalEnabled: Boolean!
    thoughtConversionStatus(id: ID!): ThoughtRecord!
    laterThoughts(cursor: String): LaterPage!
    thoughtArchive(limit: Int, cursor: String, dateKey: String, pendingOnly: Boolean): ThoughtArchivePage!
    dayloSearch(text: String!, cursor: String, filter: DayloSearchFilter, from: String, through: String): DayloSearchPage!
    dayloHistory(through: String!, timezone: String!): [DayloHistoryEntry!]!
    todoSource(todoId: ID!): ThoughtRecord
    todoResumeNote(todoId: ID!): String
    thoughtRecord(id: ID!): ThoughtRecord!
    linkedThoughtTodos(id: ID!): [ThoughtLinkedTodo!]!
    pageCompletionActivity(fromDateKey: String!, toDateKey: String!): [PageCompletionDay!]!
    pageCompletionTotal(fromDateKey: String!, toDateKey: String!): Int!
  }
  extend type Mutation {
    saveTodoResumeNote(todoId: ID!, text: String!, expectedText: String!, dateKey: String!): String!
    suggestLater(recordId: ID!, start: Int!): String!
    resolveLater(recordId: ID!, start: Int!, dateKey: String, useSuggestion: Boolean, remove: Boolean): LaterResolution!
    createThought(input: CreateThoughtInput!): ThoughtRecord!
    convertThought(id: ID!, reviewCorrections: Boolean, classify: Boolean, reviewEmpty: Boolean, manualPlanning: Boolean, includeHistory: Boolean): ThoughtRecord!
    confirmThought(id: ID!, choices: [String!]): ThoughtRecord!
    cancelThoughtConversion(id: ID!): ThoughtRecord!
    undoThoughtConversion(id: ID!): ThoughtRecord!
  }
`;

const createSchema = z.strictObject({
  clientRecordId: z.uuid(),
  sourceText: z.string().min(1).max(MAX_THOUGHT_LENGTH).refine(value => Boolean(value.trim())),
  recordedDateKey: z.string().refine(isDateKey),
  timezone: z.string().min(1).max(100).refine(isTimezone),
  targetDateKey: z.string().refine(isDateKey),
  targetPageId: z.string().min(1).max(160).nullish().transform(value => value ?? null),
  mode: z.enum(["current", "new"]),
});

const publicErrors: Record<string, string> = {
  UNAUTHORIZED: "로그인이 필요해요.", THOUGHT_NOT_FOUND: "기록을 찾을 수 없어요.",
  INVALID_THOUGHT: "입력과 날짜를 다시 확인해 주세요.", THOUGHT_REQUEST_CONFLICT: "같은 요청의 입력이 변경되었어요.",
  AI_NOT_CONFIGURED: "AI 제안을 사용할 수 없어요.",
  LATER_AI_FAILED: "첫걸음을 제안하지 못했어요. 다시 시도해 주세요.",
  THOUGHT_BUSY: "정리 중인 다른 기록이 있어요. 잠시 후 다시 시도해 주세요.",
  THOUGHT_DAILY_LIMIT: "오늘의 정리 가능 횟수를 모두 사용했어요.", THOUGHT_ATTEMPT_LIMIT: "같은 기록의 재시도 횟수를 초과했어요.",
  THOUGHT_RECORD_LIMIT: "잠시 후에 새로운 생각을 저장해 주세요. 작성한 내용은 유지할게요.",
  THOUGHT_NOT_COMMITTED: "되돌릴 변환 결과가 없어요.", THOUGHT_UNDO_CONFLICT: "이미 수정하거나 실행한 할 일이 있어요. 직접 편집해 주세요.",
  INVALID_ARCHIVE_CURSOR: "기록 조회 위치를 확인해 주세요.", INVALID_DATE_RANGE: "조회할 날짜 범위를 확인해 주세요.",
  DAILY_LOG_CONFLICT: "할 일이 동시에 변경되었어요. 다시 시도해 주세요.",
  INVALID_SEARCH: "검색어를 1~80자로 입력해 주세요.",
  INVALID_RESUME_NOTE: "이어서 할 일은 160자까지 남길 수 있어요.",
  RESUME_NOTE_CONFLICT: "할 일의 날짜나 메모가 바뀌었어요. 다시 열어 확인해 주세요.",
  TODO_NOT_FOUND: "할 일을 찾을 수 없어요.",
};

function repo(context: GraphQLContext) {
  return new ThoughtRepository(context.prisma, env.THOUGHT_DAILY_LIMIT, env.THOUGHT_RECORD_DAILY_LIMIT);
}

function owner(context: GraphQLContext) {
  const userId = requireUserId(context);
  const sessionToken = getBearerToken(context.request);
  if (!sessionToken) throw new Error("UNAUTHORIZED");
  return { userId, sessionToken };
}

/** 민감한 기록의 입력·DB·AI 예외 원문이 GraphQL 오류나 로그에 전달되지 않게 한다. */
async function safe<T>(action: () => Promise<T>, context: GraphQLContext): Promise<T> {
  try {
    return await action();
  } catch (error) {
    const knownCode = error instanceof GraphQLError ? error.extensions.code : error instanceof Error ? error.message : null;
    const code = typeof knownCode === "string" && Object.hasOwn(publicErrors, knownCode) ? knownCode : "THOUGHT_INTERNAL_ERROR";
    if (code === "THOUGHT_INTERNAL_ERROR") context.request.log.warn({ requestId: context.request.id, errorCode: code }, "thought operation failed");
    throw new GraphQLError(publicErrors[code] ?? "기록을 처리하지 못했어요. 다시 시도해 주세요.", { extensions: { code } });
  }
}

async function refreshAfterCommit(context: GraphQLContext, userId: string) {
  try { await refreshReminderScheduleForUser({ prisma: context.prisma, userId, timezone: env.NOTIFICATION_BATCH_TIMEZONE }); }
  catch { context.request.log.warn({ requestId: context.request.id, errorCode: "THOUGHT_REMINDER_REFRESH_FAILED" }, "thought reminder refresh deferred"); }
}

function pageCompletionRows(args: { fromDateKey: string; toDateKey: string }, ctx: GraphQLContext) {
  const userId = requireUserId(ctx);
  if (!isDateKey(args.fromDateKey) || !isDateKey(args.toDateKey) || args.fromDateKey > args.toDateKey ||
    Date.parse(args.toDateKey) - Date.parse(args.fromDateKey) > 366 * 86_400_000) throw new Error("INVALID_DATE_RANGE");
  return ctx.prisma.pageCompletionEvent.findMany({ where: { userId, occurrenceDateKey: { gte: args.fromDateKey, lte: args.toDateKey } }, select: { pageId: true, occurrenceDateKey: true } });
}

export const thoughtResolvers = {
  Query: {
    // 기존 클라이언트의 기능 지원 여부 조회를 유지한다.
    dayloRenewalEnabled: () => true,
    thoughtConversionStatus: (_: unknown, args: { id: string }, ctx: GraphQLContext) => safe(async () => recordView(await repo(ctx).get(requireUserId(ctx), args.id)), ctx),
    thoughtRecord: (_: unknown, args: { id: string }, ctx: GraphQLContext) => safe(() => repo(ctx).archiveRecord(requireUserId(ctx), args.id), ctx),
    linkedThoughtTodos: (_: unknown, args: { id: string }, ctx: GraphQLContext) => safe(() => repo(ctx).linkedTodos(requireUserId(ctx), args.id), ctx),
    laterThoughts: (_: unknown, args: { cursor?: string | null }, ctx: GraphQLContext) =>
      safe(() => repo(ctx).listLater(requireUserId(ctx), args.cursor), ctx),
    thoughtArchive: (_: unknown, args: { limit?: number; cursor?: string; dateKey?: string; pendingOnly?: boolean }, ctx: GraphQLContext) =>
      safe(() => repo(ctx).archive(requireUserId(ctx), Math.min(50, Math.max(1, args.limit ?? 20)), args.cursor, args.dateKey, args.pendingOnly === true), ctx),
    dayloSearch: (_: unknown, args: DayloSearchOptions & { text: string; cursor?: string | null }, ctx: GraphQLContext) =>
      safe(() => dayloSearch(ctx.prisma, requireUserId(ctx), args.text, args.cursor, args), ctx),
    dayloHistory: (_: unknown, args: { through: string; timezone: string }, ctx: GraphQLContext) =>
      safe(() => dayloHistory(ctx.prisma, requireUserId(ctx), args.through, args.timezone), ctx),
    todoSource: (_: unknown, args: { todoId: string }, ctx: GraphQLContext) =>
      safe(() => repo(ctx).todoSource(requireUserId(ctx), args.todoId), ctx),
    todoResumeNote: (_: unknown, args: { todoId: string }, ctx: GraphQLContext) =>
      safe(() => repo(ctx).resumeNote(requireUserId(ctx), args.todoId), ctx),
    pageCompletionActivity: (_: unknown, args: { fromDateKey: string; toDateKey: string }, ctx: GraphQLContext) => safe(async () => {
      const rows = await pageCompletionRows(args, ctx);
      const grouped = new Map<string, Set<string>>();
      for (const row of rows) {
        const pages = grouped.get(row.occurrenceDateKey) ?? new Set<string>();
        pages.add(row.pageId); grouped.set(row.occurrenceDateKey, pages);
      }
      return [...grouped].map(([dateKey, pages]) => ({ dateKey, completedPageCount: pages.size })).sort((a, b) => a.dateKey.localeCompare(b.dateKey));
    }, ctx),
    pageCompletionTotal: (_: unknown, args: { fromDateKey: string; toDateKey: string }, ctx: GraphQLContext) => safe(async () => new Set((await pageCompletionRows(args, ctx)).map(row => row.pageId)).size, ctx),
  },
  Mutation: {
    saveTodoResumeNote: (_: unknown, args: { todoId: string; text: string; expectedText: string; dateKey: string }, ctx: GraphQLContext) =>
      safe(() => repo(ctx).saveResumeNote(owner(ctx), args.todoId, args.text, args.expectedText, args.dateKey), ctx),
    suggestLater: (_: unknown, args: { recordId: string; start: number }, ctx: GraphQLContext) => safe(async () => {
      const authenticated = owner(ctx);
      if (!env.OPENAI_API_KEY) throw new Error("AI_NOT_CONFIGURED");
      return repo(ctx).suggestLater(authenticated, args.recordId, args.start, title => suggestFirstStep(title, {
        apiKey: env.OPENAI_API_KEY, model: env.OPENAI_THOUGHT_MODEL ?? env.OPENAI_MODEL,
      }));
    }, ctx),
    resolveLater: (_: unknown, args: LaterChoice, ctx: GraphQLContext) => safe(async () => {
      const authenticated = owner(ctx);
      const result = await repo(ctx).resolveLater(authenticated, args);
      if (result.status === "created") await refreshAfterCommit(ctx, authenticated.userId);
      return result;
    }, ctx),
    createThought: (_: unknown, args: { input: unknown }, ctx: GraphQLContext) => safe(async () => {
      const authenticated = owner(ctx);
      const parsed = createSchema.safeParse(args.input);
      if (!parsed.success) throw new Error("INVALID_THOUGHT");
      return recordView(await repo(ctx).create(authenticated, parsed.data));
    }, ctx),
    confirmThought: (_: unknown, args: { id: string; choices?: string[] | null }, ctx: GraphQLContext) => safe(async () => {
      const authenticated = owner(ctx);
      const record = await repo(ctx).confirm(authenticated, args.id, args.choices);
      if (record.state === "committed") await refreshAfterCommit(ctx, authenticated.userId);
      return recordView(record);
    }, ctx),
    convertThought: (_: unknown, args: { id: string; reviewCorrections?: boolean; classify?: boolean; reviewEmpty?: boolean; manualPlanning?: boolean; includeHistory?: boolean }, ctx: GraphQLContext) => safe(async () => {
      const authenticated = owner(ctx);
      const manualPlanning = args.manualPlanning === true;
      const classify = manualPlanning || args.classify === true;
      const service = new ThoughtService(repo(ctx), input => extractThought(input, {
        manualPlanning, classify, apiKey: env.OPENAI_API_KEY, model: env.OPENAI_THOUGHT_MODEL ?? env.OPENAI_MODEL,
      }));
      const record = await service.convert(authenticated, args.id, args.reviewCorrections, classify, manualPlanning || args.reviewEmpty === true, manualPlanning && args.includeHistory === true);
      if (record.state === "committed") await refreshAfterCommit(ctx, authenticated.userId);
      return recordView(record);
    }, ctx),
    cancelThoughtConversion: (_: unknown, args: { id: string }, ctx: GraphQLContext) => safe(async () => recordView(await repo(ctx).cancel(owner(ctx), args.id)), ctx),
    undoThoughtConversion: (_: unknown, args: { id: string }, ctx: GraphQLContext) => safe(async () => {
      const authenticated = owner(ctx);
      const record = await repo(ctx).undo(authenticated, args.id);
      if (record.state === "undone") await refreshAfterCommit(ctx, authenticated.userId);
      return recordView(record);
    }, ctx),
  },
};
