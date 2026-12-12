import { describe, expect, it } from "vitest";
import { getTodoLabel, pickDueScheduledTodos } from "./notification-batch.utils.js";

describe("현재 할 일 제목을 사용하는 알림", () => {
  it("기존 task 스냅샷이 있더라도 수정한 할 일 제목으로 안내한다", () => {
    const todo = { id: "fixture-todo", done: false, content: "약국 가기", titleSnapshot: "장보기", scheduledStartAt: new Date("2026-12-11T05:00:00Z") };
    expect(getTodoLabel(todo)).toBe("약국 가기");
    expect(pickDueScheduledTodos({ todos: [todo], dateKey: "2026-12-11", now: new Date("2026-12-11T05:00:30Z"), scheduleWindowMs: 60_000 })[0]?.label).toBe("약국 가기");
  });
});
