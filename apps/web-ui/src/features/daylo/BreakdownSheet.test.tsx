import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { graphql, HttpResponse } from "msw";
import { afterEach, expect, it, vi } from "vitest";
import { server } from "../../test/mocks/server";
import { dailyLogByDateQueryKey } from "../../queries/daily-log/queries";
import { BreakdownSheet } from "./BreakdownSheet";

const dateKey = "2026-12-14";
const todo = { id: "trip", content: "여행 준비하기" };
afterEach(() => vi.unstubAllEnvs());

function openSheet() {
  vi.stubEnv("VITE_API_ORIGIN", "http://localhost:4000");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const saved = vi.fn();
  const view = render(<QueryClientProvider client={client}>
    <BreakdownSheet dateKey={dateKey} revision={4} todo={todo} onClose={vi.fn()} onSaved={saved} />
  </QueryClientProvider>);
  return { saved, client, ...view };
}

it("제목 전송을 직접 요청한 뒤 선택·수정한 것만 적용하고 저장 응답으로 날짜를 갱신한다", async () => {
  const suggestions = vi.fn(), apply = vi.fn();
  const log = { dateKey, revision: 5, todos: [{ ...todo, subtasks: [{ title: "지도 보기" }] }] };
  server.use(
    graphql.mutation("SuggestTodoBreakdown", ({variables}) => {
      suggestions(variables.input);
      return HttpResponse.json({data: {suggestTodoBreakdown: ["경로 확인", "기차 예매"]}});
    }),
    graphql.mutation("ApplyTodoBreakdown", ({variables}) => {
      apply(variables.input);
      return HttpResponse.json({data: {applyTodoBreakdown: log}});
    }),
  );
  const { client, saved } = openSheet();
  expect(suggestions).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("AI로 나누기"));
  fireEvent.change(await screen.findByLabelText("하위 할 일 1"), {target:{value:"지도 보기"}});
  expect(suggestions).toHaveBeenCalledWith({dateKey, todoId: "trip", expectedRevision:4, requestId: expect.any(String)});
  fireEvent.click(screen.getByLabelText("하위 할 일 2 선택"));
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("선택한 1개 적용"));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(apply).toHaveBeenCalledWith({dateKey, todoId:"trip", expectedRevision:4, requestId:expect.any(String), titles:["지도 보기"]});
  expect(client.getQueryData(dailyLogByDateQueryKey(dateKey))).toEqual(log);
});

it("저장 응답이 유실되면 같은 ID와 revision으로 한 번 더 확인한다", async () => {
  const attempts: unknown[] = [];
  server.use(
    graphql.mutation("SuggestTodoBreakdown", () => HttpResponse.json({data: {suggestTodoBreakdown: ["경로 확인"]}})),
    graphql.mutation("ApplyTodoBreakdown", ({variables}) => {
      attempts.push(variables.input);
      if (attempts.length === 1) return new HttpResponse(null, {status: 504});
      return HttpResponse.json({data: {applyTodoBreakdown: { dateKey, revision: 5, todos: [todo] }}});
    }),
  );
  const { saved } = openSheet();
  fireEvent.click(screen.getByText("AI로 나누기"));
  fireEvent.click(await screen.findByText("선택한 1개 적용"));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
});

it("재생성 실패·빈 결과에도 선택과 편집을 보존하고 중복·공백 적용을 막는다", async () => {
  const ids: string[] = [];
  server.use(graphql.mutation("SuggestTodoBreakdown", ({variables}) => {
    ids.push(variables.input.requestId);
    if (ids.length === 2) return new HttpResponse(null, {status: 503});
    return HttpResponse.json({data:{suggestTodoBreakdown: ids.length === 1 ? ["경로", "예매"] : []}});
  }));
  openSheet();
  fireEvent.click(screen.getByText("AI로 나누기"));
  const input = await screen.findByLabelText("하위 할 일 1");
  for (const duplicate of [" ", "예매", "여행   준비하기"]) {
    fireEvent.change(input, { target: { value: duplicate } });
    expect(screen.getByText("선택한 2개 적용")).toBeDisabled();
  }
  fireEvent.change(input, {target: {value:"시간표 보기"}});
  fireEvent.click(screen.getByLabelText("하위 할 일 2 선택"));
  fireEvent.click(screen.getByText("다시 만들기"));
  await screen.findByRole("alert");
  expect(input).toHaveValue("시간표 보기");
  fireEvent.click(screen.getByText("다시 만들기"));
  await screen.findByText("더 나눌 단계가 없어요.");
  expect(input).toHaveValue("시간표 보기");
  expect(screen.getByText("선택한 1개 적용")).toBeEnabled();
  expect(ids[0]).not.toEqual(ids[1]);
  expect(ids[1]).toEqual(ids[2]);
});

it("응답을 두 번 잃은 뒤 재조회에 저장된 항목이 있어도 원래 요청으로 저장 결과를 확인한다", async () => {
  const attempts: unknown[] = [];
  const updated = { ...todo, subtasks: [{ id: "saved", title: "경로 확인", done: false, completedAt: null }] };
  server.use(
    graphql.mutation("SuggestTodoBreakdown", () => HttpResponse.json({data: {suggestTodoBreakdown: ["경로 확인"]}})),
    graphql.mutation("ApplyTodoBreakdown", ({variables}) => {
      attempts.push(variables.input);
      if (attempts.length < 3) return new HttpResponse(null, {status: 504});
      return HttpResponse.json({data: {applyTodoBreakdown: { dateKey, revision: 6, todos: [updated] }}});
    }),
  );
  const { saved, rerender, client } = openSheet();
  fireEvent.click(screen.getByText("AI로 나누기"));
  fireEvent.click(await screen.findByText("선택한 1개 적용"));
  await screen.findByRole("alert");
  rerender(<QueryClientProvider client={client}>
    <BreakdownSheet dateKey={dateKey} revision={6} todo={updated} onClose={vi.fn()} onSaved={saved} />
  </QueryClientProvider>);
  fireEvent.click(screen.getByText("저장 확인"));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(attempts).toHaveLength(3);
  expect(attempts[2]).toEqual(attempts[0]);
});
