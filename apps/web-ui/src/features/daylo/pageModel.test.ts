import { describe, expect, it } from "vitest";
import type { DailyLogPayload, DailyLogTodo } from "../../api/dailyLogApi";
import { nextIncompletePage, projectDayloPages, resolveDayloPage, VIRTUAL_PAGE_ID } from "./pageModel";

const todo = (id: string, pageId: string | null, done: boolean, order: number): DailyLogTodo => ({ id, pageId, done, order, content: id, taskId: null, titleSnapshot: null, startedAt: null, scheduledStartAt: null, targetFocusMinutes: null, pausedAt: null, completedAt: null, deviationSeconds: 0, resumeCount: 0, actualFocusSeconds: null, muteReminderDateKey: null });
const log = (todos: DailyLogTodo[], pageIds?: string[]): DailyLogPayload => ({ dateKey: "2026-12-11", memo: null, restAccumulatedSeconds: 0, restStartedAt: null, todos, pages: pageIds?.map((id, order) => ({ id, order, createdAt: "", todoCount: 0, doneCount: 0 })) });

describe("Daylo page projection", () => {
  it("keeps an empty or legacy day on a non-persisted first page", () => {
    expect(projectDayloPages(null)).toEqual([{ id: VIRTUAL_PAGE_ID, todoIds: [] }]);
    expect(projectDayloPages(log([todo("a", null, false, 1), todo("b", null, false, 0)]))).toEqual([{ id: VIRTUAL_PAGE_ID, todoIds: ["b", "a"] }]);
  });
  it("respects membership even if flat order is interleaved", () => {
    expect(projectDayloPages(log([todo("x", "p2", false, 0), todo("y", "p1", true, 2)], ["p1", "p2"]))).toEqual([{ id: "p1", todoIds: ["y"] }, { id: "p2", todoIds: ["x"] }]);
  });
  it("resolves a legacy todoId deep link to its real page and uses valid explicit page selection", () => {
    const source = log([todo("a", "first", false, 0), todo("b", "second", false, 1)], ["first", "second"]);
    expect(resolveDayloPage(source, "?todoId=b").page.id).toBe("second");
    expect(resolveDayloPage(source, "?page=first&todoId=b").page.id).toBe("first");
    expect(resolveDayloPage(source, "?page=deleted&todoId=b").page.id).toBe("second");
  });
  it("advances only after confirmed full completion and not to empty pages", () => {
    expect(nextIncompletePage(log([todo("x", "p1", true, 0), todo("y", "p3", false, 1)], ["p1", "p2", "p3"]), "p1")).toBe("p3");
    expect(nextIncompletePage(log([todo("x", "p1", false, 0), todo("y", "p3", false, 1)], ["p1", "p2", "p3"]), "p1")).toBeNull();
  });
});
