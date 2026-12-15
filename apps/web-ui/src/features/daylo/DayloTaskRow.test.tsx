import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { DailyLogTodo } from "../../api/dailyLogApi";
import { DayloTaskRow } from "./DayloTaskRow";

const todo: DailyLogTodo = {
  content: "여행 준비", id: "trip", done: false, order: 0, taskId: null, titleSnapshot: null,
  startedAt: null, pausedAt: null, deviationSeconds: 0, targetFocusMinutes: null, completedAt: null,
  scheduledStartAt: null, actualFocusSeconds: null, resumeCount: 0, muteReminderDateKey: null,
};
const row = {
  item: { id: todo.id, label: todo.content, status: "todo" as const, startedAt: null, completedAt: null,
    scheduledStartAt: null, targetFocusMinutes: null, completedDurationMs: null, accumulatedMs: 0 },
  disabled: false, sortable: true, canFocus: true, onFocus: vi.fn(), onSelect: vi.fn(),
  onCheck: vi.fn(), onMenu: vi.fn(), onSubtask: vi.fn(), onBreakdown: vi.fn(), expanded: false,
  onExpand: vi.fn(),
};

it("추천된 미완료 항목에만 단축 동작을 표시하고 하위 체크는 상위 완료와 분리한다", () => {
  const { rerender } = render(<DayloTaskRow {...row} todo={todo} />);
  expect(screen.queryByLabelText("여행 준비 작게 나누기")).toBeNull();
  const suggested = { ...todo, suggestBreakdown: true };
  rerender(<DayloTaskRow {...row} todo={suggested} />);
  fireEvent.click(screen.getByLabelText("여행 준비 작게 나누기"));
  expect(row.onBreakdown).toHaveBeenCalledOnce();
  const saved = { ...suggested, subtasks: [{ id: "train", title: "기차 예매", done: false, completedAt: null }] };
  rerender(<DayloTaskRow {...row} todo={saved} />);
  expect(screen.queryByLabelText("여행 준비 작게 나누기")).toBeNull();
  expect(screen.queryByText("기차 예매")).toBeNull();
  fireEvent.click(screen.getByLabelText("여행 준비 하위 할 일 0/1 펼치기"));
  expect(row.onExpand).toHaveBeenCalledOnce();
  rerender(<DayloTaskRow {...row} todo={saved} expanded />);
  fireEvent.click(screen.getByRole("checkbox", { name: "기차 예매 완료" }));
  expect(row.onSubtask).toHaveBeenCalledWith("train", true);
  expect(row.onCheck).not.toHaveBeenCalled();
});

it("페이지 실행의 현재 행에서만 건너뛰기를 제공하고 체크와 구분한다", () => {
  const skip = vi.fn();
  const { rerender } = render(<DayloTaskRow {...row} todo={{...todo, suggestBreakdown:true}} onSkip={skip} />);
  expect(screen.getByText("현재")).toBeVisible();
  expect(screen.queryByLabelText("여행 준비 작게 나누기")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "건너뛰기" }));
  expect(skip).toHaveBeenCalledOnce();
  expect(row.onCheck).not.toHaveBeenCalled();
  rerender(<DayloTaskRow {...row} todo={todo} />);
  expect(screen.queryByText("건너뛰기")).toBeNull();
});
