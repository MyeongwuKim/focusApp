import { useMemo } from "react";
import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";
import {
  fetchDailyLogByDate,
  fetchDailyLogMemo,
  fetchDailyLogsByMonth,
  fetchDailyLogsWithMemo,
} from "../../api/dailyLogApi";

export const dayloExecutionQueryKey = ["daylo-execution"] as const;
export const dailyLogsByMonthQueryKey = (monthKey: string) => ["daily-logs", monthKey] as const;
export const dailyLogsWithMemoBaseQueryKey = ["daily-logs-with-memo"] as const;
export const dailyLogsWithMemoQueryKey = (input?: {
  limit?: number;
  monthKey?: string | null;
  search?: string | null;
  sortOrder?: "asc" | "desc";
}) => [...dailyLogsWithMemoBaseQueryKey, input ?? {}] as const;
export const dailyLogByDateQueryKey = (dateKey: string) => ["daily-log-by-date", dateKey] as const;
export const dailyLogMemoQueryKey = (dateKey: string) => ["daily-log-memo", dateKey] as const;
export const statsDailyDetailQueryKey = (dateKey: string) => ["stats-daily-detail", dateKey] as const;

type MonthlyLogsQueryOptions = {
  enabled?: boolean;
  staleTime?: number;
  gcTime?: number;
  refetchOnMount?: boolean | "always";
  refetchOnWindowFocus?: boolean;
};

function useDailyLogsByMonthQuery(monthKeys: string[], options?: MonthlyLogsQueryOptions) {
  const enabled = options?.enabled ?? true;
  const dailyLogQueries = useQueries({
    queries: monthKeys.map((monthKey) => ({
      queryKey: dailyLogsByMonthQueryKey(monthKey),
      queryFn: () => fetchDailyLogsByMonth(monthKey),
      staleTime: options?.staleTime ?? 60 * 1000,
      gcTime: options?.gcTime,
      enabled: enabled && Boolean(monthKey),
      refetchOnMount: options?.refetchOnMount,
      refetchOnWindowFocus: options?.refetchOnWindowFocus,
    })),
  });

  const monthlyLogs = useMemo(() => dailyLogQueries.flatMap((query) => query.data ?? []), [dailyLogQueries]);

  return {
    dailyLogQueries,
    monthlyLogs,
  };
}

function useDailyLogByDateQuery(dateKey: string | null, activeView?: boolean) {
  return useQuery({
    queryKey: dailyLogByDateQueryKey(dateKey ?? ""),
    queryFn: () => fetchDailyLogByDate(dateKey as string),
    // 오버레이 뒤에 남은 홈 구독만 쉬었다가 같은 날짜로 돌아와도 다시 조회한다.
    enabled: Boolean(dateKey) && activeView !== false,
    staleTime: activeView === undefined ? 30 * 1000 : 0,
  });
}

function useDailyLogMemoQuery(dateKey: string | null) {
  return useQuery({
    queryKey: dailyLogMemoQueryKey(dateKey ?? ""),
    queryFn: () => fetchDailyLogMemo(dateKey as string),
    enabled: Boolean(dateKey),
    staleTime: 30 * 1000,
  });
}

export function useDailyLogsWithMemoQuery(input?: {
  limit?: number;
  monthKey?: string | null;
  search?: string | null;
  sortOrder?: "asc" | "desc";
}) {
  const limit = input?.limit ?? 30;
  const monthKey = input?.monthKey ?? null;
  const search = input?.search?.trim() || null;
  const sortOrder = input?.sortOrder ?? "desc";

  return useInfiniteQuery({
    queryKey: dailyLogsWithMemoQueryKey({ limit, monthKey, search, sortOrder }),
    queryFn: ({ pageParam }) =>
      fetchDailyLogsWithMemo({
        limit,
        cursorDateKey: pageParam,
        monthKey,
        search,
        sortOrder,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursorDateKey,
    staleTime: 30 * 1000,
  });
}

export function useDailyLogQuery(input?: {
  monthKeys?: string[];
  dateKey?: string | null;
  memoDateKey?: string | null;
  /** 날짜 화면에서만 전달한다. 생략한 위젯·미리보기 등은 기존 캐시 정책을 따른다. */
  activeView?: boolean;
  monthlyLogsOptions?: MonthlyLogsQueryOptions;
}) {
  const monthlyLogsQuery = useDailyLogsByMonthQuery(input?.monthKeys ?? [], input?.monthlyLogsOptions);
  const dailyLogByDate = useDailyLogByDateQuery(input?.dateKey ?? null, input?.activeView);
  const dailyLogMemo = useDailyLogMemoQuery(input?.memoDateKey ?? null);
  return {
    monthlyLogsQuery,
    dailyLogByDateQuery: dailyLogByDate,
    dailyLogMemoQuery: dailyLogMemo,
  };
}
