import { reconcileFlow } from "../execution/execution.state.js";
import type { DailyLog, TodoSubtask, Prisma, PrismaClient } from "@prisma/client";
import { normalizeDatePages, type DailyPageRecord } from "./daily-log.pages.js";

export interface UpsertDailyLogInput {
  userId: string;
  dateKey: string;
  monthKey: string;
  memo?: string | null;
}

export interface TodoItemRecord {
  resumeNote?: string | null;
  suggestBreakdown?: boolean | null;
  subtasks?: TodoSubtask[];
  id: string;
  pageId?: string | null;
  taskId?: string | null;
  titleSnapshot?: string | null;
  content: string;
  done: boolean;
  order: number;
  createdAt: Date;
  startedAt: Date | null;
  scheduledStartAt: Date | null;
  targetFocusMinutes?: number | null;
  pausedAt: Date | null;
  completedAt: Date | null;
  deviationSeconds: number;
  resumeCount: number;
  actualFocusSeconds: number | null;
  muteReminderDateKey?: string | null;
}

export interface PageCompletion {
  pageId: string;
  occurredAt: Date;
  occurrenceDateKey: string;
}

type DateWriter = PrismaClient | Prisma.TransactionClient;

/** 조건부 저장 충돌은 호출자가 최신 날짜 상태에서 작업 전체를 재계산하도록 전달한다. */
export function isDailyLogConflict(error: unknown) {
  if (!(error instanceof Error)) return false;
  const code = (error as Error & { code?: string }).code;
  return error.message === "DAILY_LOG_CONFLICT" || code === "P2034";
}

function rethrowRevisionError(error: unknown): never {
  if (isDailyLogConflict(error) || (error as { code?: string } | null)?.code === "P2025") {
    throw new Error("DAILY_LOG_CONFLICT");
  }
  throw error;
}

/** 날짜별 할 일/페이지/집계는 동일 문서에서 revision 조건으로 갱신한다. */
export class DailyLogRepository {
  constructor(private readonly prisma: DateWriter) {}

  findByDate(userId: string, dateKey: string) {
    return this.prisma.dailyLog.findUnique({ where: { userId_dateKey: { userId, dateKey } } });
  }

  findByMonth(userId: string, monthKey: string) {
    return this.prisma.dailyLog.findMany({ where: { userId, monthKey }, orderBy: { dateKey: "asc" } });
  }

  findWithMemo(input: {
    userId: string;
    limit: number;
    cursorDateKey?: string | null;
    monthKey?: string | null;
    search?: string | null;
    sortOrder?: "asc" | "desc";
  }) {
    const sortOrder = input.sortOrder ?? "desc";
    return this.prisma.dailyLog.findMany({
      where: {
        userId: input.userId,
        memo: { not: null, ...(input.search ? { contains: input.search } : {}) },
        ...(input.cursorDateKey
          ? { dateKey: sortOrder === "desc" ? { lt: input.cursorDateKey } : { gt: input.cursorDateKey } }
          : {}),
        ...(input.monthKey ? { monthKey: input.monthKey } : {})
      },
      orderBy: { dateKey: sortOrder }, take: input.limit
    });
  }

  /** 날짜 문서를 없을 때만 만들고, 메모가 전달된 경우 최신 revision에서 메모를 저장한다. */
  async upsertDailyLog(input: UpsertDailyLogInput) {
    let log: DailyLog;
    try {
      log = await this.findByDate(input.userId, input.dateKey) ?? await this.prisma.dailyLog.create({
        data: {
          userId: input.userId, dateKey: input.dateKey, monthKey: input.monthKey,
          memo: input.memo ?? null, todos: [], pages: [], revision: 0,
          todoCount: 0, doneCount: 0, previewTodos: []
        },
      });
    } catch (error) {
      if (isDailyLogConflict(error) || (error as { code?: string } | null)?.code === "P2002") throw new Error("DAILY_LOG_CONFLICT");
      throw error;
    }
    if (input.memo !== undefined && input.memo !== log.memo) {
      return this.commitMetadata(log, { memo: input.memo });
    }
    return log;
  }

  async updateMemo(userId: string, dateKey: string, memo: string | null) {
    const log = await this.findByDate(userId, dateKey);
    if (!log) throw new Error("DAILY_LOG_NOT_FOUND");
    return this.commitMetadata(log, { memo });
  }

  /**
   * snapshot에서 계산한 todo·페이지 배열과 전체 날짜 집계를 함께 저장한다. revision이
   * 바뀌었으면 아무것도 덮어쓰지 않고 충돌을 반환한다. 실제 완료 사건이 있으면 같은
   * transaction에서 기록한다. Thought 변환은 transaction client로 이 경계를 재사용한다.
   */
  async replaceTodos(
    userId: string, dateKey: string, todos: TodoItemRecord[], snapshot: DailyLog,
    pages?: DailyPageRecord[], completion?: PageCompletion, stoppedSeconds = 0,
  ) {
    if (snapshot.userId !== userId || snapshot.dateKey !== dateKey) throw new Error("DAILY_LOG_NOT_FOUND");
    const state = normalizeDatePages({ ...snapshot, todos, pages: pages ?? normalizeDatePages(snapshot).pages });
    // 삭제·이동·완료는 일반 체크, 이월, 생각 취소를 포함해 같은 트랜잭션에서 실행 대상에서도 제거한다.
    const pending = new Map(state.todos.filter(todo => !todo.done).map(todo => [todo.id, todo.pageId]));
    const pruneFlow = snapshot.todos.some(todo => !todo.done && (!pending.has(todo.id) || pending.get(todo.id) !== todo.pageId));
    const write = async (client: DateWriter) => {
      const result = await this.updateRevision(client, snapshot, {
        todos: state.todos as never,
        ...(stoppedSeconds > 0 ? { stoppedFocusSeconds: (snapshot.stoppedFocusSeconds ?? 0) + stoppedSeconds } : {}),
        pages: state.pages,
        todoCount: state.todos.length,
        doneCount: state.todos.filter((todo) => todo.done).length,
        previewTodos: [...state.todos].sort((a, b) => a.order - b.order).slice(0, 3).map((todo) => todo.content),
      });
      if (pruneFlow) await reconcileFlow(client, result);
      if (completion) {
        await client.pageCompletionEvent.create({ data: {
          userId, dateKey, pageId: completion.pageId,
          occurredAt: completion.occurredAt, occurrenceDateKey: completion.occurrenceDateKey,
          transitionId: `${snapshot.id}:${result.revision}:${completion.pageId}`,
        } });
      }
      return result;
    };
    try {
      if ((completion || pruneFlow) && "$transaction" in this.prisma) return await this.prisma.$transaction(write);
      return await write(this.prisma);
    } catch (error) {
      if (isDailyLogConflict(error)) throw new Error("DAILY_LOG_CONFLICT");
      throw error;
    }
  }

  /** 휴식 시작/종료 시각도 최신 날짜 revision으로 저장해 중복 종료에 의한 시간 가산을 막는다. */
  startRestSession(userId: string, dateKey: string, startedAt: Date, snapshot: DailyLog) {
    if (snapshot.userId !== userId || snapshot.dateKey !== dateKey) throw new Error("DAILY_LOG_NOT_FOUND");
    return this.commitMetadata(snapshot, { restStartedAt: startedAt });
  }

  stopRestSession(userId: string, dateKey: string, nextAccumulatedSeconds: number, snapshot: DailyLog) {
    if (snapshot.userId !== userId || snapshot.dateKey !== dateKey) throw new Error("DAILY_LOG_NOT_FOUND");
    return this.commitMetadata(snapshot, { restAccumulatedSeconds: nextAccumulatedSeconds, restStartedAt: null });
  }

  private commitMetadata(snapshot: DailyLog, data: Prisma.DailyLogUpdateInput) {
    const state = normalizeDatePages(snapshot);
    return this.updateRevision(this.prisma, snapshot, { ...data, todos: state.todos as never, pages: state.pages });
  }

  /** missing revision과 명시적 null을 legacy 0으로 보고, 최초 성공 쓰기에서 1로 전환한다. */
  private async updateRevision(client: DateWriter, snapshot: DailyLog, data: Prisma.DailyLogUpdateInput) {
    const expectedRevision = snapshot.revision ?? null;
    try {
      return await client.dailyLog.update({
        where: {
          userId_dateKey: { userId: snapshot.userId, dateKey: snapshot.dateKey },
          ...(expectedRevision === null
            ? { OR: [{ revision: null }, { revision: { isSet: false } }] }
            : { revision: expectedRevision }),
        },
        data: { ...data, revision: (expectedRevision ?? 0) + 1 },
      });
    } catch (error) {
      rethrowRevisionError(error);
    }
  }

  findTaskById(userId: string, taskId: string) {
    return this.prisma.task.findFirst({ where: { id: taskId, userId } });
  }

  findTasksByIds(userId: string, taskIds: string[]) {
    return this.prisma.task.findMany({ where: { userId, id: { in: taskIds } } });
  }

  updateTaskLastUsedAt(userId: string, taskId: string, lastUsedAt: Date) {
    return this.prisma.task.update({ where: { id: taskId, userId }, data: { lastUsedAt } });
  }
}
