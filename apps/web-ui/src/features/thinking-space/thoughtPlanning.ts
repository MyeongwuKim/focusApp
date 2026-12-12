import type { ThoughtChoice, ThoughtDate } from "../../api/thoughtApi";
import { formatDateKey } from "../../utils/holidays";

/** 기기에 남은 선택과 날짜 입력 모두 실제 달력에 존재하는 날짜인지 확인한다. */
export function isPlanDate(value: unknown): value is ThoughtDate {
  if (typeof value !== "string" || value.startsWith("0000") || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(value + "T00:00:00Z");
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

export function isPlanChoice(value: unknown): value is ThoughtChoice {
  return value === "later" || value === "exclude" || isPlanDate(value);
}

/** 한 번에 갱신하는 날짜 수는 서버의 MAX_TARGET_DATES와 일치시킨다. */
export function exceedsDateLimit(choices: (ThoughtChoice | null)[]) {
  return new Set(choices.filter(isPlanDate)).size > 15;
}

export function planLabel(choice: ThoughtChoice | null) {
  if (choice === null) return "";
  if (choice === "later") return "나중에";
  if (choice === "exclude") return "제외";
  const now = new Date();
  const today = formatDateKey(now);
  if (choice === today) return "오늘";
  now.setDate(now.getDate() + 1);
  if (choice === formatDateKey(now)) return "내일";
  return (choice.startsWith(today.slice(0, 4)) ? choice.slice(5) : choice).replaceAll("-", ".");
}
