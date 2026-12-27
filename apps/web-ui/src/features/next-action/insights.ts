import type { DailyLogTodo } from "../../api/dailyLogApi";
import type { DayloHistoryQuery } from "../../graphql/generated";

export type HistoryEntry = DayloHistoryQuery["dayloHistory"][number];
type Candidate = Pick<DailyLogTodo,"id" | "content" | "done" | "startedAt" | "scheduledStartAt" | "targetFocusMinutes">;
const titleKey = (text: string) => text.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
const band = (hour: number) => Math.floor(hour / 6);
const period = ["새벽", "오전", "오후", "저녁"];

/** 같은 제목으로 서로 다른 두 날 이상 기록한 경우만 중앙값과 반복된 완료 시간대를 제시한다. */
function pattern(entries: HistoryEntry[]) {
  const times: number[] = [];
  const timedDays = new Set<string>();
  const days = Array.from({ length: 4 }, () => new Set<string>());
  for (const item of entries) {
    if (!item.completedDateKey) continue;
    if (item.focusMinutes != null && item.focusMinutes > 0) {
      times.push(item.focusMinutes);
      timedDays.add(item.completedDateKey);
    }
    if (item.completedHour != null) days[band(item.completedHour)]?.add(item.completedDateKey);
  }
  times.sort((a, b) => a - b);
  const middle = Math.floor(times.length / 2);
  const minutes = timedDays.size < 2 ? null : Math.round((times[middle] + times[Math.floor((times.length - 1) / 2)]) / 2);
  const largest = Math.max(...days.map(set => set.size));
  const best = largest >= 2 && days.filter(set => set.size === largest).length === 1
    ? days.findIndex(set => set.size === largest) : -1;
  return { minutes, best, period: period[best], count: largest };
}

/** 예약 시각 전이거나 이미 실행 중인 일은 제외한다. 시간이 불명확한 일은 별도로 안내한다. */
export function suggestNow(todos: Candidate[], history: HistoryEntry[], available: number, now: Date) {
  const byTitle = new Map<string, HistoryEntry[]>();
  const moves = new Map<string, number>();
  for (const entry of history) {
    if (entry.done) {
      const key = titleKey(entry.title);
      const list = byTitle.get(key) ?? [];
      list.push(entry);
      byTitle.set(key, list);
    } else moves.set(entry.todoId, entry.carryCount);
  }
  return todos.flatMap(todo => {
    if (todo.done || todo.startedAt || (todo.scheduledStartAt && Date.parse(todo.scheduledStartAt) > now.getTime())) return [];
    const stats = pattern(byTitle.get(titleKey(todo.content)) ?? []);
    const target = (todo.targetFocusMinutes ?? 0) > 0 ? todo.targetFocusMinutes : null;
    const minutes = target ?? stats.minutes;
    if (minutes != null && minutes > available) return [];
    return [{
      todo, target, minutes, stats, carry: moves.get(todo.id) ?? 0,
      current: stats.best === band(now.getHours()),
    }];
  }).sort((a,b) => Number(!!b.minutes) - Number(!!a.minutes) ||
    Number(b.current) - Number(a.current) || b.carry - a.carry);
}

/** 주간 개선 제안은 선택 주의 실제 완료와 미완료만 근거로 삼고 이월 횟수의 집계 기간을 구분한다. */
export function reviewWeek(entries: HistoryEntry[], start: string, end: string) {
  const week = entries.filter(entry => {
    const date = entry.done ? entry.completedDateKey : entry.dateKey;
    return date && date >= start && date <= end;
  });
  const completed = week.filter(entry => entry.done);
  const moved = week.filter(entry => !entry.done && entry.carryCount >= 2)
    .sort((a,b) => b.carryCount - a.carryCount)[0];
  const stats = pattern(completed);
  const suggestion = moved ? "다음 주에는 첫 단계 하나만 정해서 시작해 보세요."
    : stats.period ? "다음 주 " + stats.period + "에 가장 중요한 일 하나를 먼저 해보세요."
    : stats.minutes ? "다음 주 첫 집중은 " + stats.minutes + "분으로 시작해 보세요."
    : null;
  return { completed: completed.length, moved, stats, suggestion };
}

/** 같은 일을 여러 날 마친 시각에서 보통 집중한 시간을 빼서 시작 알림을 제안한다. */
export function reminderTime(history: HistoryEntry[], title: string, earliest: string) {
  const matching = history.filter(item=>item.done && item.completedDateKey && item.completedHour != null &&
    titleKey(item.title) === titleKey(title));
  const stats = pattern(matching);
  if (!stats.period) return null;
  const hours = matching.flatMap(item=>item.completedHour != null && band(item.completedHour) === stats.best ? [item.completedHour] : [])
    .sort((a,b)=>a-b);
  const hour = hours[Math.floor(hours.length/2)];
  const start = Math.max(0,hour*60-(stats.minutes ?? 0));
  const time = [Math.floor(start/60),start%60].map(n=>String(n).padStart(2,"0")).join(":");
  return time < earliest ? null : { time, days:stats.count, period:stats.period };
}
