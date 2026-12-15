import { randomUUID } from "node:crypto";
import { DailyLogRepository, type TodoItemRecord } from "./daily-log.repository.js";
import { assertSameIds, isPageComplete, normalizeDatePages, orderTodosByPages } from "./daily-log.pages.js";

interface BaseInput {
  userId: string;
  dateKey: string;
}

interface AddTodoInput extends BaseInput {
  content: string;
  taskId?: string | null;
  order?: number | null;
}

interface AddTodoBatchItemInput {
  content: string;
  taskId?: string | null;
  scheduledStartAt?: string | null;
}

interface AddTodosInput extends BaseInput {
  items: AddTodoBatchItemInput[];
}

interface CompleteTodoInput extends BaseInput {
  todoId: string;
}

interface ReorderTodosInput extends BaseInput {
  todoIds: string[];
}

export interface MovePageTodosInput {
  dateKey: string;
  sourcePageId: string;
  targetPageId?: string | null;
  todoIds: string[];
  beforeTodoId?: string | null;
  expectedRevision: number;
  targetOrderIds?: string[] | null;
  removeEmptySource?: boolean | null;
}

interface RestSessionInput extends BaseInput {}

interface UpdateTodoActualFocusInput extends BaseInput {
  todoId: string;
  actualFocusSeconds: number;
}

interface UpdateTodoScheduleInput extends BaseInput {
  todoId: string;
  scheduledStartAt: string | null;
}

interface UpdateTodoTargetFocusInput extends BaseInput {
  todoId: string;
  targetFocusMinutes: number | null;
}

export class DailyLogService {
  constructor(
    private readonly repository: DailyLogRepository,
    private readonly timezone = "Asia/Seoul",
    private readonly retryConflicts = true
  ) {}

  getDailyLog(userId: string, dateKey: string) {
    return this.repository.findByDate(userId, dateKey);
  }

  getDailyLogsByMonth(userId: string, monthKey: string) {
    return this.repository.findByMonth(userId, monthKey);
  }

  async getDailyLogsWithMemo(input: {
    userId: string;
    limit?: number | null;
    cursorDateKey?: string | null;
    monthKey?: string | null;
    search?: string | null;
    sortOrder?: string | null;
  }) {
    const limit = input.limit ?? 30;
    const safeLimit = Math.min(Math.max(Math.floor(limit), 1), 200);
    const search = input.search?.trim() || null;
    const monthKey = input.monthKey?.trim() || null;
    const cursorDateKey = input.cursorDateKey?.trim() || null;
    const sortOrder = input.sortOrder === "asc" ? "asc" : "desc";
    const rows = await this.repository.findWithMemo({
      userId: input.userId,
      limit: safeLimit + 1,
      cursorDateKey,
      monthKey,
      search,
      sortOrder
    });
    const items = rows.slice(0, safeLimit);
    return {
      items,
      nextCursorDateKey: rows.length > safeLimit ? items.at(-1)?.dateKey ?? null : null,
      hasNextPage: rows.length > safeLimit
    };
  }

  upsertDailyLog(input: BaseInput & { memo?: string | null }) {
    return this.retryWrite(() => this.repository.upsertDailyLog({
      userId: input.userId,
      dateKey: input.dateKey,
      monthKey: getMonthKey(input.dateKey),
      memo: input.memo
    }));
  }

  async addTodo(input: AddTodoInput) {
    return this.retryWrite(async () => {
      const log = await this.repository.upsertDailyLog({
        userId: input.userId,
        dateKey: input.dateKey,
        monthKey: getMonthKey(input.dateKey)
      });

      let linkedTaskTitle: string | null = null;
      if (input.taskId) {
        const linkedTask = await this.repository.findTaskById(input.userId, input.taskId);
        if (!linkedTask) {
          throw new Error("TASK_NOT_FOUND");
        }
        linkedTaskTitle = linkedTask.title;
      }

      const state = normalizeDatePages(log);
      const createdAt = new Date();
      const pages = state.pages.length ? state.pages : [{ id: randomUUID(), order: 0, createdAt }];
      const todo: TodoItemRecord = {
        pageId: pages[0].id,
        id: randomUUID(),
        taskId: input.taskId ?? null,
        titleSnapshot: linkedTaskTitle,
        content: input.content,
        done: false,
        order: input.order ?? nextTodoOrder(state.todos),
        createdAt,
        startedAt: null,
        scheduledStartAt: null,
        targetFocusMinutes: null,
        pausedAt: null,
        completedAt: null,
        deviationSeconds: 0,
        resumeCount: 0,
        actualFocusSeconds: null,
        muteReminderDateKey: null,
      };

      const nextTodos = pages.length > 1
        ? orderTodosByPages(pages, [...state.todos, todo])
        : [...state.todos, todo];
      const nextLog = await this.repository.replaceTodos(input.userId, input.dateKey, nextTodos, log, pages);

      if (input.taskId) {
        await this.repository.updateTaskLastUsedAt(input.userId, input.taskId, createdAt);
      }

      return nextLog;
    });
  }

  async addTodos(input: AddTodosInput) {
    return this.retryWrite(async () => {
      const log = await this.repository.upsertDailyLog({
        userId: input.userId,
        dateKey: input.dateKey,
        monthKey: getMonthKey(input.dateKey)
      });

      const uniqueTaskIds = Array.from(
        new Set(
          input.items
            .map((item) => item.taskId ?? null)
            .filter((taskId): taskId is string => typeof taskId === "string" && taskId.length > 0)
        )
      );

      const taskById = new Map<string, { id: string; title: string }>();
      if (uniqueTaskIds.length > 0) {
        const tasks = await this.repository.findTasksByIds(input.userId, uniqueTaskIds);
        for (const task of tasks) {
          taskById.set(task.id, { id: task.id, title: task.title });
        }
      }

      const existingTaskIdSet = new Set(
        log.todos
          .map((todo) => todo.taskId ?? null)
          .filter((taskId): taskId is string => typeof taskId === "string" && taskId.length > 0)
      );
      const existingContentSet = new Set(
        log.todos.map((todo) => todo.content.trim().toLowerCase()).filter((content) => content.length > 0)
      );

      const state = normalizeDatePages(log);
      const createdAt = new Date();
      const pages = state.pages.length ? state.pages : [{ id: randomUUID(), order: 0, createdAt }];
      const appendedTodos: TodoItemRecord[] = [];
      for (const item of input.items) {
        const content = item.content.trim();
        if (!content) {
          continue;
        }

        const normalizedContent = content.toLowerCase();
        const rawTaskId = item.taskId ?? null;
        const taskId = rawTaskId && taskById.has(rawTaskId) ? rawTaskId : null;

        if (taskId && existingTaskIdSet.has(taskId)) {
          continue;
        }
        if (!taskId && existingContentSet.has(normalizedContent)) {
          continue;
        }

        appendedTodos.push({
          pageId: pages[0].id,
          id: randomUUID(),
          taskId,
          titleSnapshot: taskId ? taskById.get(taskId)?.title ?? null : null,
          content,
          done: false,
          order: nextTodoOrder(state.todos) + appendedTodos.length,
          createdAt,
          startedAt: null,
          scheduledStartAt: parseScheduledStartAt(item.scheduledStartAt),
          targetFocusMinutes: null,
          pausedAt: null,
          completedAt: null,
          deviationSeconds: 0,
          resumeCount: 0,
          actualFocusSeconds: null,
          muteReminderDateKey: null,
        });

        if (taskId) {
          existingTaskIdSet.add(taskId);
        } else {
          existingContentSet.add(normalizedContent);
        }
      }

      if (appendedTodos.length === 0) {
        return log;
      }

      const allTodos = [...state.todos, ...appendedTodos];
      const nextLog = await this.repository.replaceTodos(
        input.userId, input.dateKey, pages.length > 1 ? orderTodosByPages(pages, allTodos) : allTodos, log, pages,
      );

      await Promise.all(
        Array.from(
          new Set(appendedTodos.map((todo) => todo.taskId ?? null).filter((taskId): taskId is string => Boolean(taskId)))
        ).map((taskId) => this.repository.updateTaskLastUsedAt(input.userId, taskId, createdAt))
      );

      return nextLog;
    });
  }

  async startTodo(input: CompleteTodoInput) {
    return this.retryWrite(async () => {
      if (isFutureDateKey(input.dateKey, new Date(), this.timezone)) {
        throw new Error("FUTURE_TODO_CANNOT_START");
      }

      const log = await this.repository.findByDate(input.userId, input.dateKey);
      if (!log) {
        throw new Error("DAILY_LOG_NOT_FOUND");
      }

      const targetIndex = log.todos.findIndex((todo) => todo.id === input.todoId);
      if (targetIndex < 0) {
        throw new Error("TODO_NOT_FOUND");
      }
      if (hasAnotherInProgressTodo(log.todos, input.todoId)) {
        throw new Error("ANOTHER_TODO_ALREADY_IN_PROGRESS");
      }

      const nextTodos = [...log.todos];
      const targetTodo = nextTodos[targetIndex];
      if (targetTodo.done || targetTodo.pausedAt) throw new Error("TODO_NOT_IN_PROGRESS");
      if (targetTodo.startedAt) return log;
      nextTodos[targetIndex] = {
        ...targetTodo,
        done: false,
        startedAt: new Date(),
        scheduledStartAt: null,
        pausedAt: null,
        completedAt: null,
        actualFocusSeconds: null
      };

      return this.repository.replaceTodos(input.userId, input.dateKey, nextTodos, log);
    });
  }

  async pauseTodo(input: CompleteTodoInput) {
    return this.retryWrite(async () => {
      const log = await this.repository.findByDate(input.userId, input.dateKey);
      if (!log) {
        throw new Error("DAILY_LOG_NOT_FOUND");
      }

      const targetIndex = log.todos.findIndex((todo) => todo.id === input.todoId);
      if (targetIndex < 0) {
        throw new Error("TODO_NOT_FOUND");
      }

      const targetTodo = log.todos[targetIndex];
      if (targetTodo.done) {
        throw new Error("TODO_NOT_IN_PROGRESS");
      }
      if (!targetTodo.startedAt) {
        throw new Error("TODO_NOT_IN_PROGRESS");
      }
      if (targetTodo.pausedAt) {
        return log;
      }

      const nextTodos = [...log.todos];
      nextTodos[targetIndex] = {
        ...targetTodo,
        pausedAt: new Date()
      };

      return this.repository.replaceTodos(input.userId, input.dateKey, nextTodos, log);
    });
  }

  async resumeTodo(input: CompleteTodoInput) {
    return this.retryWrite(async () => {
      if (isFutureDateKey(input.dateKey, new Date(), this.timezone)) {
        throw new Error("FUTURE_TODO_CANNOT_START");
      }

      const log = await this.repository.findByDate(input.userId, input.dateKey);
      if (!log) {
        throw new Error("DAILY_LOG_NOT_FOUND");
      }

      const targetIndex = log.todos.findIndex((todo) => todo.id === input.todoId);
      if (targetIndex < 0) {
        throw new Error("TODO_NOT_FOUND");
      }
      if (hasAnotherInProgressTodo(log.todos, input.todoId)) {
        throw new Error("ANOTHER_TODO_ALREADY_IN_PROGRESS");
      }

      const targetTodo = log.todos[targetIndex];
      if (targetTodo.done) {
        throw new Error("TODO_NOT_IN_PROGRESS");
      }
      if (!targetTodo.startedAt || !targetTodo.pausedAt) {
        throw new Error("TODO_NOT_IN_PROGRESS");
      }

      const pausedSeconds = Math.max(
        Math.floor((Date.now() - targetTodo.pausedAt.getTime()) / 1000),
        0
      );

      const nextTodos = [...log.todos];
      nextTodos[targetIndex] = {
        ...targetTodo,
        pausedAt: null,
        scheduledStartAt: null,
        deviationSeconds: targetTodo.deviationSeconds + pausedSeconds,
        resumeCount: Math.max(targetTodo.resumeCount ?? 0, 0) + 1,
      };

      return this.repository.replaceTodos(input.userId, input.dateKey, nextTodos, log);
    });
  }

  /** 위젯은 표시한 날짜·페이지·버전이 모두 일치할 때만 일반 완료와 같은 기록을 남긴다. */
  async completeTodo(input: CompleteTodoInput, widget?: { pageId: string; expectedRevision: number; timeZone?: string | null }) {
    return this.retryWrite(async () => {
      const log = await this.repository.findByDate(input.userId, input.dateKey);
      const now = new Date();
      if (widget && (!log || input.dateKey !== widgetDateKey(now, widget.timeZone ?? this.timezone) ||
          widget.expectedRevision !== (log.revision ?? 0))) throw new Error("STALE_WIDGET");
      if (!log) {
        throw new Error("DAILY_LOG_NOT_FOUND");
      }

      const state = normalizeDatePages(log);
      const targetIndex = state.todos.findIndex((todo) => todo.id === input.todoId);
      if (widget && state.todos[targetIndex]?.pageId !== widget.pageId) throw new Error("STALE_WIDGET");
      if (targetIndex < 0) {
        throw new Error("TODO_NOT_FOUND");
      }

      const nextTodos = [...state.todos];
      const targetTodo = nextTodos[targetIndex];
      if (targetTodo.done) return log;
      const pausedSeconds = targetTodo.pausedAt
        ? Math.max(Math.floor((now.getTime() - targetTodo.pausedAt.getTime()) / 1000), 0)
        : 0;
      const startedAt = targetTodo.startedAt ?? now;
      const totalElapsedSeconds = Math.max(
        Math.floor((now.getTime() - startedAt.getTime()) / 1000),
        0
      );
      const actualFocusSeconds = Math.max(
        totalElapsedSeconds - (targetTodo.deviationSeconds + pausedSeconds),
        0
      );

      nextTodos[targetIndex] = {
        ...targetTodo,
        done: true,
        startedAt,
        scheduledStartAt: null,
        pausedAt: null,
        completedAt: now,
        deviationSeconds: targetTodo.deviationSeconds + pausedSeconds,
        actualFocusSeconds
      };

      const pageId = targetTodo.pageId!;
      const completion = !isPageComplete(state.todos, pageId) && isPageComplete(nextTodos, pageId)
        ? { pageId, occurredAt: now, occurrenceDateKey: dateKeyInTimezone(now, this.timezone) }
        : undefined;
      return this.repository.replaceTodos(input.userId, input.dateKey, nextTodos, log, state.pages, completion);
    });
  }

  async resetTodo(input: CompleteTodoInput) {
    return this.retryWrite(async () => {
      const log = await this.repository.findByDate(input.userId, input.dateKey);
      if (!log) {
        throw new Error("DAILY_LOG_NOT_FOUND");
      }

      const targetIndex = log.todos.findIndex((todo) => todo.id === input.todoId);
      if (targetIndex < 0) {
        throw new Error("TODO_NOT_FOUND");
      }

      const targetTodo = log.todos[targetIndex];
      if (
        !targetTodo.done &&
        !targetTodo.startedAt &&
        !targetTodo.pausedAt &&
        !targetTodo.completedAt &&
        targetTodo.targetFocusMinutes === null &&
        targetTodo.deviationSeconds === 0 &&
        (targetTodo.resumeCount ?? 0) === 0 &&
        targetTodo.actualFocusSeconds === null
      ) {
        return log;
      }

      const nextTodos = [...log.todos];
      nextTodos[targetIndex] = {
        ...targetTodo,
        done: false,
        startedAt: null,
        targetFocusMinutes: null,
        pausedAt: null,
        completedAt: null,
        deviationSeconds: 0,
        resumeCount: 0,
        actualFocusSeconds: null
      };

      // 완료를 되돌리면 개별 완료 기록에서 빠지는 집중 시간만 같은 날짜의 확정 합계로 옮긴다.
      const stopped = targetTodo.done ? Math.max(0, targetTodo.actualFocusSeconds ?? 0) : 0;
      return this.repository.replaceTodos(input.userId, input.dateKey, nextTodos, log, undefined, undefined, stopped);
    });
  }

  async deleteTodo(input: CompleteTodoInput) {
    return this.retryWrite(async () => {
      const log = await this.repository.findByDate(input.userId, input.dateKey);
      if (!log) {
        throw new Error("DAILY_LOG_NOT_FOUND");
      }

      const targetIndex = log.todos.findIndex((todo) => todo.id === input.todoId);
      if (targetIndex < 0) {
        throw new Error("TODO_NOT_FOUND");
      }

      const nextTodos = log.todos
        .filter((todo) => todo.id !== input.todoId)
        .map((todo, index) => ({
          ...todo,
          order: index,
        }));

      return this.repository.replaceTodos(input.userId, input.dateKey, nextTodos, log);
    });
  }

  async reorderTodos(input: ReorderTodosInput) {
    return this.retryWrite(async () => {
      const log = await this.repository.findByDate(input.userId, input.dateKey);
      if (!log) {
        throw new Error("DAILY_LOG_NOT_FOUND");
      }

      const todoIds = input.todoIds;
      const state = normalizeDatePages(log);
      const currentTodos = state.todos;
      if (todoIds.length !== currentTodos.length) {
        throw new Error("INVALID_TODO_ORDER_IDS");
      }

      const uniqueIds = new Set(todoIds);
      if (uniqueIds.size !== todoIds.length) {
        throw new Error("INVALID_TODO_ORDER_IDS");
      }

      const todoById = new Map(currentTodos.map((todo) => [todo.id, todo] as const));
      const reorderedTodos = todoIds.map((todoId, index) => {
        const targetTodo = todoById.get(todoId);
        if (!targetTodo) {
          throw new Error("INVALID_TODO_ORDER_IDS");
        }
        return {
          ...targetTodo,
          order: index,
        };
      });

      return this.repository.replaceTodos(input.userId, input.dateKey, orderTodosByPages(state.pages, reorderedTodos), log, state.pages);
    });
  }

  async updateTodoActualFocusSeconds(input: UpdateTodoActualFocusInput) {
    return this.retryWrite(async () => {
      const log = await this.repository.findByDate(input.userId, input.dateKey);
      if (!log) {
        throw new Error("DAILY_LOG_NOT_FOUND");
      }

      const targetIndex = log.todos.findIndex((todo) => todo.id === input.todoId);
      if (targetIndex < 0) {
        throw new Error("TODO_NOT_FOUND");
      }

      if (!Number.isFinite(input.actualFocusSeconds)) {
        throw new Error("INVALID_ACTUAL_FOCUS_SECONDS");
      }
      const nextActualFocusSeconds = Math.max(Math.floor(input.actualFocusSeconds), 0);

      const nextTodos = [...log.todos];
      const targetTodo = nextTodos[targetIndex];
      if (!targetTodo.done) {
        throw new Error("TODO_NOT_DONE");
      }

      const startedAt = targetTodo.startedAt ?? targetTodo.completedAt ?? new Date();
      const deviationSeconds = Math.max(targetTodo.deviationSeconds, 0);
      const nextCompletedAt = new Date(
        startedAt.getTime() + (nextActualFocusSeconds + deviationSeconds) * 1000
      );

      nextTodos[targetIndex] = {
        ...targetTodo,
        startedAt,
        pausedAt: null,
        completedAt: nextCompletedAt,
        actualFocusSeconds: nextActualFocusSeconds
      };

      return this.repository.replaceTodos(input.userId, input.dateKey, nextTodos, log);
    });
  }

  async updateTodoSchedule(input: UpdateTodoScheduleInput) {
    return this.retryWrite(async () => {
      const log = await this.repository.findByDate(input.userId, input.dateKey);
      if (!log) {
        throw new Error("DAILY_LOG_NOT_FOUND");
      }

      const targetIndex = log.todos.findIndex((todo) => todo.id === input.todoId);
      if (targetIndex < 0) {
        throw new Error("TODO_NOT_FOUND");
      }

      let nextScheduledStartAt: Date | null = null;
      if (input.scheduledStartAt) {
        nextScheduledStartAt = new Date(input.scheduledStartAt);
        if (Number.isNaN(nextScheduledStartAt.getTime())) {
          throw new Error("INVALID_SCHEDULED_START_AT");
        }

        if (input.dateKey === getTodayDateKey() && nextScheduledStartAt.getTime() <= Date.now()) {
          throw new Error("SCHEDULE_MUST_BE_FUTURE_FOR_TODAY");
        }
      }

      const nextTodos = [...log.todos];
      const targetTodo = nextTodos[targetIndex];
      nextTodos[targetIndex] = {
        ...targetTodo,
        scheduledStartAt: nextScheduledStartAt,
      };

      return this.repository.replaceTodos(input.userId, input.dateKey, nextTodos, log);
    });
  }

  async updateTodoTargetFocus(input: UpdateTodoTargetFocusInput) {
    return this.retryWrite(async () => {
      const log = await this.repository.findByDate(input.userId, input.dateKey);
      if (!log) {
        throw new Error("DAILY_LOG_NOT_FOUND");
      }

      const targetIndex = log.todos.findIndex((todo) => todo.id === input.todoId);
      if (targetIndex < 0) {
        throw new Error("TODO_NOT_FOUND");
      }

      let nextTargetFocusMinutes: number | null = null;
      if (input.targetFocusMinutes !== null) {
        if (!Number.isFinite(input.targetFocusMinutes)) {
          throw new Error("INVALID_TARGET_FOCUS_MINUTES");
        }
        nextTargetFocusMinutes = Math.floor(input.targetFocusMinutes);
        if (nextTargetFocusMinutes < 1) {
          throw new Error("INVALID_TARGET_FOCUS_MINUTES");
        }
      }

      const nextTodos = [...log.todos];
      const targetTodo = nextTodos[targetIndex];
      nextTodos[targetIndex] = {
        ...targetTodo,
        targetFocusMinutes: nextTargetFocusMinutes,
      };

      return this.repository.replaceTodos(input.userId, input.dateKey, nextTodos, log);
    });
  }

  async muteTodoReminderToday(input: CompleteTodoInput) {
    return this.retryWrite(async () => {
      const log = await this.repository.findByDate(input.userId, input.dateKey);
      if (!log) {
        throw new Error("DAILY_LOG_NOT_FOUND");
      }

      const targetIndex = log.todos.findIndex((todo) => todo.id === input.todoId);
      if (targetIndex < 0) {
        throw new Error("TODO_NOT_FOUND");
      }

      const todayDateKey = getTodayDateKey();
      const nextTodos = [...log.todos];
      const targetTodo = nextTodos[targetIndex];
      nextTodos[targetIndex] = {
        ...targetTodo,
        muteReminderDateKey: todayDateKey,
      };

      return this.repository.replaceTodos(input.userId, input.dateKey, nextTodos, log);
    });
  }

  async unmuteTodoReminder(input: CompleteTodoInput) {
    return this.retryWrite(async () => {
      const log = await this.repository.findByDate(input.userId, input.dateKey);
      if (!log) {
        throw new Error("DAILY_LOG_NOT_FOUND");
      }

      const targetIndex = log.todos.findIndex((todo) => todo.id === input.todoId);
      if (targetIndex < 0) {
        throw new Error("TODO_NOT_FOUND");
      }

      const targetTodo = log.todos[targetIndex];
      if (!targetTodo.muteReminderDateKey) {
        return log;
      }

      const nextTodos = [...log.todos];
      nextTodos[targetIndex] = {
        ...targetTodo,
        muteReminderDateKey: null,
      };

      return this.repository.replaceTodos(input.userId, input.dateKey, nextTodos, log);
    });
  }

  async startRestSession(input: RestSessionInput) {
    return this.retryWrite(async () => {
      const log = await this.repository.upsertDailyLog({
        userId: input.userId,
        dateKey: input.dateKey,
        monthKey: getMonthKey(input.dateKey)
      });

      if (log.restStartedAt) {
        return log;
      }

      return this.repository.startRestSession(input.userId, input.dateKey, new Date(), log);
    });
  }

  async stopRestSession(input: RestSessionInput) {
    return this.retryWrite(async () => {
      const log = await this.repository.upsertDailyLog({
        userId: input.userId,
        dateKey: input.dateKey,
        monthKey: getMonthKey(input.dateKey)
      });

      if (!log.restStartedAt) {
        return log;
      }

      const elapsedSeconds = Math.max(
        Math.floor((Date.now() - log.restStartedAt.getTime()) / 1000),
        0
      );
      const nextAccumulatedSeconds = log.restAccumulatedSeconds + elapsedSeconds;

      return this.repository.stopRestSession(
        input.userId,
        input.dateKey,
        nextAccumulatedSeconds,
        log
      );
    });
  }

  /** revision 충돌을 받으면 이전 배열을 재전송하지 않고 작업의 읽기·검증부터 다시 수행한다. */
  private async retryWrite<T>(operation: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await operation();
      } catch (error) {
        if (!(error instanceof Error) || error.message !== "DAILY_LOG_CONFLICT" || !this.retryConflicts || attempt >= 2) throw error;
      }
    }
  }

  /** 명시적으로 빈 페이지를 추가한다. 빈 날짜에 대한 일반 조회는 이 동작을 수행하지 않는다. */
  createTodoPage(input: BaseInput) {
    validateDateKey(input.dateKey);
    return this.retryWrite(async () => {
      const log = await this.repository.upsertDailyLog({ ...input, monthKey: getMonthKey(input.dateKey) });
      const state = normalizeDatePages(log);
      const pages = [...state.pages, { id: randomUUID(), order: (state.pages.at(-1)?.order ?? -1) + 1, createdAt: new Date() }];
      return this.repository.replaceTodos(input.userId, input.dateKey, state.todos, log, pages);
    });
  }

  /** 확인된 특정 페이지의 항목만 제거한다. 진행/일시정지된 집중 항목은 삭제하지 않는다. */
  deleteTodoPage(input: BaseInput & { pageId: string }) {
    validateDateKey(input.dateKey);
    return this.retryWrite(async () => {
      const log = await this.requireDate(input);
      const state = normalizeDatePages(log);
      if (!state.pages.some((page) => page.id === input.pageId)) throw new Error("PAGE_NOT_FOUND");
      if (state.todos.some((todo) => todo.pageId === input.pageId && !todo.done && todo.startedAt)) {
        throw new Error("PAGE_HAS_ACTIVE_TODO");
      }
      const pages = state.pages.filter((page) => page.id !== input.pageId).map((page, order) => ({ ...page, order }));
      const todos = orderTodosByPages(pages, state.todos.filter((todo) => todo.pageId !== input.pageId));
      return this.repository.replaceTodos(input.userId, input.dateKey, todos, log, pages);
    });
  }

  /** 현재 날짜의 전체 페이지 ID 순서를 검증한 뒤 페이지와 flat todo 순서를 함께 바꾼다. */
  reorderTodoPages(input: BaseInput & { pageIds: string[] }) {
    validateDateKey(input.dateKey);
    return this.retryWrite(async () => {
      const log = await this.requireDate(input);
      const state = normalizeDatePages(log);
      assertSameIds(state.pages.map((page) => page.id), input.pageIds, "INVALID_PAGE_ORDER_IDS");
      const byId = new Map(state.pages.map((page) => [page.id, page]));
      const pages = input.pageIds.map((id, order) => ({ ...byId.get(id)!, order }));
      return this.repository.replaceTodos(input.userId, input.dateKey, orderTodosByPages(pages, state.todos), log, pages);
    });
  }

  /** 다른 페이지의 소속이나 순서에 영향을 주지 않고 지정 페이지의 항목만 재정렬한다. */
  reorderPageTodos(input: BaseInput & { pageId: string; todoIds: string[] }) {
    validateDateKey(input.dateKey);
    return this.retryWrite(async () => {
      const log = await this.requireDate(input);
      const state = normalizeDatePages(log);
      if (!state.pages.some((page) => page.id === input.pageId)) throw new Error("PAGE_NOT_FOUND");
      const members = state.todos.filter((todo) => todo.pageId === input.pageId);
      assertSameIds(members.map((todo) => todo.id), input.todoIds, "INVALID_TODO_ORDER_IDS");
      const positions = new Map(input.todoIds.map((id, order) => [id, order]));
      const todos = state.todos.map((todo) => todo.pageId === input.pageId ? { ...todo, order: positions.get(todo.id)! } : todo);
      return this.repository.replaceTodos(input.userId, input.dateKey, orderTodosByPages(state.pages, todos), log, state.pages);
    });
  }

  /** 드래그를 시작한 날짜 버전에서만 묶음을 옮기고 페이지와 할 일 순서를 함께 저장한다. */
  async movePageTodos(input: MovePageTodosInput & BaseInput) {
    validateDateKey(input.dateKey);
    const log = await this.requireDate(input);
    if ((log.revision ?? 0) !== input.expectedRevision) throw new Error("DAILY_LOG_CONFLICT");
    const { pages, todos } = normalizeDatePages(log);
    const { sourcePageId, beforeTodoId, todoIds, targetOrderIds, removeEmptySource } = input;
    const targetPageId = input.targetPageId ?? randomUUID();
    if (!pages.some(page => page.id === sourcePageId) ||
        (input.targetPageId != null && !pages.some(page => page.id === targetPageId))) {
      throw new Error("PAGE_NOT_FOUND");
    }
    if (sourcePageId === targetPageId || !todoIds.length ||
        new Set(todos.map(todo => todo.id)).size !== todos.length) throw new Error("INVALID_PAGE_MOVE");

    // 선택한 순서와 무관하게 화면에 보이던 상대 순서대로 삽입한다.
    const selected = new Set(todoIds);
    todos.sort((a, b) => a.order - b.order);
    const moving = todos.filter(todo => todo.pageId === sourcePageId && selected.has(todo.id));
    assertSameIds(moving.map(todo => todo.id), todoIds, "INVALID_PAGE_MOVE");
    const destination = todos.filter(todo => todo.pageId === targetPageId);
    const at = beforeTodoId == null ? destination.length : destination.findIndex(todo => todo.id === beforeTodoId);
    if (at < 0) throw new Error("INVALID_PAGE_MOVE");
    const order = [...destination.slice(0, at), ...moving, ...destination.slice(at)].map(todo => todo.id);
    // 실행 취소 시 원래 페이지의 전체 ID 집합을 검증한 뒤 비연속 선택의 간격까지 복원한다.
    if (targetOrderIds != null) {
      if (input.targetPageId == null || beforeTodoId != null) throw new Error("INVALID_PAGE_MOVE");
      assertSameIds(order, targetOrderIds, "INVALID_PAGE_MOVE");
    }
    const positions = new Map((targetOrderIds ?? order).map((id, index) => [id, index]));
    const next = todos.map(todo => {
      const index = positions.get(todo.id);
      return index === undefined ? todo : { ...todo, pageId: targetPageId, order: index };
    });
    if (removeEmptySource) {
      // 원래 순서를 복원하면서 마지막 장을 모두 비울 때만 그 장을 제거한다.
      if (targetOrderIds == null || pages.at(-1)?.id !== sourcePageId || next.some(todo => todo.pageId === sourcePageId)) {
        throw new Error("INVALID_PAGE_MOVE");
      }
      pages.pop();
    } else if (input.targetPageId == null) {
      pages.push({ id: targetPageId, order: (pages.at(-1)?.order ?? -1) + 1, createdAt: new Date() });
    }
    return this.repository.replaceTodos(input.userId, input.dateKey, orderTodosByPages(pages, next), log, pages);
  }

  /** AI 없이 제목을 작성해 선택 페이지에 추가한다. 페이지가 없는 날짜에서만 첫 페이지를 만든다. */
  addTodoToPage(input: BaseInput & { pageId?: string | null; content: string }) {
    validateDateKey(input.dateKey);
    const content = validateContent(input.content);
    return this.retryWrite(async () => {
      const log = input.pageId != null
        ? await this.repository.findByDate(input.userId, input.dateKey)
        : await this.repository.upsertDailyLog({ userId: input.userId, dateKey: input.dateKey, monthKey: getMonthKey(input.dateKey) });
      if (!log) throw new Error("PAGE_NOT_FOUND");
      const state = normalizeDatePages(log);
      const pageId = input.pageId ?? state.pages[0]?.id ?? randomUUID();
      if (input.pageId != null && !state.pages.some((page) => page.id === input.pageId)) throw new Error("PAGE_NOT_FOUND");
      const pages = state.pages.length ? state.pages : [{ id: pageId, order: 0, createdAt: new Date() }];
      const todo: TodoItemRecord = {
        id: randomUUID(), pageId, content, taskId: null, titleSnapshot: null,
        done: false, order: nextTodoOrder(state.todos), createdAt: new Date(), startedAt: null,
        scheduledStartAt: null, targetFocusMinutes: null, pausedAt: null, completedAt: null,
        deviationSeconds: 0, resumeCount: 0, actualFocusSeconds: null, muteReminderDateKey: null,
      };
      return this.repository.replaceTodos(input.userId, input.dateKey, orderTodosByPages(pages, [...state.todos, todo]), log, pages);
    });
  }

  /** 제목이 달라지면 원래 제목의 AI 추천을 해제한다. 이미 적용한 하위 목록과 집중·완료 기록은 유지한다. */
  updateTodoContent(input: CompleteTodoInput & { content: string }) {
    validateDateKey(input.dateKey);
    const content = validateContent(input.content);
    return this.retryWrite(async () => {
      const log = await this.requireDate(input);
      if (!log.todos.some((todo) => todo.id === input.todoId)) throw new Error("TODO_NOT_FOUND");
      const todos = log.todos.map((todo) => todo.id === input.todoId && content !== todo.content
        ? { ...todo, content, suggestBreakdown: false } : todo);
      return this.repository.replaceTodos(input.userId, input.dateKey, todos, log);
    });
  }

  private async requireDate(input: BaseInput) {
    const log = await this.repository.findByDate(input.userId, input.dateKey);
    if (!log) throw new Error("DAILY_LOG_NOT_FOUND");
    return log;
  }

}

function hasAnotherInProgressTodo(todos: TodoItemRecord[], excludeTodoId: string) {
  return todos.some(
    (todo) => todo.id !== excludeTodoId && !todo.done && Boolean(todo.startedAt) && !todo.pausedAt
  );
}

function getMonthKey(dateKey: string) {
  return dateKey.slice(0, 7);
}

/** 기기 시간대는 위젯의 오늘 판정에만 쓰고 페이지 완료 기록의 집계 기준은 유지한다. */
function widgetDateKey(now: Date, timeZone: string) {
  // Intl이 허용하는 숫자 오프셋은 제외하고 실제 지역 이름은 런타임의 시간대 데이터로 검증한다.
  if (!/^[A-Za-z][A-Za-z0-9_+./-]{0,63}$/.test(timeZone)) throw new Error("INVALID_WIDGET_TIME_ZONE");
  try {
    return dateKeyInTimezone(now, timeZone);
  } catch (error) {
    if (error instanceof RangeError) throw new Error("INVALID_WIDGET_TIME_ZONE");
    throw error;
  }
}

function dateKeyInTimezone(now: Date, timezone: string) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = formatter.formatToParts(now);
  const partValue = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${partValue("year")}-${partValue("month")}-${partValue("day")}`;
}

function isFutureDateKey(dateKey: string, now: Date, timezone: string) {
  return dateKey > dateKeyInTimezone(now, timezone);
}

function getTodayDateKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;
}

function parseScheduledStartAt(value?: string | null) {
  if (!value) {
    return null;
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error("INVALID_SCHEDULED_START_AT");
  }

  return parsed;
}

function validateDateKey(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("INVALID_DATE_KEY");
  const date = new Date(value + "T00:00:00.000Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error("INVALID_DATE_KEY");
  }
}

function validateContent(value: string) {
  const content = value.trim();
  if (!content || content.length > 160) throw new Error("INVALID_TODO_CONTENT");
  return content;
}

/** 순서 값에 빈 구간이 있어도 새 할 일은 기존 목록의 마지막 순서 이후에 둔다. */
function nextTodoOrder(todos: TodoItemRecord[]) {
  return todos.reduce((latest, todo) => Math.max(latest, todo.order), -1) + 1;
}
