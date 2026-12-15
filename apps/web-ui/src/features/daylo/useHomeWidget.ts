import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useReducer } from "react";
import { captureAuthSession, isCurrentAuthSession } from "../../api/authSession";
import type { DailyLogPayload } from "../../api/dailyLogApi";
import { dailyLogByDateQueryKey, useDailyLogQuery } from "../../queries/daily-log";
import { useAuthStore } from "../../stores/useAuthStore";
import { formatDateKey } from "../../utils/holidays";
import { syncHomeWidget } from "../../utils/nativeBridge";
import { useHomeWidgetPreference } from "../settings/activityPreference";
import { projectDayloPages } from "./pageModel";

/** 조회가 끝난 빈 날과 아직 확인되지 않은 일지를 구분한다. */
function widgetDay(dateKey: string, log: DailyLogPayload | null | undefined) {
  if (log === null) return { dateKey, revision: 0, todos: [] };
  if (log?.dateKey !== dateKey || log.revision === undefined) return undefined;
  const byId = new Map(log.todos.map(todo => [todo.id, todo]));
  const todos = projectDayloPages(log).flatMap(page => page.todoIds.map(id => {
    const { done, content } = byId.get(id)!;
    return { id, pageId: page.id, done, content };
  }));
  return { dateKey, revision: log.revision, todos };
}

/** 현재 보고 있는 날짜와 무관하게 오늘의 확정된 일지를 위젯에 동기화한다. */
export function useHomeWidget(verified: boolean) {
  const { available, showTitles } = useHomeWidgetPreference();
  const ownerId = useAuthStore(state => state.token && state.user?.id);
  const enabled = !!ownerId && verified && available;
  const client = useQueryClient();
  const [ready, refresh] = useReducer(value => value + 1, 0);
  const today = formatDateKey(new Date());
  const { dailyLogByDateQuery } = useDailyLogQuery({ dateKey: enabled ? today : null });
  const { data, dataUpdatedAt, fetchStatus, isSuccess } = dailyLogByDateQuery;

  // 백그라운드에서 자정 타이머가 중단돼도 복귀 시 기기의 현지 날짜를 다시 읽는다.
  useEffect(() => {
    if (!enabled) return;
    const next = new Date();
    next.setHours(24, 0, 0, 0);
    const timer = window.setTimeout(refresh, Math.max(1, next.getTime() - Date.now()));
    window.addEventListener("daylo-live-activity-ready", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("daylo-live-activity-ready", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [enabled, today, ready]);

  const { apiScope, generation } = captureAuthSession();
  useEffect(() => {
    if (!enabled || !ownerId || !isCurrentAuthSession({ apiScope, generation })) return;
    // 재조회 중이나 실패 후에는 이전 캐시를 유지한 채 공개 설정만 전달한다.
    // 조회 시작과 React 알림 사이에도 오래된 제목이 새로 노출되지 않도록 실제 쿼리 상태를 확인한다.
    const state = client.getQueryState(dailyLogByDateQueryKey(today));
    const confirmed = isSuccess && fetchStatus === "idle" && state?.status === "success"
      && state.fetchStatus === "idle" && state.dataUpdatedAt === dataUpdatedAt && state.data === data;
    const current = confirmed ? data : undefined;
    syncHomeWidget(ownerId, showTitles, widgetDay(today, current));
  }, [apiScope, client, data, dataUpdatedAt, enabled, fetchStatus, generation, isSuccess, ownerId, ready, showTitles, today]);

  return refresh;
}
