import { expect, it } from "vitest";
import { resolveDateTaskStatus } from "./dateTaskStatus";

it("자정 후에도 진행·일시정지한 집중은 원래 날짜에서 조작하고 시작 전 항목만 기한 경과로 본다", () => {
  const started = Date.parse("2026-12-12T23:59:00+09:00");
  const paused = "2026-12-13T00:02:00+09:00";
  expect(resolveDateTaskStatus({ done: false, pausedAt: null }, started, true)).toBe("in_progress");
  expect(resolveDateTaskStatus({ done: false, pausedAt: paused }, started, true)).toBe("paused");
  expect(resolveDateTaskStatus({ done: true, pausedAt: null }, started, true)).toBe("done");
  expect(resolveDateTaskStatus({ done: false, pausedAt: null }, null, true)).toBe("overdue");
  expect(resolveDateTaskStatus({ done: false, pausedAt: null }, null, false)).toBe("todo");
});
