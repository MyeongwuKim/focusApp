import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ThoughtSuggestion } from "./ThoughtSuggestion";

const reflection = {
  id: "first", sourceText: "언젠가 영어를 다시 배우고 싶다.", dateKey: "2026-12-03",
  days: 3, title: "영어 단어 10개 읽기",
};

function mount(scope = "one", today = false, id = reflection.id) {
  const onAdd = vi.fn();
  const result = render(<ThoughtSuggestion scope={scope} reflection={{ ...reflection, id }}
    dateKey="2026-12-31" today={today} disabled={false} onAdd={onAdd} />);
  return { ...result, onAdd };
}

afterEach(() => sessionStorage.clear());

it("지난 생각과 반복 일수를 근거로 보여주고 선택한 경우에만 연도를 넘긴 다음 날짜로 보낸다", () => {
  const { onAdd } = mount();
  expect(screen.getByText(/언젠가 영어/)).toBeVisible();
  expect(screen.getByText(/3일/)).toBeVisible();
  expect(screen.getByText(reflection.title)).toBeVisible();
  expect(onAdd).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /01\.01에 추가/ }));
  expect(onAdd).toHaveBeenCalledWith({ thoughtSuggestionId: "first", targetDateKey: "2027-01-01", todoIds: [] });
});

it("건너뛰면 해당 계정과 제안만 숨기고 실제 생각이나 제목은 저장하지 않는다", () => {
  const first = mount("one", true);
  expect(screen.getByRole("button", { name: "내일에 추가" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "이번엔 건너뛰기" }));
  expect(first.onAdd).not.toHaveBeenCalled();
  expect(JSON.stringify(sessionStorage)).not.toContain("영어");
  first.unmount();
  const skipped = mount();
  expect(screen.queryByText("지난 생각에서")).toBeNull();
  skipped.unmount();
  const other = mount("two");
  expect(screen.getByText("지난 생각에서")).toBeVisible();
  other.unmount();
  mount("one", false, "new");
  expect(screen.getByText("지난 생각에서")).toBeVisible();
});
