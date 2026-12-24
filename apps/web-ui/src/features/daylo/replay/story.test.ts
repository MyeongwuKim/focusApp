import { expect, it } from "vitest";
import { isFinal, replayVariant, timelineFor, trackFor } from "./story";
import { summarizeReplay } from "./useReplay";

it("같은 기간의 모션은 일정하고 다음 달에는 바뀐다", () => {
  expect(replayVariant("2026-12-01", "month")).toBe(0);
  expect(replayVariant("2027-01-01", "month")).toBe(1);
  expect(replayVariant("2025-12-29", "week")).not.toBe(replayVariant("2026-01-05", "week"));
});

it("윤년 2월의 마지막 날부터 완성판을 열고 연말에는 기록량에 따라 전용곡의 길이를 고른다", () => {
  expect(isFinal("month", "2028-02-28")).toBe(false);
  expect(isFinal("month", "2028-02-29")).toBe(true);
  expect(trackFor("rewind", {end:"2026-11-30", activeDays:20})).toBe("interlude");
  expect(trackFor("rewind", {end:"2026-12-01", activeDays:1})).toBe("finale");
  expect(trackFor("rewind", {end:"2026-12-01", activeDays:2})).toBe("rewind");
});

it("집중한 하루만 있어도 완료 기록 없이 연말 크레딧과 월별 활동을 표시한다", () => {
  const data = { ...summarizeReplay([{ dateKey: "2026-02-12", todos: [], stoppedFocusSeconds: 600 }],
    "2026-01-01", "2026-12-01", Date.now()), start: "2026-01-01", end: "2026-12-01",
    error: false, loading: false, retry: () => {} };
  const cues = timelineFor(data, "year", "rewind");
  expect(cues.map(c => c.chapter)).toEqual(["cover", "months", "days", "focus", "credits", "end"]);
  expect(cues.at(-1)!.at).toBeLessThan(24);
});

it("첫 기록과 마지막 기록을 포함하고 중간에 빈 날짜가 있으면 연속 활동을 나눈다", () => {
  const summary = summarizeReplay([1, 2, 4, 5, 6].map(day => ({
    dateKey: "2026-12-0" + day,
    todos: [0, 1, 2, 3].map(n => ({ done: n !== 3, content: day + "-" + n })),
  })), "2026-12-01", "2026-12-06", Date.now());
  expect(summary.longest).toBe(3);
  expect(summary.titles).toHaveLength(12);
  expect(summary.titles[0]).toBe("1-0");
  expect(summary.titles[11]).toBe("6-2");
  expect(summary.titles).not.toContain("1-3");
});

it("완료와 집중 기록이 적어도 빈 장면을 반복하지 않고 원곡의 엔딩에 도달한다", () => {
  const data = { ...summarizeReplay([{ dateKey: "2026-12-01", todos: [{ done: true, actualFocusSeconds: 5400 }] }],
    "2026-12-01", "2026-12-31", Date.now()), start: "2026-12-01", end: "2026-12-31",
    error: false, loading: false, retry: () => {} };
  for (const theme of ["kinetic", "editorial", "swiss", "midnight"] as const) {
    const timeline = timelineFor(data, "month", theme);
    expect(timeline.map(c => c.chapter).sort()).toEqual(["cover", "days", "done", "end", "focus"]);
    expect(timeline[0].at).toBe(0);
    expect(timeline[timeline.length - 1].chapter).toBe("end");
  }
});

it("테마별 첫 장면과 엔딩은 각 원곡의 강세를 따르고 연간에는 월별 회고를 넣는다", () => {
  const data = { ...summarizeReplay(["2026-01-01","2026-01-02"].map(dateKey => ({
    dateKey, todos: [{ done: true, actualFocusSeconds: 1200, content: "달리기" }],
  })), "2026-01-01", "2026-02-01", Date.now()), start: "2026-01-01", end: "2026-02-01",
    error: false, loading: false, retry: () => {} };
  for (const [theme, at, chapter, end] of [
    ["kinetic", 3, "done", 20], ["editorial", 4.675, "highlight", 16.09],
    ["swiss", 3.835, "done", 19.21], ["midnight", 4.365, "peak", 17.455],
  ] as const) {
    const timeline = timelineFor(data, "year", theme);
    expect(timeline[1]).toEqual({ at, chapter });
    expect(timeline.some(c => c.chapter === "months")).toBe(true);
    expect(timeline[timeline.length - 1]).toEqual({ at: end, chapter: "end" });
  }
});
