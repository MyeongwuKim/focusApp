import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { graphql, HttpResponse } from "msw";
import { afterEach, expect, it, vi } from "vitest";
import { useAuthStore, useToastStore } from "../../stores";
import { server } from "../../test/mocks/server";
import { dailyLogByDateQueryKey } from "../../queries/daily-log/queries";
import { useDayloExecution } from "./useDayloExecution";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  useAuthStore.getState().clearAuth();
  useToastStore.getState().clearToasts();
});
const dateKey = "2026-12-13", pageId = "first";
const flow = {
  dateKey, pageId, sessionId: "flow", currentTodoId: "a", currentTitle: "준비하기",
  nextTodoId: "b", nextTitle: "정리하기", version: 2, revision: 5, paused: false, doneCount: 0,
  todoCount: 2, skippedCount: 0,
};
const log = { dateKey, revision: 5, todos: [{ id: "a", done: false }, { id: "b", done: false }] };

function openHome() {
  vi.stubEnv("VITE_API_ORIGIN", "http://localhost:4000");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = renderHook(() => useDayloExecution(true), {
    wrapper: ({children}: {children: ReactNode}) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  return { ...view, client };
}

it("다른 날짜를 보고 있어도 실행 세션의 현재 ID와 버전으로 한 번만 건너뛴다", async () => {
  const calls = vi.fn();
  let current = flow;
  server.use(
    graphql.query("DayloExecution", () => HttpResponse.json({data: {activeFlow: current, activeTimer: null}})),
    graphql.mutation("ControlFlow", ({variables}) => {
      calls(variables.input);
      current = { ...flow, version: 3, currentTodoId: "b", skippedCount: 1 };
      return HttpResponse.json({data:{controlFlow: {flow: current, dailyLog: log, skippedCount:1}}});
    }),
  );
  const { result, client } = openHome();
  await waitFor(() => expect(result.current.flow?.currentTodoId).toBe("a"));
  act(() => {
    void result.current.control("SKIP");
    void result.current.control("SKIP");
  });
  await waitFor(() => expect(result.current.flow?.currentTodoId).toBe("b"));
  expect(calls).toHaveBeenCalledOnce();
  expect(calls).toHaveBeenCalledWith({ sessionId:"flow", version:2, currentTodoId:"a", expectedRevision:5, requestId:expect.any(String), action:"SKIP" });
  expect(client.getQueryData(dailyLogByDateQueryKey(dateKey))).toEqual(log);
});

it("실행 직후 상태 재조회가 끊겨도 확정된 세션을 보존한다", async () => {
  let started = false;
  server.use(
    graphql.query("DayloExecution", () => started ? new HttpResponse(null, {status:503})
      : HttpResponse.json({data:{activeFlow:null, activeTimer:null}})),
    graphql.mutation("StartFlow", () => {
      started = true;
      return HttpResponse.json({data: {startFlow: flow}});
    }),
  );
  const { result } = openHome();
  await waitFor(() => expect(result.current.flow).toBeNull());
  await act(async () => { await result.current.start(dateKey, pageId, 5); });
  await waitFor(() => expect(result.current.flow?.currentTodoId).toBe("a"));
});

it("집중 종료가 늦게 도착해도 다른 로그인 세대의 날짜·브리지·토스트를 바꾸지 않는다", async () => {
  const sent = vi.fn();
  vi.stubGlobal("ReactNativeWebView", { postMessage: sent });
  const timer = { dateKey, todoId: "a", title: "준비하기", paused: false, rest: false };
  server.use(
    graphql.query("DayloExecution", () => HttpResponse.json({data: {activeFlow: null, activeTimer: timer}})),
    graphql.mutation("StopTodoFocus", () => {
      useAuthStore.getState().setAuthToken("synthetic-next-session");
      return HttpResponse.json({data: {stopTodoFocus: {...log, revision: 6, stoppedFocusSeconds: 45}}});
    }),
  );
  const { client, result } = openHome();
  await waitFor(() => expect(result.current.timer).toEqual(timer));
  await act(async () => { expect(await result.current.stopFocus(dateKey, "a", 5)).toBe(false); });
  expect(client.getQueryData(dailyLogByDateQueryKey(dateKey))).toBeUndefined();
  expect(sent).not.toHaveBeenCalled();
  expect(useToastStore.getState().toasts).toHaveLength(0);
});

it("집중 종료 직후 재조회가 실패해도 미완료 항목과 누적 기록을 유지하고 기존 타이머만 내린다", async () => {
  let stopped = false;
  const sent = vi.fn();
  vi.stubGlobal("ReactNativeWebView", { postMessage: sent });
  const timer = { dateKey, todoId: "a", title: "준비하기", paused: true, rest: false };
  server.use(
    graphql.query("DayloExecution", () => stopped ? new HttpResponse(null, {status:503})
      : HttpResponse.json({data:{activeFlow:{...flow, paused:true}, activeTimer: timer}})),
    graphql.mutation("StopTodoFocus", () => {
      stopped = true;
      return HttpResponse.json({data: {stopTodoFocus: {...log, revision: 6, stoppedFocusSeconds: 45}}});
    }),
  );
  const { client, result } = openHome();
  await waitFor(() => expect(result.current.timer).toEqual(timer));
  await act(async () => { await result.current.stopFocus(dateKey, "a", 5); });
  expect(client.getQueryData(dailyLogByDateQueryKey(dateKey))).toEqual({...log, revision:6, stoppedFocusSeconds:45});
  await waitFor(() => expect(result.current.timer).toBeNull());
  expect(result.current.flow).toMatchObject({ paused:true, revision:6 });
  expect(sent).toHaveBeenCalledWith(JSON.stringify({type:"REST_FOCUS_LIVE_ACTIVITY_END",payload:{dateKey,todoId:"a",revision:6}}));
});
