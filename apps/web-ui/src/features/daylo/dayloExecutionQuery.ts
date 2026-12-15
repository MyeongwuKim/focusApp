import { queryOptions, replaceEqualDeep } from "@tanstack/react-query";
import { getAuthSessionGeneration } from "../../api/authSession";
import { fetchDayloExecution } from "../../api/dailyLogApi";
import type { DayloExecutionQuery } from "../../graphql/generated";
import { dayloExecutionQueryKey } from "../../queries/daily-log/queries";

/** 건너뛰기는 날짜 revision을 그대로 두므로 세션 버전까지 비교해 늦게 도착한 실행 결과를 거른다. */
function retainLatestExecution(previous: unknown, incoming: unknown) {
  const current = (previous as DayloExecutionQuery | undefined)?.activeFlow;
  const next = (incoming as DayloExecutionQuery | undefined)?.activeFlow;
  if (current && next && current.sessionId === next.sessionId &&
      (current.version > next.version || current.revision > next.revision)) return previous;
  return replaceEqualDeep(previous, incoming);
}

// SKIP은 일지 revision이 바뀌지 않는다. 재전달과 일반 조회가 겹쳐도 확인된 버전보다 뒤로 가지 않는다.
let floor: { generation: number; sessionId: string; version: number; revision: number } | undefined;
export function expectExecutionVersion(event: Record<string, unknown>) {
  if (typeof event.sessionId !== "string" || typeof event.version !== "number") return;
  const generation = getAuthSessionGeneration();
  const known = floor?.generation === generation && floor.sessionId === event.sessionId ? floor : undefined;
  floor = {
    generation, sessionId: event.sessionId, version: Math.max(event.version, known?.version ?? 0),
    revision: Math.max(typeof event.revision === "number" ? event.revision : 0, known?.revision ?? 0),
  };
}

/** 앱 복귀와 페이지 메뉴, Live Activity에서 같은 실행 상태를 조회하고 공유한다. */
export const dayloExecutionOptions = queryOptions({
  queryKey: dayloExecutionQueryKey,
  retry: false,
  staleTime: 0,
  refetchOnWindowFocus: true,
  queryFn: async ({ signal }) => {
    const result = await fetchDayloExecution(signal);
    const flow = result.activeFlow;
    if (flow && floor && floor.generation === getAuthSessionGeneration() && flow.sessionId === floor.sessionId &&
        (flow.version < floor.version || flow.revision < floor.revision)) throw new Error("STALE_EXECUTION");
    return result;
  },
  structuralSharing: retainLatestExecution,
  meta: { skipGlobalErrorToast: true },
});
