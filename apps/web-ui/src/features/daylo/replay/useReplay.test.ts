import { expect, it } from "vitest";
import { replayRange, summarizeReplay } from "./useReplay";

it("연도가 바뀌는 일요일도 지난 월요일부터 계산하고 필요한 두 달만 읽는다", () => {
  expect(replayRange("2026-01-04", "week", "2026-05-01")).toEqual({
    start: "2025-12-29", end: "2026-01-04", monthKeys: ["2025-12", "2026-01"],
  });
});

it("진행 중인 기간은 오늘까지만 포함하고 지난 윤년은 366일을 모두 표시한다", () => {
  const today = "2026-02-04";
  for (const period of ["week", "month", "year"] as const) {
    expect(replayRange(today, period, today).end).toBe(today);
  }
  expect(replayRange(today, "year", today).monthKeys).toEqual(["2026-01", "2026-02"]);
  expect(replayRange("2024-02-17", "month", today).end).toBe("2024-02-29");
  const { start, end } = replayRange("2024-06-11", "year", today);
  const summary = summarizeReplay([], start, end, Date.now());
  expect(summary.days).toHaveLength(366);
  expect(summary.bestDate).toBeNull();
  expect(summary.activeDays).toBe(0);
});

it("기간 밖 기록을 빼고 진행 중·중지·완료 집중과 완료한 상위 할 일을 한 번씩 센다", () => {
  const now = new Date(2026, 1, 4, 12).getTime();
  const done = { done: true, actualFocusSeconds: 90 };
  const summary = summarizeReplay([
    { dateKey: "2026-02-01", todos: [done, done] },
    { dateKey: "2026-02-02", todos: [done], stoppedFocusSeconds: 12 },
    { dateKey: "2026-02-03", todos: [done] },
    { dateKey: "2026-02-04", todos: [{ done: false, startedAt: new Date(now - 60000).toISOString(), deviationSeconds: 10 }] },
  ], "2026-02-02", "2026-02-04", now);
  expect(summary).toMatchObject({ activeDays: 3, done: 2, seconds: 242, bestDate: "2026-02-02", bestDone: 1 });
  expect(summary.days[2]).toEqual({ date: "2026-02-04", done: 0, seconds: 50 });
});
