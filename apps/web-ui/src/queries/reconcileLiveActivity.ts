import { captureAuthSession, isCurrentAuthSession } from "../api/authSession";
import { fetchDailyLogByDate, type DailyLogPayload } from "../api/dailyLogApi";
import { syncNativeFocusLiveActivityFromLog } from "../features/todo/date-todos/hooks/useDateTodosTaskActions";
import { clearFocusPreview } from "../features/daylo/nativeFocusPreview";
import { dayloExecutionOptions, expectExecutionVersion } from "../features/daylo/dayloExecutionQuery";
import type { DayloExecutionQuery } from "../graphql/generated";
import { queryClient } from "../queryClient";
import { useAuthStore } from "../stores/useAuthStore";
import { ackNativeFocusLiveActivityControlEvent, supportsFlowLiveActivity } from "../utils/nativeBridge";
import { cancelNativeTodoNotifications } from "../utils/notifications";
import { dailyLogByDateQueryKey, dayloExecutionQueryKey, syncExternalDailyLogPayload } from "./daily-log";

const pending = new Set<string>();

// 실패·만료 스냅샷은 ACK 큐에 없다. 확인되지 않은 조작만 연결 복구와 앱 복귀 때 다시 대조한다.
type Recovery = { dateKey: string; todoId: string; reading: boolean; timer?: number; attempts: number };
const uncertain = new Map<string, Recovery>();
const resolved = new Set<string>();

useAuthStore.subscribe((next, previous) => {
  if (next.token === previous.token && next.apiOrigin === previous.apiOrigin && next.user?.id === previous.user?.id) return;
  for (const item of uncertain.values()) window.clearTimeout(item.timer);
  uncertain.clear();
  resolved.clear();
});

/** 서버가 이미 처리했을 수 있으므로 mutation과 ACK 없이 일지·실행만 확인한다. */
export async function recoverFocusOperation(dateKey: string, todoId: string, operationId: string) {
  if (uncertain.has(operationId) || resolved.has(operationId)) return;
  const item = { dateKey, todoId, reading: false, attempts: 0 };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !useAuthStore.getState().user?.id) return;
  uncertain.set(operationId, item);
  await readFocusRecovery(operationId, item);
}

async function readFocusRecovery(operationId: string, item: Recovery) {
  const ownerId = useAuthStore.getState().user?.id;
  if (!ownerId || item.reading || uncertain.get(operationId) !== item) return;
  item.reading = true;
  const confirmed = await reconcileLiveActivity(item.dateKey, { todoId: item.todoId, ownerId });
  if (uncertain.get(operationId) !== item) return;
  item.reading = false;
  if (confirmed) {
    uncertain.delete(operationId);
    resolved.add(operationId);
    return;
  }
  // 온라인 이벤트가 없는 일시 통신 오류도 복구한다. 장기 장애에서는 복귀 신호를 기다린다.
  const delay = [1000, 4000, 15000][item.attempts++];
  if (delay !== undefined) item.timer = window.setTimeout(() => {
    item.timer = undefined;
    void readFocusRecovery(operationId, item);
  }, delay);
}

export function retryFocusRecovery() {
  for (const [id, item] of uncertain) {
    window.clearTimeout(item.timer);
    item.timer = undefined;
    void readFocusRecovery(id, item);
  }
}

/** 복귀 직전 끝난 세션의 날짜도 복구한다. 보고 있는 페이지로 이동시키지 않는다. */
export async function refreshExecutionOnReturn() {
  retryFocusRecovery();
  if (!supportsFlowLiveActivity() || !useAuthStore.getState().token) return;
  const session = captureAuthSession();
  const previous = queryClient.getQueryData<DayloExecutionQuery>(dayloExecutionQueryKey);
  try {
    await queryClient.fetchQuery(dayloExecutionOptions);
    const latest = queryClient.getQueryData<DayloExecutionQuery>(dayloExecutionQueryKey);
    if (!latest || !isCurrentAuthSession(session)) return;
    const dates = new Set([previous?.activeFlow?.dateKey, previous?.activeTimer?.dateKey,
      latest.activeFlow?.dateKey, latest.activeTimer?.dateKey]);
    for (const date of dates) {
      if (!date || !isCurrentAuthSession(session)) continue;
      const queryKey = dailyLogByDateQueryKey(date);
      await queryClient.cancelQueries({ queryKey, exact: true });
      if (!isCurrentAuthSession(session)) return;
      await queryClient.fetchQuery({queryKey, queryFn: () => fetchDailyLogByDate(date), staleTime: 0});
      // fetchQuery 반환값 대신 revision 비교를 통과한 최신 캐시로 기존 카드만 갱신한다.
      const log = queryClient.getQueryData<DailyLogPayload | null>(queryKey);
      if (!isCurrentAuthSession(session)) return;
      for (const timer of new Set([previous?.activeTimer, latest.activeTimer])) {
        if (timer?.dateKey === date && timer.todoId && !timer.rest && log) {
          syncNativeFocusLiveActivityFromLog(date, log, timer.todoId, true);
          if (latest.activeTimer?.todoId === timer.todoId) break;
        }
      }
    }
  } catch {
    // 복귀 조회는 ACK와 독립적이다. 실패 시 기존 화면을 유지한다.
  }
}

/** 휴식 중에는 일시정지한 집중이 남아 있어도 서버가 휴식을 우선 반환한다. */
function matchesFocusTimer(log: DailyLogPayload, todoId: string, timer: DayloExecutionQuery["activeTimer"]) {
  const todo = log.todos.find(item => item.id === todoId);
  const same = timer?.dateKey === log.dateKey && timer.todoId === todoId;
  if (!todo?.startedAt || todo.done) return !same;
  if (timer?.rest) return !!todo.pausedAt;
  return same && timer.paused === !!todo.pausedAt;
}

/** 잠금 중 일시정지와 재개를 모두 거치면 진행 상태는 같아도 타이머 기준 시각이 달라진다. */
export function reconcileFocusSnapshot(
  dateKey: string, todoId: string, isPaused: boolean, revision: unknown, timerStartedAtMs: unknown,
) {
  const log = queryClient.getQueryData<DailyLogPayload | null>(dailyLogByDateQueryKey(dateKey));
  const todo = log?.todos.find(item => item.id === todoId);
  const timer = queryClient.getQueryData<DayloExecutionQuery>(dayloExecutionQueryKey)?.activeTimer;
  const knownRevision = log?.revision ?? -1;
  const version = typeof revision === "number" && Number.isSafeInteger(revision) ? revision : undefined;
  if (version !== undefined && version < knownRevision) return;
  const timerMismatch = log ? !matchesFocusTimer(log, todoId, timer) :
    timer?.dateKey === dateKey && timer.todoId === todoId && timer.paused !== isPaused;
  const baseline = todo?.startedAt ? Date.parse(todo.startedAt) + (todo.deviationSeconds ?? 0) * 1000 : null;
  const timeMismatch = baseline !== null && typeof timerStartedAtMs === "number" && Math.abs(timerStartedAtMs - baseline) > 1;
  if (!timerMismatch && !timeMismatch && !(version !== undefined && version > knownRevision) &&
      !(todo?.startedAt && !todo.done && !!todo.pausedAt !== isPaused)) return;
  // 스냅샷은 재조회 신호로만 사용한다. ACK할 이벤트 ID와 원문은 전달하지 않는다.
  return reconcileLiveActivity(dateKey, { todoId, revision: version });
}

/** Native가 이미 처리한 요청은 재실행하지 않는다. 같은 이벤트의 조회가 끝날 때까지 중복 전달을 합친다. */
export async function reconcileLiveActivity(dateKey: string, event: Record<string, unknown>) {
  const { token, user } = useAuthStore.getState();
  const id = typeof event.id === "string" ? event.id.trim() : "";
  if (!token || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || (event.ownerId && event.ownerId !== user?.id)) return;
  const session = captureAuthSession();
  const key = session.generation + ":" + (id || [dateKey, event.todoId, event.revision].join(":"));
  if (pending.has(key)) return;
  pending.add(key);
  expectExecutionVersion(event);
  try {
    await queryClient.cancelQueries({ queryKey: dailyLogByDateQueryKey(dateKey), exact: true });
    if (!isCurrentAuthSession(session)) return;
    const latest = await fetchDailyLogByDate(dateKey);
    if (!isCurrentAuthSession(session) || !latest || latest.dateKey !== dateKey) return;
    if (typeof event.revision === "number" && (latest.revision ?? -1) < event.revision) return;
    const checkExecution = supportsFlowLiveActivity() || !!event.sessionId || !!event.ownerId || typeof event.revision === "number";
    if (checkExecution) {
      // 최초 조회에 결과가 없으면 invalidate만으로는 진행 중인 이전 요청이 재사용될 수 있다.
      await queryClient.cancelQueries({ queryKey: dayloExecutionQueryKey, exact: true });
      if (!isCurrentAuthSession(session)) return;
    }
    await syncExternalDailyLogPayload(queryClient, latest, { syncMonthCache: true });
    if (!isCurrentAuthSession(session)) return;
    if (checkExecution) {
      const { activeFlow } = await queryClient.fetchQuery(dayloExecutionOptions);
      if (!isCurrentAuthSession(session)) return;
      if (activeFlow && activeFlow.sessionId === event.sessionId &&
          typeof event.version === "number" && activeFlow.version < event.version) return;
    }
    if (typeof event.todoId === "string" && !event.sessionId) {
      const confirmed = queryClient.getQueryData<typeof latest>(dailyLogByDateQueryKey(dateKey));
      if (!confirmed || (confirmed.revision ?? -1) < (latest.revision ?? -1)) return;
      const timer = queryClient.getQueryData<DayloExecutionQuery>(dayloExecutionQueryKey)?.activeTimer;
      if (checkExecution && !matchesFocusTimer(confirmed, event.todoId, timer)) return;
      syncNativeFocusLiveActivityFromLog(dateKey, confirmed, event.todoId, true);
    }
    if (event.action === "COMPLETE" && typeof event.todoId === "string" &&
        latest.todos.some(todo => todo.id === event.todoId && todo.done)) {
      cancelNativeTodoNotifications({dateKey, todoId: event.todoId});
    }
    if (id) {
      clearFocusPreview(id);
      ackNativeFocusLiveActivityControlEvent(id);
    }
    return true;
  } catch {
    // ACK를 보류하면 네이티브 큐가 같은 ID로 다시 전달한다.
  } finally {
    pending.delete(key);
  }
}
