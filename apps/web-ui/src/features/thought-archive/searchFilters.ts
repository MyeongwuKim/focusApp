import type { SearchConditions } from "../../api/thoughtApi";
import type { DayloSearchFilter } from "../../graphql/generated";
import { formatDateKey } from "../../utils/holidays";
import { shiftDateKey } from "../calendar/utils/date";

export const kinds = {
  all: "모든 기록", THOUGHT: "생각 원문", TODO: "모든 할 일",
  OPEN: "미완료 할 일", DONE: "완료한 할 일", LATER: "나중에",
} satisfies Record<DayloSearchFilter | "all", string>;
export const periods = { all: "전체 기간", week: "최근 7일", recent: "최근 30일", month: "이번 달" };
export type SearchFilters = { kind: keyof typeof kinds; period: keyof typeof periods };
export const defaults: SearchFilters = { kind: "all", period: "all" };

/** 최근 기간은 현지의 오늘까지 포함하고 이번 달에는 앞으로 예정된 할 일도 포함한다. */
export function searchConditions({ kind, period }: SearchFilters, now: Date): SearchConditions {
  const filter = kind === "all" ? undefined : kind;
  if (period === "all") return { filter };
  if (period === "month") {
    const from = formatDateKey(new Date(now.getFullYear(), now.getMonth(), 1));
    const through = formatDateKey(new Date(now.getFullYear(), now.getMonth() + 1, 0));
    return { filter, from, through };
  }
  const through = formatDateKey(now);
  return { filter, from: shiftDateKey(through, period === "week" ? -6 : -29), through };
}
