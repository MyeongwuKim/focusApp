import { beforeTimerStart } from "../execution/execution.state.js";
import { gql } from "graphql-tag";
import { GraphQLError } from "graphql";
import type { DailyLog } from "@prisma/client";
import { normalizeDatePages } from "./daily-log.pages.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { DailyLogRepository, isDailyLogConflict } from "./daily-log.repository.js";
import { DailyLogService, type MovePageTodosInput } from "./daily-log.service.js";
import { getBearerToken } from "../../common/auth/session.js";
import { assertAuthenticatedWrite } from "../../common/auth/write-fence.js";
import { requireUserId } from "../../common/utils/require-user-id.js";
import { refreshReminderScheduleForUser } from "../notification-batch/notification-reminder-schedule.js";
import { env } from "../../config/env.js";

export const dailyLogTypeDefs = gql`
  type TodoSubtask {
    id: String!
    title: String!
    done: Boolean!
    completedAt: String
  }

  type TodoItem {
    suggestBreakdown: Boolean!
    subtasks: [TodoSubtask!]!
    id: ID!
    pageId: ID
    taskId: ID
    titleSnapshot: String
    content: String!
    done: Boolean!
    order: Int!
    createdAt: String!
    startedAt: String
    scheduledStartAt: String
    targetFocusMinutes: Int
    pausedAt: String
    completedAt: String
    deviationSeconds: Int!
    resumeCount: Int!
    actualFocusSeconds: Int
    muteReminderDateKey: String
  }

  type DailyPage {
    id: ID!
    order: Int!
    createdAt: String!
    todoCount: Int!
    doneCount: Int!
  }

  type DailyLog {
    id: ID!
    userId: ID!
    dateKey: String!
    monthKey: String!
    memo: String
    todos: [TodoItem!]!
    pages: [DailyPage!]!
    revision: Int!
    stoppedFocusSeconds: Int!
    restAccumulatedSeconds: Int!
    restStartedAt: String
    todoCount: Int!
    doneCount: Int!
    previewTodos: [String!]!
    createdAt: String!
    updatedAt: String!
  }

  type DailyLogMemoConnection {
    items: [DailyLog!]!
    nextCursorDateKey: String
    hasNextPage: Boolean!
  }

  input UpsertDailyLogInput {
    dateKey: String!
    memo: String
  }

  input AddTodoInput {
    dateKey: String!
    content: String!
    taskId: ID
    order: Int
  }

  input AddTodoItemInput {
    content: String!
    taskId: ID
    scheduledStartAt: String
  }

  input AddTodosInput {
    dateKey: String!
    items: [AddTodoItemInput!]!
  }

  input TodoActionInput {
    dateKey: String!
    todoId: ID!
  }

  input CompleteWidgetTodoInput {
    timeZone: String
    dateKey: String!
    pageId: String!
    todoId: String!
    expectedRevision: Int!
  }

  input ReorderTodosInput {
    dateKey: String!
    todoIds: [ID!]!
  }

  input RestSessionInput {
    dateKey: String!
  }

  input UpdateTodoActualFocusInput {
    dateKey: String!
    todoId: ID!
    actualFocusSeconds: Int!
  }

  input UpdateTodoScheduleInput {
    dateKey: String!
    todoId: ID!
    scheduledStartAt: String
  }

  input UpdateTodoTargetFocusInput {
    dateKey: String!
    todoId: ID!
    targetFocusMinutes: Int
  }

  input CreateTodoPageInput { dateKey: String! }
  input DeleteTodoPageInput { dateKey: String!, pageId: ID! }
  input ReorderTodoPagesInput { dateKey: String!, pageIds: [ID!]! }
  input ReorderPageTodosInput { dateKey: String!, pageId: ID!, todoIds: [ID!]! }
  input MovePageTodosInput {
    dateKey: String!
    sourcePageId: ID!
    targetPageId: ID
    todoIds: [ID!]!
    beforeTodoId: ID
    expectedRevision: Int!
    targetOrderIds: [ID!]
    removeEmptySource: Boolean
  }
  input AddTodoToPageInput { dateKey: String!, pageId: ID, content: String! }
  input UpdateTodoContentInput { dateKey: String!, todoId: ID!, content: String! }

  extend type Query {
    dailyLog(dateKey: String!): DailyLog
    dailyLogsByMonth(monthKey: String!): [DailyLog!]!
    dailyLogsWithMemo(
      limit: Int
      cursorDateKey: String
      monthKey: String
      search: String
      sortOrder: String
    ): DailyLogMemoConnection!
  }

  extend type Mutation {
    upsertDailyLog(input: UpsertDailyLogInput!): DailyLog!
    addTodo(input: AddTodoInput!): DailyLog!
    addTodos(input: AddTodosInput!): DailyLog!
    startTodo(input: TodoActionInput!): DailyLog!
    pauseTodo(input: TodoActionInput!): DailyLog!
    resumeTodo(input: TodoActionInput!): DailyLog!
    completeTodo(input: TodoActionInput!): DailyLog!
    completeWidgetTodo(input: CompleteWidgetTodoInput!): DailyLog!
    resetTodo(input: TodoActionInput!): DailyLog!
    deleteTodo(input: TodoActionInput!): DailyLog!
    reorderTodos(input: ReorderTodosInput!): DailyLog!
    updateTodoActualFocus(input: UpdateTodoActualFocusInput!): DailyLog!
    updateTodoSchedule(input: UpdateTodoScheduleInput!): DailyLog!
    updateTodoTargetFocus(input: UpdateTodoTargetFocusInput!): DailyLog!
    muteTodoReminderToday(input: TodoActionInput!): DailyLog!
    unmuteTodoReminder(input: TodoActionInput!): DailyLog!
    startRestSession(input: RestSessionInput!): DailyLog!
    stopRestSession(input: RestSessionInput!): DailyLog!
    createTodoPage(input: CreateTodoPageInput!): DailyLog!
    deleteTodoPage(input: DeleteTodoPageInput!): DailyLog!
    reorderTodoPages(input: ReorderTodoPagesInput!): DailyLog!
    reorderPageTodos(input: ReorderPageTodosInput!): DailyLog!
    movePageTodos(input: MovePageTodosInput!): DailyLog!
    addTodoToPage(input: AddTodoToPageInput!): DailyLog!
    updateTodoContent(input: UpdateTodoContentInput!): DailyLog!
  }
`;

function buildService(context: GraphQLContext) {
  const repository = new DailyLogRepository(context.prisma);
  return new DailyLogService(repository, env.NOTIFICATION_BATCH_TIMEZONE);
}

function toISOStringOrNull(value: Date | null) {
  return value ? value.toISOString() : null;
}

const dailyLogErrorMapping = {
  FLOW_BUSY: { message: "진행 중인 집중이나 휴식을 먼저 종료해 주세요.", code: "FLOW_BUSY" },
  DAILY_LOG_NOT_FOUND: { message: "데일리 로그를 찾을 수 없어요." },
  TODO_NOT_FOUND: { message: "할일을 찾을 수 없어요." },
  ANOTHER_TODO_ALREADY_IN_PROGRESS: { message: "진행 중인 할일이 있어요." },
  FUTURE_TODO_CANNOT_START: { message: "미래 날짜의 할일은 시작하거나 재개할 수 없어요." },
  TODO_NOT_IN_PROGRESS: { message: "진행 중인 할일이 아니에요." },
  TODO_NOT_DONE: { message: "완료된 할일만 수정할 수 있어요." },
  INVALID_TODO_ORDER_IDS: { message: "정렬할 할일 목록이 올바르지 않아요." },
  INVALID_PAGE_MOVE: { message: "이동할 할 일과 대상 페이지를 확인해 주세요." },
  INVALID_ACTUAL_FOCUS_SECONDS: { message: "집중 시간이 올바르지 않아요." },
  INVALID_SCHEDULED_START_AT: { message: "시작 예정 시간이 올바르지 않아요." },
  INVALID_TARGET_FOCUS_MINUTES: { message: "목표 집중 시간은 1분 이상으로 설정해 주세요." },
  SCHEDULE_MUST_BE_FUTURE_FOR_TODAY: { message: "오늘 일정은 현재 시각 이후로만 설정할 수 있어요." },
  DAILY_LOG_CONFLICT: { message: "다른 곳에서 변경된 내용이 있어요. 다시 시도해 주세요.", code: "CONFLICT" },
  INVALID_WIDGET_TIME_ZONE: { message: "기기의 시간대를 확인해 주세요." },
  STALE_WIDGET: { message: "오늘의 할 일을 다시 확인해 주세요.", code: "CONFLICT" },
  PAGE_NOT_FOUND: { message: "페이지를 찾을 수 없어요." },
  PAGE_HAS_ACTIVE_TODO: { message: "집중 중인 할 일을 먼저 종료해 주세요." },
  INVALID_PAGE_ORDER_IDS: { message: "정렬할 페이지 목록이 올바르지 않아요." },
  INVALID_TODO_CONTENT: { message: "할 일을 160자 이내로 입력해 주세요." },
  INVALID_DATE_KEY: { message: "날짜 형식이 올바르지 않아요." },
  UNAUTHORIZED: { message: "로그인이 필요해요.", code: "UNAUTHORIZED" },
  TASK_NOT_FOUND: { message: "태스크를 찾을 수 없어요." },
};

export const dailyLogResolvers = {
  Query: {
    dailyLog: async (_parent: unknown, args: { dateKey: string }, context: GraphQLContext) => {
      const service = buildService(context);
      return service.getDailyLog(getUserId(context), args.dateKey);
    },
    dailyLogsByMonth: async (_parent: unknown, args: { monthKey: string }, context: GraphQLContext) => {
      const service = buildService(context);
      return service.getDailyLogsByMonth(getUserId(context), args.monthKey);
    },
    dailyLogsWithMemo: async (
      _parent: unknown,
      args: {
        limit?: number | null;
        cursorDateKey?: string | null;
        monthKey?: string | null;
        search?: string | null;
        sortOrder?: string | null;
      },
      context: GraphQLContext
    ) => {
      const service = buildService(context);
      return service.getDailyLogsWithMemo({
        userId: getUserId(context),
        limit: args.limit,
        cursorDateKey: args.cursorDateKey,
        monthKey: args.monthKey,
        search: args.search,
        sortOrder: args.sortOrder,
      });
    },
  },
  Mutation: {
    createTodoPage: async (_parent: unknown, args: { input: { dateKey: string } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.createTodoPage({ ...args.input, userId })),
    deleteTodoPage: async (_parent: unknown, args: { input: { dateKey: string; pageId: string } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.deleteTodoPage({ ...args.input, userId })),
    reorderTodoPages: async (_parent: unknown, args: { input: { dateKey: string; pageIds: string[] } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.reorderTodoPages({ ...args.input, userId })),
    reorderPageTodos: async (_parent: unknown, args: { input: { dateKey: string; pageId: string; todoIds: string[] } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.reorderPageTodos({ ...args.input, userId })),
    movePageTodos: async (_parent: unknown, args: { input: MovePageTodosInput }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.movePageTodos({ ...args.input, userId })),
    addTodoToPage: async (_parent: unknown, args: { input: { dateKey: string; pageId?: string | null; content: string } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.addTodoToPage({ ...args.input, userId })),
    updateTodoContent: async (_parent: unknown, args: { input: { dateKey: string; todoId: string; content: string } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.updateTodoContent({ ...args.input, userId })),

    upsertDailyLog: async (_parent: unknown, args: { input: { dateKey: string; memo?: string | null } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.upsertDailyLog({ ...args.input, userId })),
    addTodo: async (_parent: unknown, args: { input: { dateKey: string; content: string; taskId?: string | null; order?: number | null } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.addTodo({ ...args.input, userId })),
    addTodos: async (_parent: unknown, args: { input: { dateKey: string; items: Array<{ content: string; taskId?: string | null; scheduledStartAt?: string | null }> } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.addTodos({ ...args.input, userId })),
    startTodo: async (_parent: unknown, args: { input: { dateKey: string; todoId: string } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.startTodo({ ...args.input, userId }), true, args.input),
    pauseTodo: async (_parent: unknown, args: { input: { dateKey: string; todoId: string } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.pauseTodo({ ...args.input, userId })),
    resumeTodo: async (_parent: unknown, args: { input: { dateKey: string; todoId: string } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.resumeTodo({ ...args.input, userId }), true, args.input),
    completeTodo: async (_parent: unknown, args: { input: { dateKey: string; todoId: string } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.completeTodo({ ...args.input, userId })),
    completeWidgetTodo: async (
      _parent: unknown,
      args: { input: { dateKey: string; pageId: string; todoId: string; expectedRevision: number; timeZone?: string | null } },
      context: GraphQLContext
    ) => {
      const { dateKey, todoId, pageId, expectedRevision, timeZone } = args.input;
      return runDateMutation(context, (service, userId) =>
        service.completeTodo({ dateKey, todoId, userId }, { pageId, expectedRevision, timeZone }));
    },
    resetTodo: async (_parent: unknown, args: { input: { dateKey: string; todoId: string } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.resetTodo({ ...args.input, userId })),
    deleteTodo: async (_parent: unknown, args: { input: { dateKey: string; todoId: string } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.deleteTodo({ ...args.input, userId })),
    reorderTodos: async (_parent: unknown, args: { input: { dateKey: string; todoIds: string[] } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.reorderTodos({ ...args.input, userId })),
    updateTodoActualFocus: async (_parent: unknown, args: { input: { dateKey: string; todoId: string; actualFocusSeconds: number } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.updateTodoActualFocusSeconds({ ...args.input, userId })),
    updateTodoSchedule: async (_parent: unknown, args: { input: { dateKey: string; todoId: string; scheduledStartAt: string | null } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.updateTodoSchedule({ ...args.input, userId })),
    updateTodoTargetFocus: async (_parent: unknown, args: { input: { dateKey: string; todoId: string; targetFocusMinutes: number | null } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.updateTodoTargetFocus({ ...args.input, targetFocusMinutes: args.input.targetFocusMinutes ?? null, userId }), false),
    muteTodoReminderToday: async (_parent: unknown, args: { input: { dateKey: string; todoId: string } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.muteTodoReminderToday({ ...args.input, userId })),
    unmuteTodoReminder: async (_parent: unknown, args: { input: { dateKey: string; todoId: string } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.unmuteTodoReminder({ ...args.input, userId })),
    startRestSession: async (_parent: unknown, args: { input: { dateKey: string } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.startRestSession({ ...args.input, userId }), false, args.input),
    stopRestSession: async (_parent: unknown, args: { input: { dateKey: string } }, context: GraphQLContext) =>
      runDateMutation(context, (service, userId) => service.stopRestSession({ ...args.input, userId }), false),
  },
  DailyPage: {
    createdAt: (parent: { createdAt: Date }) => parent.createdAt.toISOString(),
  },
  DailyLog: {
    stoppedFocusSeconds: (parent: DailyLog) => parent.stoppedFocusSeconds ?? 0,
    revision: (parent: DailyLog) => parent.revision ?? 0,
    todos: (parent: DailyLog) => normalizeDatePages(parent).todos,
    pages: (parent: DailyLog) => {
      const state = normalizeDatePages(parent);
      return state.pages.map((page) => ({
        ...page,
        todoCount: state.todos.filter((todo) => todo.pageId === page.id).length,
        doneCount: state.todos.filter((todo) => todo.pageId === page.id && todo.done).length,
      }));
    },
    createdAt: (parent: { createdAt: Date }) => parent.createdAt.toISOString(),
    updatedAt: (parent: { updatedAt: Date }) => parent.updatedAt.toISOString(),
    restStartedAt: (parent: { restStartedAt: Date | null }) => toISOStringOrNull(parent.restStartedAt),
  },
  TodoSubtask: {
    completedAt: (parent: { completedAt: Date | null }) => toISOStringOrNull(parent.completedAt),
  },
  TodoItem: {
    suggestBreakdown: (parent: { suggestBreakdown?: boolean | null }) => parent.suggestBreakdown ?? false,
    subtasks: (parent: { subtasks?: unknown[] }) => parent.subtasks ?? [],
    createdAt: (parent: { createdAt: Date }) => parent.createdAt.toISOString(),
    startedAt: (parent: { startedAt: Date | null }) => toISOStringOrNull(parent.startedAt),
    scheduledStartAt: (parent: { scheduledStartAt: Date | null }) =>
      toISOStringOrNull(parent.scheduledStartAt),
    pausedAt: (parent: { pausedAt: Date | null }) => toISOStringOrNull(parent.pausedAt),
    completedAt: (parent: { completedAt: Date | null }) => toISOStringOrNull(parent.completedAt),
    muteReminderDateKey: (parent: { muteReminderDateKey?: string | null }) =>
      typeof parent.muteReminderDateKey === "string" ? parent.muteReminderDateKey : null,
  },
};

function getUserId(context: GraphQLContext) {
  return requireUserId(context);
}

/** 저장 이후 알림 일정 재계산의 실패가 이미 성공한 날짜 변경을 취소한 것처럼 보이지 않게 한다. */
export async function refreshReminderAfterCommit(context: GraphQLContext, userId: string) {
  try {
    await refreshReminderScheduleForUser({ prisma: context.prisma, userId, timezone: env.NOTIFICATION_BATCH_TIMEZONE });
  } catch {
    context.request.log.warn("Reminder schedule refresh failed after daily-log commit");
  }
}

/** 레거시 Swift·Web 호출도 현재 세션과 날짜 쓰기를 동일 transaction에서 보호한다. */
async function runDateMutation(
  context: GraphQLContext, mutate: (service: DailyLogService, userId: string) => Promise<DailyLog>,
  refreshReminders = true,
  timerStart?: { dateKey: string; todoId?: string },
) {
  try {
    const userId = getUserId(context);
    const sessionToken = getBearerToken(context.request);
    if (!sessionToken) throw new Error("UNAUTHORIZED");
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const result = await context.prisma.$transaction(async (tx) => {
          await assertAuthenticatedWrite(tx, { userId, sessionToken });
          if (timerStart) await beforeTimerStart(tx, userId, timerStart);
          return mutate(new DailyLogService(new DailyLogRepository(tx), env.NOTIFICATION_BATCH_TIMEZONE, false), userId);
        });
        if (refreshReminders) await refreshReminderAfterCommit(context, userId);
        return result;
      } catch (error) {
        if (!isDailyLogConflict(error)) throw error;
        if (attempt === 2) throw new Error("DAILY_LOG_CONFLICT");
      }
    }
    throw new Error("DAILY_LOG_CONFLICT");
  } catch (error) {
    throwDailyLogError(error, context);
  }
}

/** 저장 오류가 사용자 기록의 제목·내용·원본 DB 쿼리를 노출하지 않도록 고정된 코드만 반환한다. */
function throwDailyLogError(error: unknown, context: GraphQLContext): never {
  const code = error instanceof GraphQLError ? error.extensions.code : error instanceof Error ? error.message : null;
  const mapping = dailyLogErrorMapping as Record<string, { message: string; code?: string }>;
  if (typeof code === "string" && Object.hasOwn(mapping, code)) {
    throw new GraphQLError(mapping[code].message, { extensions: { code: mapping[code].code ?? "BAD_USER_INPUT" } });
  }
  context.request.log.warn({ requestId: context.request.id, errorCode: "DAILY_LOG_ERROR" }, "daily log operation failed");
  throw new GraphQLError("할 일을 처리하지 못했어요. 다시 시도해 주세요.", { extensions: { code: "DAILY_LOG_ERROR" } });
}
