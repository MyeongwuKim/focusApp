import type { ActiveFlow, DailyLog, Prisma } from "@prisma/client";
import { normalizeDatePages } from "../daily-log/daily-log.pages.js";

type Tx = Prisma.TransactionClient;

/** 다른 날짜의 진행·일시정지도 포함한다. 휴식 종료 후에는 보류한 집중이 다시 첫 번째로 보인다. */
export async function activeTimers(tx: Tx, userId: string) {
  const logs = await tx.dailyLog.findMany({
    where: { userId, OR: [
      { restStartedAt: { not: null } },
      { todos: { some: { done: false, startedAt: { not: null } } } },
    ] },
    select: { dateKey: true, restStartedAt: true, todos: { select: {
      id: true, content: true, done: true, startedAt: true, pausedAt: true,
    } } },
    orderBy: { dateKey: "desc" },
  });
  const rests = logs.filter(log => log.restStartedAt).map(({ dateKey }) => ({
    dateKey, rest: true, paused: false, todoId: null, title: null,
  }));
  const focuses = logs.flatMap(({ dateKey, todos }) => todos.filter(todo => todo.startedAt && !todo.done)
    .map(todo => ({ dateKey, rest: false, paused: !!todo.pausedAt, todoId: todo.id, title: todo.content })));
  return [...rests, ...focuses.sort((a, b) => Number(a.paused) - Number(b.paused))];
}

/** 기존 Swift 직접 요청도 동일한 계정 쓰기 잠금 안에서 검사한다. 휴식은 일시정지한 집중과 함께 유지할 수 있다. */
export async function beforeTimerStart(tx: Tx, userId: string, input: { dateKey: string; todoId?: string }) {
  const timers = await activeTimers(tx, userId);
  const blocked = timers.some(timer => input.todoId === undefined
    ? timer.rest ? timer.dateKey !== input.dateKey : !timer.paused
    : timer.dateKey !== input.dateKey || timer.todoId !== input.todoId);
  if (blocked) throw new Error("FLOW_BUSY");
  await tx.activeFlow.updateMany({
    where: { userId, paused: false }, data: { paused: true, version: { increment: 1 } },
  });
}

/** 시작 당시의 순서에서 완료·삭제·이동한 항목을 영구 제외한다. 이후 체크 해제나 재이동으로 대기열에 복귀하지 않는다. */
export async function reconcileFlow(tx: Tx, log: DailyLog) {
  const flow = await tx.activeFlow.findUnique({ where: { userId: log.userId } });
  if (!flow || flow.dateKey !== log.dateKey) return;
  const eligible = new Set(log.todos.filter(todo => todo.pageId === flow.pageId && !todo.done).map(todo => todo.id));
  const remainingIds = flow.remainingIds.filter(id => eligible.has(id));
  const skippedIds = flow.skippedIds.filter(id => eligible.has(id));
  if (remainingIds.length === flow.remainingIds.length && skippedIds.length === flow.skippedIds.length) return;
  const where = { userId: flow.userId, sessionId: flow.sessionId, version: flow.version };
  if (!remainingIds.length) await tx.activeFlow.delete({ where });
  else await tx.activeFlow.update({ where, data: { remainingIds, skippedIds, version: { increment: 1 } } });
}

/** 진행률은 현재 페이지 전체로 계산하고, 현재·다음 제목은 시작 순서를 따라 최신 날짜에서 읽는다. */
export function flowView(flow: ActiveFlow, log: DailyLog) {
  const page = normalizeDatePages(log).todos.filter(todo => todo.pageId === flow.pageId);
  const pending = new Map(page.filter(todo => !todo.done).map(todo => [todo.id, todo.content]));
  const [currentTodoId, nextTodoId] = flow.remainingIds.filter(id => pending.has(id));
  if (!currentTodoId) return null;
  return {
    sessionId: flow.sessionId, dateKey: flow.dateKey, pageId: flow.pageId,
    currentTodoId, currentTitle: pending.get(currentTodoId)!,
    nextTodoId: nextTodoId ?? null, nextTitle: pending.get(nextTodoId) ?? null,
    version: flow.version, revision: log.revision ?? 0, paused: flow.paused,
    doneCount: page.length - pending.size, todoCount: page.length,
    skippedCount: flow.skippedIds.filter(id => pending.has(id)).length,
  };
}
