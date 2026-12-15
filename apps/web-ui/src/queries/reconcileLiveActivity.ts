import { captureAuthSession, isCurrentAuthSession } from "../api/authSession";
import { fetchDailyLogByDate, type DailyLogPayload } from "../api/dailyLogApi";
import { syncNativeFocusLiveActivityFromLog } from "../features/todo/date-todos/hooks/useDateTodosTaskActions";
import { dayloExecutionOptions, expectExecutionVersion } from "../features/daylo/dayloExecutionQuery";
import type { DayloExecutionQuery } from "../graphql/generated";
import { queryClient } from "../queryClient";
import { useAuthStore } from "../stores/useAuthStore";
import { ackNativeFocusLiveActivityControlEvent, supportsFlowLiveActivity } from "../utils/nativeBridge";
import { cancelNativeTodoNotifications } from "../utils/notifications";
import { dailyLogByDateQueryKey, dayloExecutionQueryKey, syncExternalDailyLogPayload } from "./daily-log";

const pending = new Set<string>();

/** 복귀 직전 끝난 세션의 날짜도 복구한다. 보고 있는 페이지로 이동시키지 않는다. */
export async function refreshExecutionOnReturn() {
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

/** Native가 이미 처리한 요청은 재실행하지 않는다. 같은 이벤트의 조회가 끝날 때까지 중복 전달을 합친다. */
export async function reconcileLiveActivity(dateKey: string, event: Record<string, unknown>) {
  const { token, user } = useAuthStore.getState();
  const id = typeof event.id === "string" ? event.id.trim() : "";
  if (!token || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || (event.ownerId && event.ownerId !== user?.id)) return;
  const session = captureAuthSession();
  const key = session.generation + ":" + (id || dateKey);
  if (pending.has(key)) return;
  pending.add(key);
  expectExecutionVersion(event);
  try {
    await queryClient.cancelQueries({ queryKey: dailyLogByDateQueryKey(dateKey), exact: true });
    if (!isCurrentAuthSession(session)) return;
    const latest = await fetchDailyLogByDate(dateKey);
    if (!isCurrentAuthSession(session) || !latest || latest.dateKey !== dateKey) return;
    if (typeof event.revision === "number" && (latest.revision ?? -1) < event.revision) return;
    await syncExternalDailyLogPayload(queryClient, latest, { syncMonthCache: true });
    if (!isCurrentAuthSession(session)) return;
    if (supportsFlowLiveActivity() || event.sessionId || event.ownerId) {
      const { activeFlow } = await queryClient.fetchQuery(dayloExecutionOptions);
      if (!isCurrentAuthSession(session)) return;
      if (activeFlow && activeFlow.sessionId === event.sessionId &&
          typeof event.version === "number" && activeFlow.version < event.version) return;
    }
    if (typeof event.todoId === "string" && !event.sessionId) {
      const confirmed = queryClient.getQueryData<typeof latest>(dailyLogByDateQueryKey(dateKey));
      if (confirmed) syncNativeFocusLiveActivityFromLog(dateKey, confirmed, event.todoId, true);
    }
    if (event.action === "COMPLETE" && typeof event.todoId === "string" &&
        latest.todos.some(todo => todo.id === event.todoId && todo.done)) {
      cancelNativeTodoNotifications({dateKey, todoId: event.todoId});
    }
    if (id) ackNativeFocusLiveActivityControlEvent(id);
  } catch {
    // ACK를 보류하면 네이티브 큐가 같은 ID로 다시 전달한다.
  } finally {
    pending.delete(key);
  }
}
