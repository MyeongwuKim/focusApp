import { useState } from "react";
import { useDailyLogQuery } from "../../../queries/daily-log/queries";
import { useThoughtScope } from "../../../queries/thought/queries";
import { formatDateKey } from "../../../utils/holidays";
import { parseDateKey } from "../../calendar/utils/date";
import { getMonthKeysBetween } from "../../stats/statsDate";
import { dailyFocusSeconds } from "../../stats/useStatsMetrics";

export type Period = "week" | "month" | "year";

type ReplayLog = {
  dateKey: string;
  todos: Array<Parameters<typeof dailyFocusSeconds>[0][number] & { content?: string }>;
  stoppedFocusSeconds?: number;
};

/** 선택일을 포함한 현지 달력의 주·월·연에서 오늘 이후의 기록은 제외한다. */
export function replayRange(anchor: string, period: Period, today: string) {
  const day = parseDateKey(anchor);
  const year = day.getFullYear();
  const month = day.getMonth();
  const monday = day.getDate() - (day.getDay() + 6) % 7;
  const start = new Date(year, period === "year" ? 0 : month, period === "week" ? monday : 1);
  const last = period === "week"
    ? new Date(year, month, monday + 6)
    : new Date(year, period === "year" ? 12 : month + 1, 0);
  const end = new Date(Math.min(last.getTime(), parseDateKey(today).getTime()));
  return { start: formatDateKey(start), end: formatDateKey(end), monthKeys: getMonthKeysBetween(start, end) };
}

/** 활동 기록과 같은 집중 집계를 사용하고, 완료 수가 같으면 먼저 기록한 날을 남긴다. */
export function summarizeReplay(logs: ReplayLog[], start: string, end: string, now: number) {
  const today = formatDateKey(new Date(now));
  const byDate = new Map(logs.map(log => [log.dateKey, log]));
  const days = [];
  const completed: { date: string; title: string }[] = [];
  let streak = 0;
  let longest = 0;
  let streakEnd = "";
  let done = 0;
  let seconds = 0;
  let activeDays = 0;
  let bestDone = 0;
  let bestDate: string | null = null;

  const last = parseDateKey(end);
  for (const day = parseDateKey(start); day <= last; day.setDate(day.getDate() + 1)) {
    const date = formatDateKey(day);
    const log = byDate.get(date);
    const todos = log?.todos ?? [];
    const finished = todos.filter(todo => todo.done);
    const count = finished.length;
    for (const todo of finished) {
      const title = todo.content?.trim();
      if (title) completed.push({ date, title });
    }
    const focus = dailyFocusSeconds(todos, day, date === today, now, log?.stoppedFocusSeconds);
    days.push({ date, done: count, seconds: focus });
    done += count;
    seconds += focus;
    if (count || focus) {
      activeDays++;
      streak++;
      if (streak > longest) {
        longest = streak;
        streakEnd = date;
      }
    } else streak = 0;
    if (count > bestDone) {
      bestDone = count;
      bestDate = date;
    }
  }
  // 긴 기간도 처음과 끝이 함께 보이도록 전체 완료 목록에서 고르게 뽑는다.
  const samples = completed.length <= 12 ? completed : Array.from({ length: 12 }, (_, i) =>
    completed[Math.round(i * (completed.length - 1) / 11)]);
  const titles = samples.map(item => item.title);
  return { days, done, seconds, activeDays, bestDone, bestDate, longest, streakEnd, samples, titles };
}

/** 계정 전환 시 초기화되는 활동 기록 캐시에서 필요한 달만 읽고, 모든 달의 조회가 성공한 뒤 집계한다. */
export function useReplay(anchor: string, period: Period) {
  const scope = useThoughtScope();
  const [now] = useState(() => Date.now());
  const { start, end, monthKeys } = replayRange(anchor, period, formatDateKey(new Date(now)));
  const { monthlyLogsQuery } = useDailyLogQuery({
    monthKeys,
    monthlyLogsOptions: { enabled: !!scope },
  });
  const { dailyLogQueries, monthlyLogs } = monthlyLogsQuery;
  const error = dailyLogQueries.some(query => query.isError);
  const loading = !error && (!scope || dailyLogQueries.some(query => query.isPending));

  /** 연간 조회가 일부 실패해도 성공한 달은 다시 요청하지 않는다. */
  function retry() {
    for (const query of dailyLogQueries) {
      if (query.isError) void query.refetch();
    }
  }

  return { start, end, error, loading, retry,
    ...summarizeReplay(loading || error ? [] : monthlyLogs, start, end, now) };
}
