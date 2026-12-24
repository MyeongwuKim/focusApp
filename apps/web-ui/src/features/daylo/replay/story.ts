import type { ReplayTheme, Track } from "./replayScore";
import type { useReplay, Period } from "./useReplay";

type Summary = ReturnType<typeof useReplay>;
export type Scene = "cover" | "done" | "focus" | "best" | "days" | "end";
export type Chapter = Scene | "highlight" | "peak" | "streak" | "months" | "weeks" | "credits";
export const themes = ["kinetic", "editorial", "swiss", "midnight"] as const;

export const editions = { week: "pulse", month: "archive", year: "rewind" } as const;
export type Edition = typeof editions[Period];

/** 집계 마지막 날이 월말에 닿으면 완성판, 12월에 닿으면 연말판이다. */
export function isFinal(period: Period, end: string) {
  if (period === "year") return end.slice(5, 7) === "12";
  if (period !== "month") return false;
  const [year, month, day] = end.split("-").map(Number);
  return day === new Date(year, month, 0).getDate();
}

/** 기간 안에서는 재방문해도 같은 모션을 보여 준다. */
export function replayVariant(start: string, period: Period) {
  const [year, month, day] = start.split("-").map(Number);
  // UTC 날짜 차이로 주차를 세면 일광절약시간과 연말 경계에서 순번이 끊기지 않는다.
  const ordinal = period === "week" ? Math.floor(Date.UTC(year, month - 1, day) / 604800000)
    : period === "month" ? year * 12 + month : year;
  return ((ordinal % 3 + 3) % 3) as 0 | 1 | 2;
}

/** 연중에는 피아노 전반부를, 연말에 하루만 기록했다면 현악 후반부를 들려준다. */
export function trackFor(theme: ReplayTheme, data: Pick<Summary, "end" | "activeDays">): Track {
  if (theme !== "rewind") return theme;
  if (!isFinal("year", data.end)) return "interlude";
  return data.activeDays <= 1 ? "finale" : "rewind";
}

type Cue = { chapter: Chapter; at: number };

// 각 원곡에서 확인한 강세 위치(초). 다음 장면까지의 간격은 곡마다 다르다.
const scores: Record<Track, [number, Chapter][]> = {
  interlude: [[0,"cover"],[3.39,"days"],[7.15,"months"],[10.88,"highlight"],[15.38,"done"],[18.38,"focus"],[21.39,"end"]],
  finale: [[0,"cover"],[4.06,"months"],[7.54,"highlight"],[10.85,"done"],[14.64,"focus"],[17.59,"credits"],[20.62,"end"]],
  pulse: [[0,"cover"],[3.01,"days"],[5.23,"best"],[8.16,"done"],[11.21,"focus"],[13.67,"highlight"],[16.48,"end"]],
  archive: [[0,"cover"],[4.46,"highlight"],[7.86,"weeks"],[11.93,"days"],[15.37,"focus"],[19.12,"done"],[24.04,"end"]],
  rewind: [[0,"cover"],[4.87,"days"],[9.32,"months"],[15.38,"highlight"],[21.39,"done"],[25.58,"focus"],[29.98,"streak"],[34.08,"best"],[38.64,"credits"],[44.18,"end"]],
  kinetic: [[0, "cover"], [3, "done"], [8, "focus"], [11, "best"], [14, "days"], [16, "highlight"], [20, "end"]],
  editorial: [[0, "cover"], [4.675, "highlight"], [7.285, "done"], [10.005, "focus"], [12.77, "best"], [16.09, "end"]],
  swiss: [[0, "cover"], [3.835, "done"], [9.115, "focus"], [13.91, "days"], [16.46, "best"], [19.21, "end"]],
  midnight: [[0, "cover"], [4.365, "peak"], [6.545, "highlight"], [8.735, "done"], [10.91, "days"], [13.09, "streak"], [17.455, "end"]],
};

/** 빠진 기록은 남은 지표로 대체한다. 대체할 내용이 없으면 앞 장면을 다음 강세까지 유지한다. */
export function timelineFor(data: Summary, period: Period, theme: ReplayTheme): Cue[] {
  const available = new Set<Chapter>(["cover", "days", "end"]);
  if (data.done) available.add("done");
  if (data.seconds) available.add("focus");
  if (data.bestDate && data.activeDays > 1) available.add("best");
  if (data.longest >= 2) available.add("streak");
  if (data.days.filter(day => day.seconds > 0).length > 1) available.add("peak");
  if (period === "year" && data.activeDays > 1) available.add("months");
  if (data.samples.length) available.add("highlight");
  if (theme === "archive") available.add("weeks");
  if (theme === "rewind") {
    available.add("months");
    if (isFinal(period, data.end)) available.add("credits");
  }
  // 월말에는 한 달 중 가장 많이 완료한 날을 마지막 호의 별도 장면으로 넣는다.
  const score = scores[trackFor(theme, data)].slice();
  if (theme === "archive" && isFinal(period, data.end)) {
    score.splice(-1, 0, [21.49, "best"]);
  }
  const plan = score.map(([at, scene]) => {
    const chapter = theme !== "rewind" && available.has("months") && (scene === "days" || (theme === "editorial" && scene === "best"))
      ? "months" : scene;
    return { at, chapter };
  });
  const extra = [...available].filter(key => !plan.some(slot => slot.chapter === key));
  const cues = plan.flatMap(({ at, chapter }) => {
    const key = available.has(chapter) ? chapter : extra.shift();
    return key ? [{ at, chapter: key }] : [];
  });
  // 짧은 기록 때문에 한 장면이 오래 정지하지 않게 남은 장면을 원곡의 강세에 나눠 배치한다.
  if (theme === editions[period] && cues.length < score.length) {
    cues.forEach((cue, i) => {
      cue.at = score[Math.round(i * (score.length - 1) / (cues.length - 1))][0];
    });
  }
  return cues;
}

export function duration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  if (!minutes) return seconds + "초";
  return (minutes >= 60 ? Math.floor(minutes / 60) + "시간 " : "") + minutes % 60 + "분";
}
