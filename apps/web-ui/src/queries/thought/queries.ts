import { useInfiniteQuery, useQuery, type QueryClient } from "@tanstack/react-query";
import { fetchLinkedThoughtTodos, fetchThoughtArchive } from "../../api/thoughtApi";
import { getApiSessionScope } from "../../api/graphqlEndpoint";
import { useAuthStore } from "../../stores/useAuthStore";
import { dayloExecutionQueryKey, dailyLogByDateQueryKey, dailyLogsByMonthQueryKey, statsDailyDetailQueryKey } from "../daily-log/queries";

/** 원문과 연결 결과는 API 환경·사용자별 쿼리로 분리해 계정 간 캐시가 공유되지 않게 한다. */
export function useThoughtScope() {
  const userId = useAuthStore((state) => state.user?.id ?? null);
  return userId ? JSON.stringify([getApiSessionScope(), userId]) : null;
}

export function useThoughtArchive(dateKey?: string) {
  const scope = useThoughtScope();
  return useInfiniteQuery({
    queryKey: ["daylo-thought", scope, "archive", dateKey],
    enabled: !!scope,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => fetchThoughtArchive(pageParam, signal, dateKey),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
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
