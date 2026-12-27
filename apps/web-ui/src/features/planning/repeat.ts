import { parseDateKey } from "../calendar/utils/date";

export const weekdays = ["일","월","화","수","목","금","토"];
export type RepeatDraft = { content: string; weekdays: number[]; time: string; sourceTodoId?: string };

export function applies(rule: { weekdays: number[]; startDateKey: string; endDateKey?: string | null }, date: string) {
  return date >= rule.startDateKey && (!rule.endDateKey || date <= rule.endDateKey) &&
    rule.weekdays.includes(parseDateKey(date).getDay());
}

/** 명확한 반복 표현만 편집 양식에 채운다. 문장 자체로 일정을 생성하지 않는다. */
export function readRepeat(text: string): RepeatDraft | null {
  const match = text.trim().match(/^(매일|평일|매주\s*([일월화수목금토])요일)\s+(?:(오전|오후)?\s*(\d{1,2})시(?:\s*(\d{1,2})분)?(?:에)?\s+)?(.+)$/);
  if (!match) return null;
  const [, cycle, day, half, h, m, title] = match;
  let hour = Number(h);
  if ((half && (hour < 1 || hour > 12)) || hour > 23 || Number(m) > 59) return null;
  if (half) hour = hour % 12 + (half === "오후" ? 12 : 0);
  return {
    content: title.replace(/\s+(?:추가|등록|설정)해\s*줘[.!]?$/, "").trim(),
    weekdays: day ? [weekdays.indexOf(day)] : cycle === "평일" ? [1,2,3,4,5] : [0,1,2,3,4,5,6],
    time: h ? String(hour).padStart(2,"0") + ":" + (m ?? "00").padStart(2,"0") : "",
  };
}
