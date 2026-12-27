import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { graphql, HttpResponse } from "msw";
import { afterEach, expect, it, vi } from "vitest";
import { server } from "../../test/mocks/server";
import { CarryForm } from "./CarryForm";

afterEach(() => vi.unstubAllEnvs());

if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
}

it("진행·일시정지는 제외하고 선택한 항목만 다음 날의 지정 페이지에 명시적으로 이월한다", async () => {
  vi.stubEnv("VITE_API_ORIGIN", "http://localhost:4000");
  server.use(graphql.query("DailyLogByDate", ({ variables }) => HttpResponse.json({
    data: { dailyLog: { dateKey: variables.dateKey, pages: [{ id: "second", order: 1 }, { id: "first", order: 0 }], todos: [] } },
  })));
  const submit = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const items = ["운동", "청소", "독서", "집중", "정지"].map((content, index) => ({
    id: String(index), content, done: index === 2, startedAt: index === 3 ? "2026-12-31T03:00:00Z" : null,
    pausedAt: index === 4 ? "2026-12-31T04:00:00Z" : null,
  }));
  render(<QueryClientProvider client={client}>
    <CarryForm dateKey="2026-12-31" todos={items} disabled={false} onCarry={submit} />
  </QueryClientProvider>);
  expect(screen.queryByText("독서")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "다음 날로 넘기기" }));
  const sheet = within(screen.getByRole("dialog", { name: "남은 할 일" }));
  expect(sheet.getByRole("button", { name: "0개 넘기기" })).toBeDisabled();
  fireEvent.click(sheet.getByRole("button", { name: "전체 선택" }));
  expect((screen.getByLabelText("이월 날짜") as HTMLButtonElement).value).toBe("2027-01-01");
  expect(sheet.getAllByRole("checkbox", { checked: true })).toHaveLength(2);
  fireEvent.click(sheet.getByText("청소"));
  await waitFor(() => expect(screen.getByRole("option", { name: "02 페이지" })).toBeTruthy());
  expect(screen.getByLabelText("추가할 페이지")).toHaveValue("");
  fireEvent.change(screen.getByLabelText("추가할 페이지"), { target: { value: "second" } });
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "1개 넘기기" }));
  expect(submit).toHaveBeenCalledWith({ targetDateKey: "2027-01-01", targetPageId: "second", todoIds: ["0"] });
});

it("본문에서 고른 항목을 유지하고 다른 날짜를 지정하면 새 페이지를 기본으로 제안한다", async () => {
  vi.stubEnv("VITE_API_ORIGIN", "http://localhost:4000");
  server.use(graphql.query("DailyLogByDate", ({ variables }) => HttpResponse.json({
    data: { dailyLog: variables.dateKey === "2027-01-01"
      ? { dateKey: variables.dateKey, pages: [{ id: "first", order: 0 }], todos: [] }
      : null },
  })));
  const submit = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>
    <CarryForm dateKey="2026-12-31" disabled={false} onCarry={submit}
      todos={[{ id: "a", content: "독서", startedAt: null, pausedAt: null, done: false }]} />
  </QueryClientProvider>);
  fireEvent.click(screen.getByRole("checkbox", { name: "독서" }));
  fireEvent.click(screen.getByRole("button", { name: "다음 날로 넘기기" }));
  const sheet = within(screen.getByRole("dialog", { name: "남은 할 일" }));
  expect(sheet.getByRole("checkbox", { name: "독서" })).toBeChecked();
  fireEvent.change(await sheet.findByLabelText("추가할 페이지"), { target: { value: "first" } });
  fireEvent.click(sheet.getByLabelText("이월 날짜"));
  fireEvent.click(screen.getByLabelText("2027-01-04"));
  fireEvent.click(screen.getByText("1월 4일 적용"));
  await waitFor(() => expect(sheet.getByRole("button", { name: "1개 넘기기" })).toBeEnabled());
  expect(sheet.queryByLabelText("추가할 페이지")).toBeNull();
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(sheet.getByRole("button", { name: "1개 넘기기" }));
  expect(submit).toHaveBeenCalledWith({ targetDateKey: "2027-01-04", targetPageId: null, todoIds: ["a"] });
});
