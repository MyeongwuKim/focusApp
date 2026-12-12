import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { graphql, HttpResponse } from "msw";
import { server } from "../../test/mocks/server";
import { formatDateKey } from "../../utils/holidays";
import { PlanPage } from "./PlanPage";

if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
}
afterEach(() => vi.unstubAllEnvs());

const when = formatDateKey(new Date()) === "2026-12-31" ? "내일" : "다음 날";
function mount() {
  vi.stubEnv("VITE_API_ORIGIN", "http://localhost:4000");
  server.use(graphql.query("DailyLogByDate", ({ variables }) => HttpResponse.json({
    data: { dailyLog: { dateKey: variables.dateKey, pages: [{ id: "p1", order: 0 }], todos: [{ content: "자료 정리", done: false }] } },
  })));
  const onCarry = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>
    <PlanPage dateKey="2026-12-31" todos={[{ id: "book", content: "책 읽기", scheduledStartAt: null }, { id: "doc", content: "서류 준비", scheduledStartAt: null }]}
      suggestions={[{ id: "a", todoId: "doc", title: "서명" }, { id: "b", todoId: "doc", title: "제출" }]}
      onCarry={onCarry} onClose={vi.fn()} disabled={false} error={false} />
  </QueryClientProvider>);
  return onCarry;
}

it("원본과 파생 추천을 동시에 선택할 수 없고 미리보기에서 확정한 항목만 다음 날에 추가한다", async () => {
  const submit = mount();
  expect(screen.getByRole("button", { name: `0개 ${when}에 추가하기` })).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox", { name: "서명" }));
  expect(screen.getByRole("checkbox", { name: "서류 준비" })).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox", { name: "책 읽기" }));
  fireEvent.click(screen.getByRole("button", { name: `2개 ${when}에 추가하기` }));
  expect(screen.getByRole("dialog", { name: "추가할 할 일 미리보기" })).toBeVisible();
  expect(screen.queryByText("제출")).toBeNull();
  expect(submit).not.toHaveBeenCalled();
  fireEvent.change(await screen.findByLabelText("추가할 페이지"), { target: { value: "p1" } });
  await waitFor(() => expect(screen.getByRole("button", { name: "추가하기" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "추가하기" }));
  expect(submit).toHaveBeenCalledWith({ targetDateKey: "2027-01-01", targetPageId: "p1",
    todoIds: ["book"], suggestions: [{ id: "a", title: "서명" }] });
});

it("추천을 제외하거나 수정한 뒤 도착일의 미완료와 겹치면 추가를 막고 선택과 수정 내용을 유지한다", async () => {
  const submit = mount();
  fireEvent.click(screen.getByRole("checkbox", { name: "서류 준비" }));
  expect(screen.getByRole("checkbox", { name: "제출" })).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox", { name: "서류 준비" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "제출" }));
  fireEvent.click(screen.getByRole("button", { name: "제출 제외" }));
  expect(screen.getByRole("button", { name: `0개 ${when}에 추가하기` })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "서명 제목 수정" }));
  fireEvent.change(screen.getByLabelText("추천 제목"), { target: { value: "  " } });
  expect(screen.getByRole("button", { name: "수정 완료" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("추천 제목"), { target: { value: " 자료  정리 " } });
  fireEvent.click(screen.getByRole("button", { name: "수정 완료" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "자료 정리" }));
  fireEvent.click(screen.getByRole("button", { name: `1개 ${when}에 추가하기` }));
  expect(await screen.findByRole("alert")).toHaveTextContent("겹쳐요");
  expect(screen.getByRole("button", { name: "추가하기" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "미리보기 닫기" }));
  expect(screen.getByRole("checkbox", { name: "자료 정리" })).toBeChecked();
  expect(submit).not.toHaveBeenCalled();
});
