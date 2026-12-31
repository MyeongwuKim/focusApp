import { useInfiniteQuery, useQuery, type QueryClient } from "@tanstack/react-query";
import { fetchArchiveDetail, fetchDayloSearch, fetchLinkedThoughtTodos, fetchThoughtArchive, type SearchConditions } from "../../api/thoughtApi";
import { getApiSessionScope } from "../../api/graphqlEndpoint";
import { useAuthStore } from "../../stores/useAuthStore";
import { dayloExecutionQueryKey, dailyLogByDateQueryKey, dailyLogsByMonthQueryKey, statsDailyDetailQueryKey } from "../daily-log/queries";

/** 원문과 연결 결과는 API 환경·사용자별 쿼리로 분리해 계정 간 캐시가 공유되지 않게 한다. */
export function useThoughtScope() {
  const userId = useAuthStore((state) => state.user?.id ?? null);
  return userId ? JSON.stringify([getApiSessionScope(), userId]) : null;
}

/** 미정리 목록에는 새 글과 구 메모를 섞지 않고 원문만 저장된 항목을 모은다. */
export function useThoughtArchive(dateKey?: string, pendingOnly = false) {
  const scope = useThoughtScope();
  return useInfiniteQuery({
    queryKey: ["daylo-thought", scope, "archive", dateKey, pendingOnly],
    enabled: !!scope,
    staleTime: 0,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => fetchThoughtArchive(pageParam, signal, dateKey, pendingOnly),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}

/** 검색어·종류·기간이 바뀌면 이전 커서를 폐기하고 새 조건의 첫 페이지부터 조회한다. */
export function useDayloSearch(text: string, conditions: SearchConditions) {
  const scope = useThoughtScope();
  return useInfiniteQuery({
    queryKey: ["daylo-thought", scope, "search", text, conditions],
    enabled: !!scope && !!text && text.length <= 80,
    gcTime: 0,
    staleTime: 0,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => fetchDayloSearch(text, pageParam, signal, conditions),
    getNextPageParam: page => page.nextCursor ?? undefined,
    meta: { skipGlobalErrorToast: true },
  });
}

/** 같은 원문이라도 할 일에서 열 때에는 연결이 유효한지 서버에서 다시 확인한다. */
export function useArchiveDetail(kind: "todo" | "thought", id: string) {
  const scope = useThoughtScope();
  return useQuery({
    queryKey: ["daylo-thought", scope, "detail", kind, id],
    enabled: !!scope && !!id,
    gcTime: 0,
    staleTime: 0,
    queryFn: ({signal}) => fetchArchiveDetail(kind, id, signal),
    meta: { skipGlobalErrorToast: true },
  });
}

export function useLinkedThoughtTodos(id: string | null) {
  const scope = useThoughtScope();
  return useQuery({
    queryKey: ["daylo-thought", scope, "links", id],
    enabled: !!id && !!scope && !id.startsWith("legacy:"),
    queryFn: ({ signal }) => fetchLinkedThoughtTodos(id!, signal),
  });
}

/** 새 변환·실행 취소 이후 실제 서버 날짜·월 요약·활동 및 기록을 다시 조회한다. */
export async function reconcileThoughtQueries(client: QueryClient, dates: readonly string[]) {
  await Promise.all([
    ...Array.from(new Set(dates)).flatMap(date => [
      client.invalidateQueries({ queryKey: dailyLogByDateQueryKey(date), refetchType: "all" }),
      client.invalidateQueries({ queryKey: statsDailyDetailQueryKey(date), refetchType: "all" }),
      client.invalidateQueries({ queryKey: dailyLogsByMonthQueryKey(date.slice(0, 7)), refetchType: "all" }),
    ]),
    client.invalidateQueries({ queryKey: dayloExecutionQueryKey }),
    client.invalidateQueries({ queryKey: ["daylo-thought"] }),
    client.invalidateQueries({ queryKey: ["daylo-page-completion"] }),
  ]);
}
