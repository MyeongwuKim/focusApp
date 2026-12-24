import { expect, it } from "vitest";
import { defaultTone, narrate, type Tone } from "./narration";
import { lengths } from "./replayScore";
import { editions, themes, timelineFor, trackFor } from "./story";
import { summarizeReplay, type Period } from "./useReplay";

function summary(start: string, end: string, active = [start, end], focusOnly = false) {
  const logs = active.map((dateKey, index) => ({
    dateKey, todos: focusOnly ? [] : Array.from({ length: index + 1 }, () => ({ done: true, content: "기록 원문" })),
    stoppedFocusSeconds: 300 + index * 120,
  }));
  return { ...summarizeReplay(logs, start, end, Date.now()), start, end, error: false, loading: false, retry: () => {} };
}

function script(start: string, end: string, period: Period, tone: Tone) {
  const data = summary(start, end);
  const theme = editions[period];
  return narrate(data, period, tone, timelineFor(data, period, theme), lengths[trackFor(theme, data)]);
}

it("기간과 분위기에 맞는 첫인사와 마무리를 고르고 실제 장면만 짧게 채운다", () => {
  const greetings = new Set<string>();
  for (const [period, start] of [["week", "2026-12-21"], ["month", "2026-12-01"], ["year", "2026-01-01"]] as const) {
    const data = summary(start, "2026-12-24");
    for (const tone of ["plain", "playful", "warm", "chic"] as const) {
      for (const theme of [editions[period], ...themes]) {
        const cues = timelineFor(data, period, theme);
        const result = narrate(data, period, tone, cues, lengths[trackFor(theme, data)]);
        expect(Object.keys(result)).toEqual(cues.map(cue => cue.chapter));
        expect(JSON.stringify(result)).not.toContain("기록 원문");
        for (const [key, line] of Object.entries(result)) {
          expect(line.text.length).toBeGreaterThan(0);
          expect(line.text.length).toBeLessThanOrEqual(key === "end" ? 20 : 24);
          if (tone !== "playful" || period !== "year") expect(line.award).toBeUndefined();
        }
        greetings.add(result.cover!.text);
      }
    }
  }
  expect(greetings.size).toBe(12);
});

it("일요일과 윤년 월말, 12월과 마지막 날을 구분한다", () => {
  expect(script("2026-12-21", "2026-12-24", "week", "warm").end?.text).toContain("남은 한 주");
  expect(script("2026-12-21", "2026-12-27", "week", "warm").end?.text).toContain("수고");
  expect(script("2028-02-01", "2028-02-28", "month", "plain").end?.text).toContain("중간");
  expect(script("2028-02-01", "2028-02-29", "month", "plain").end?.text).toContain("마칩니다");
  expect(script("2026-01-01", "2026-11-30", "year", "warm").end?.text).not.toContain("고생");
  expect(script("2026-01-01", "2026-12-24", "year", "warm").end?.text).toContain("고생");
  expect(script("2026-01-01", "2026-12-24", "year", "plain").end?.text).not.toContain("마칩니다");
  expect(script("2026-01-01", "2026-12-31", "year", "plain").end?.text).toContain("마칩니다");
});

it("연간 시상은 실제 장면 중 높은 우선순위 세 개만 고른다", () => {
  const data = summary("2026-01-01", "2026-12-24", ["2026-01-01", "2026-01-02", "2026-09-11"]);
  const cues = timelineFor(data, "year", "rewind");
  const result = narrate(data, "year", "playful", cues, 48);
  expect(result.best?.award).toBe("하루 최다 완료상");
  expect(result.focus?.award).toBe("몰입상");
  expect(result.streak?.award).toBe("꾸준함상");
  expect(result.months?.award).toBeUndefined();
  expect(result.done?.award).toBeUndefined();
});

it("집중 기록 하루만 있을 때 완료상이나 꾸준함상을 만들지 않는다", () => {
  const data = summary("2026-01-01", "2026-12-24", ["2026-12-04"], true);
  const result = narrate(data, "year", "playful", timelineFor(data, "year", "rewind"), 24);
  expect(result.days?.text).toContain("12월 4일");
  expect(result.focus?.award).toBe("몰입상");
  expect(result.streak).toBeUndefined();
  expect(result.done).toBeUndefined();
  expect(result.best).toBeUndefined();
});

it("표지마다 어울리는 말투를 추천한다", () => {
  expect(defaultTone("pulse")).toBe("playful");
  expect(defaultTone("archive")).toBe("plain");
  expect(defaultTone("rewind")).toBe("warm");
  expect(defaultTone("swiss")).toBe("chic");
});

it("유쾌한 주간 별명은 여러 일을 마친 단독 최다 요일에만 붙인다", () => {
  const full = script("2026-12-21", "2026-12-23", "week", "playful");
  expect(full.best?.text).toBe("수요일 해결사 등장!");
  const sparse = summary("2026-12-21", "2026-12-23", ["2026-12-23"]);
  const cues = timelineFor(sparse, "week", "pulse");
  expect(narrate(sparse, "week", "playful", cues, 20).best).toBeUndefined();
});
