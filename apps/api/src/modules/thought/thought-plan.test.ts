import { describe, expect, it } from "vitest";
import { isUndoableTodo, planThoughtDate, type ThoughtTarget } from "./thought-plan.js";
import type { TodoItemRecord } from "../daily-log/daily-log.repository.js";

const now = new Date("2026-12-11T03:00:00Z");
const todo = (fields: Partial<TodoItemRecord> = {}): TodoItemRecord => ({
  id: "old-todo", pageId: "p1", content: "장보기", done: false, order: 0, createdAt: now,
  startedAt: null, pausedAt: null, completedAt: null, scheduledStartAt: null, actualFocusSeconds: null,
  deviationSeconds: 0, resumeCount: 0, ...fields,
});
const page = { id: "p1", order: 0, createdAt: now };
const target: ThoughtTarget = { targetDateKey: "2026-12-11", targetPageId: "p1", mode: "current" };
const item = (title: string, scheduledStartAt: Date | null = null) => ({ title, start: 0, end: title.length, dateKey: "2026-12-11", scheduledStartAt });

describe("planThoughtDate", () => {
  it("추천만 있는 신규 항목은 취소할 수 있지만 하위를 적용한 뒤에는 보호한다", () => {
    const plan = planThoughtDate({ pages: [page], todos: [] }, [
      { ...item("여행 준비하기"), suggestBreakdown: true }, item("빨래하기"),
    ], target, target.targetDateKey, now);
    expect(plan.todos.map(row => row.suggestBreakdown)).toEqual([true, false]);
    const [parent] = plan.todos;
    expect(isUndoableTodo(parent, plan.results[0])).toBe(true);
    expect(isUndoableTodo({ ...parent, resumeNote: "공항편 확인" }, plan.results[0])).toBe(false);
    expect(isUndoableTodo({ ...parent, subtasks: [
      { id: "step", title: "숙소 예약하기", done: false, completedAt: null },
    ] }, plan.results[0])).toBe(false);
  });

  it("같은 날짜의 미완료 중복만 제외하고 새로운 페이지까지 만들지 않는다", () => {
    const result = planThoughtDate({ pages: [page], todos: [todo()] }, [item("장보기")], {...target, mode: "new"}, "2026-12-11", now);
    expect(result.pages.map(p => p.id)).toEqual(["p1"]);
    expect(result.todos.map(t => t.id)).toEqual(["old-todo"]);
    expect(result.results[0].status).toBe("duplicate");
  });

  it("완료된 항목과 명시 시간이 다른 항목은 추가 가능하고 기존 집중 상태를 보존한다", () => {
    const old = todo({ done: true, completedAt: now, actualFocusSeconds: 45 });
    const result = planThoughtDate({ pages: [page], todos: [old] }, [item("장보기"), item("장보기", new Date("2026-12-11T05:00:00Z"))], target, "2026-12-11", now);
    expect(result.todos[0]).toMatchObject(old);
    expect(result.results.map(ref => ref.status)).toEqual(["created", "created"]);
    expect(result.todos.slice(1).map(t => [t.pageId, t.done])).toEqual([["p1", false], ["p1", false]]);
  });

  it("새 페이지 모드는 실제 생성이 있을 때만 새 ID를 배정하고 다른 날짜에서도 정책을 적용한다", () => {
    const result = planThoughtDate({ pages: [page], todos: [todo()] }, [{ ...item("책 읽기"), dateKey: "2026-12-12" }], { ...target, mode: "new" }, "2026-12-12", now);
    expect(result.pages).toHaveLength(2);
    expect(result.results[0].pageId).toBe(result.pages[1].id);
    expect(result.results[0].todoId).toBe(result.todos[1].id);
  });

  it("현재 목표 페이지가 도중에 삭제되면 다른 페이지에 임의 추가하지 않는다", () => {
    expect(() => planThoughtDate({ pages: [{ ...page, id: "another" }], todos: [] }, [item("책 읽기")], target, "2026-12-11", now)).toThrow("THOUGHT_TARGET_CHANGED");
  });
});
