import { z } from "zod";

const chapters = ["cover", "days", "highlight", "best", "done", "focus", "peak", "streak", "months", "weeks", "credits", "end"] as const;
type Chapter = typeof chapters[number];
const dayMs = 86_400_000;
const date = z.iso.date().refine(value => value >= "1000-01-01");
const exclusive = { pulse: "week", archive: "month", rewind: "year" } as const;

/** 날짜별 합계만 허용한다. 할 일 제목이나 메모처럼 허용하지 않은 입력이 있으면 요청 전체를 거절한다. */
export const scriptInput = z.strictObject({
  consent: z.literal(true),
  period: z.enum(["week", "month", "year"]),
  start: date, end: date,
  style: z.enum(["pulse", "archive", "rewind", "kinetic", "editorial", "swiss", "midnight"]),
  tone: z.enum(["plain", "playful", "warm", "chic"]),
  days: z.array(z.strictObject({
    done: z.number().int().min(0).max(100_000),
    seconds: z.number().int().min(0).max(1_000_000),
  })).min(1).max(366),
  slots: z.array(z.strictObject({
    chapter: z.enum(chapters), ms: z.number().int().min(500).max(48_000),
  })).min(2).max(chapters.length),
}).refine(({ period, style, start, end, slots, days }) => {
  if (style in exclusive && exclusive[style as keyof typeof exclusive] !== period) return false;
  if (Date.parse(end) - Date.parse(start) !== (days.length - 1) * dayMs) return false;
  if (!days.some(day => day.done || day.seconds)) return false;
  if (slots[0]?.chapter !== "cover" || slots.at(-1)?.chapter !== "end" ||
    new Set(slots.map(slot => slot.chapter)).size !== slots.length) return false;
  if (period === "week") return new Date(start).getUTCDay() === 1 && days.length <= 7;
  if (period === "month") return start.endsWith("-01") && start.slice(0, 7) === end.slice(0, 7);
  return start.endsWith("-01-01") && start.slice(0, 4) === end.slice(0, 4);
});
export type ScriptInput = z.infer<typeof scriptInput>;

const prizes = [
  ["streak", "꾸준함상"], ["best", "하루 최다 완료상"], ["focus", "몰입상"],
  ["months", "이달의 주인공"], ["done", "완주상"],
] as const;

/** 장면별 근거와 연말판 여부를 서버에서 계산한다. 실제 날짜와 일별 배열은 모델에 전달하지 않는다. */
export function scriptBrief({ period, style, tone, end, days, slots }: ScriptInput) {
  const tomorrow = new Date(Date.parse(end) + dayMs);
  const complete = period === "week" ? days.length === 7 :
    period === "month" ? tomorrow.getUTCDate() === 1 : end.endsWith("-12-31");
  const yearEnd = period === "year" && end.slice(5, 7) === "12";
  let active = 0, done = 0, seconds = 0, best = 0, peak = 0, longest = 0, streak = 0;
  const months = Array<number>(12).fill(0);
  for (const [i, day] of days.entries()) {
    if (day.done || day.seconds) {
      active++;
      longest = Math.max(longest, ++streak);
      if (period === "year") months[new Date(tomorrow.getTime() - (days.length - i) * dayMs).getUTCMonth()]++;
    } else streak = 0;
    done += day.done;
    seconds += day.seconds;
    best = Math.max(best, day.done);
    peak = Math.max(peak, day.seconds);
  }
  const evidence: Record<Chapter, number> = {
    cover: active, days: active, highlight: done, best, done, focus: seconds, peak,
    streak: longest >= 2 ? longest : 0, months: Math.max(...months), weeks: period === "month" ? active : 0,
    credits: yearEnd ? active : 0, end: active,
  };
  const awards = period === "year" && tone === "playful"
    ? prizes.filter(([key]) => evidence[key] && slots.some(slot => slot.chapter === key)).slice(0, 3)
    : [];
  return {
    period, style, tone, complete, yearEnd, activeDays: active, done, seconds, longest,
    slots: slots.filter(slot => evidence[slot.chapter]).map(({ chapter, ms }) => ({
      chapter, ms, evidence: evidence[chapter], award: awards.find(([key]) => key === chapter)?.[1],
      limit: Math.min(chapter === "end" ? 20 : 24, Math.max(6, Math.floor(ms / 155))),
    })),
  };
}
export type ScriptBrief = ReturnType<typeof scriptBrief>;
export type Script = { lines: { chapter: Chapter; text: string }[] };

const candidate = z.strictObject({
  chapter: z.enum(chapters), evidence: z.number().int(), text: z.string().trim().min(2),
});
const blocked = /당신|빛나는 여정|기적|위대한|대단한|무조건|게으|실패|슬럼프|우울|아침|새벽|퇴근|밤|[월화수목금토일]요일|어제|내년|지난[주달]|매일|최초|퍼센트|시간대/;
const countOrDate = /(?:한|두|세|네|다섯|여섯|일|이|삼|사|오|육|칠|팔|구|십|백|천) *(?:개|건|초|시간|분간|일간|연속|배나)|(?:한|두|세|네|다섯|여섯) *번|하루에|이틀|사흘|나흘|[일이삼사오육칠팔구십]월/;
const finished = /끝났|다 끝|마쳤|마무리|마감|막을 내|다음 주|다음 달|올해도 고생|한 해도 고생|마지막 컷|한 해 동안|한 달 동안|한 주 동안|시상식은 여기까지/;

/** 근거 불일치, 중복, 지나친 길이와 종료 시점 오류는 해당 장면만 기본 문구로 돌린다. */
export function readScript(value: unknown, brief: ScriptBrief): Script {
  const { lines } = z.strictObject({ lines: z.array(z.unknown()).max(chapters.length) }).parse(value);
  const used = new Set<string>();
  const result: Script = { lines: [] };
  for (const item of lines) {
    const line = candidate.safeParse(item);
    if (!line.success) continue;
    const { chapter, text, evidence } = line.data;
    const slot = brief.slots.find(s => s.chapter === chapter);
    const normalized = text.replace(/[\s\p{P}]/gu, "");
    if (!slot || slot.evidence !== evidence || text.length > slot.limit ||
      used.has(normalized) || result.lines.some(row => row.chapter === chapter) ||
      !/^[가-힣][가-힣 ,]*[.!?]?$/.test(text) || blocked.test(text) || countOrDate.test(text) ||
      (!brief.yearEnd && text.includes("연말")) ||
      (!brief.done && /완료|해낸|끝낸|해냈|마친|체크/.test(text)) ||
      (!brief.seconds && /집중|몰입|타이머/.test(text)) ||
      (brief.longest < 2 && /연속|꾸준|이어진|끊김/.test(text)) || (!brief.complete && finished.test(text)) ||
      (chapter === "end" && /최다|기록은|[!?]/.test(text)) ||
      prizes.some(([, name]) => text.includes(name))) continue;
    used.add(normalized);
    result.lines.push({ chapter, text });
  }
  if (!result.lines.length) throw new Error("REPLAY_EMPTY");
  return result;
}
