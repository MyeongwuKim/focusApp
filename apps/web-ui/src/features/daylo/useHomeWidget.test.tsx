import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { graphql, HttpResponse } from "msw";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { server } from "../../test/mocks/server";
import { queryClient } from "../../queryClient";
import { dailyLogByDateQueryKey } from "../../queries/daily-log";
import { useAuthStore } from "../../stores/useAuthStore";
import { markFlowLiveActivityReady, syncNativeAuthState } from "../../utils/nativeBridge";
import { formatDateKey } from "../../utils/holidays";
import { ActivityPrivacy } from "../settings/components/ActivityPrivacy";
import { clearDeletedActivityPreference } from "../settings/activityPreference";
import { useHomeWidget } from "./useHomeWidget";

const sync = vi.fn();
const today = () => formatDateKey(new Date());
const log = () => ({
  dateKey: today(), revision: 3, memo: "비공개 메모",
  pages: [{ id: "p2", order: 1 }, { id: "p1", order: 0 }],
  todos: [
    { id: "c", pageId: "p2", order: 0, content: "장보기", done: false },
    { id: "b", pageId: "p1", order: 1, content: "정리하기", done: false },
    { id: "a", pageId: "p1", order: 0, content: "걷기", done: false, subtasks: [{title:"준비하기"}] },
  ],
});

function Settings() {
  useHomeWidget(true);
  return <ActivityPrivacy />;
}

function open() {
  render(<QueryClientProvider client={queryClient}><Settings /></QueryClientProvider>);
}

beforeEach(() => {
  vi.stubEnv("VITE_API_ORIGIN", "http://localhost:4000");
  useAuthStore.setState({ token: "mock", user: { id: "owner", email: "owner@example.invalid" } });
  vi.stubGlobal("ReactNativeWebView", {postMessage(raw: string) {
    const {type,payload} = JSON.parse(raw);
    if (type === "REST_HOME_WIDGET_SYNC") sync(payload);
  }});
  server.use(graphql.query("DailyLogByDate", () => HttpResponse.json({ data:{dailyLog:log()} })));
});
afterEach(() => {
  syncNativeAuthState({ loggedIn:false, token:null, apiOrigin:"" });
  useAuthStore.getState().clearAuth();
  localStorage.clear();
  sync.mockReset();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("구 앱에는 스위치를 숨기고 지원 앱에는 기본 숨김과 오늘 상위 항목만 페이지 순서로 전달한다", async () => {
  markFlowLiveActivityReady("owner");
  open();
  expect(screen.queryByRole("switch", { name: /홈 화면 위젯/ })).toBeNull();
  expect(sync).not.toHaveBeenCalled();
  act(() => markFlowLiveActivityReady("owner", true));
  await waitFor(() => expect(sync).toHaveBeenLastCalledWith({
    ownerId: "owner", showTitles:false, day: {dateKey:today(), revision:3, todos:[
      {id:"a",pageId:"p1",content:"",done:false},
      {id:"b",pageId:"p1",content:"",done:false},
      {id:"c",pageId:"p2",content:"",done:false},
    ]},
  }));
  fireEvent.click(screen.getByRole("switch", { name: /홈 화면 위젯/ }));
  expect(screen.getByRole("switch", {name:/잠금화면/})).toHaveAttribute("aria-checked","false");
  expect(sync.mock.lastCall![0].day.todos.map((item:{content:string}) => item.content)).toEqual(["걷기", "정리하기", ""]);
  const updated = log();
  updated.revision++;
  updated.todos[2].done = true;
  act(() => { queryClient.setQueryData(dailyLogByDateQueryKey(today()),updated); });
  await waitFor(() => expect(sync.mock.lastCall![0].day.todos.map((item:{content:string}) => item.content)).toEqual(["", "정리하기", "장보기"]));
  clearDeletedActivityPreference();
  act(() => markFlowLiveActivityReady("owner", true));
  expect(screen.getByRole("switch",{name:/홈 화면 위젯/})).toHaveAttribute("aria-checked","false");
});

it("자정에 전부 완료한 일지와 다음 날 빈 일지를 구분한다", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 10, 1, 23, 59, 59));
  const daily = log();
  daily.todos.forEach(todo => { todo.done = true; });
  queryClient.setQueryData(dailyLogByDateQueryKey(today()), daily);
  queryClient.setQueryData(dailyLogByDateQueryKey("2026-11-02"), null);
  markFlowLiveActivityReady("owner", true);
  open();
  expect(sync.mock.lastCall![0].day.todos).toHaveLength(3);
  expect(sync.mock.lastCall![0].day.todos.every((todo: { done: boolean }) => todo.done)).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(1100));
  expect(sync.mock.lastCall![0].day).toEqual({ dateKey: "2026-11-02", revision: 0, todos: [] });
});

it("조회 실패를 빈 날로 바꾸지 않고 다른 계정의 일지는 보내지 않는다", async () => {
  server.use(graphql.query("DailyLogByDate", () => HttpResponse.json({ errors: [{ message: "offline" }] })));
  markFlowLiveActivityReady("owner", true);
  open();
  await waitFor(() => expect(queryClient.getQueryState(dailyLogByDateQueryKey(today()))?.fetchFailureCount).toBeGreaterThan(0));
  expect(sync).toHaveBeenLastCalledWith({ ownerId: "owner", showTitles: false });
  sync.mockClear();
  act(() => {
    useAuthStore.setState({ token: "other", user: { id: "other", email: "other@example.invalid" } });
    queryClient.setQueryData(dailyLogByDateQueryKey(today()), log());
  });
  expect(sync).not.toHaveBeenCalled();
});

it("캐시 재조회 중과 실패 시 공개 설정만 보내고 같은 일지로 복구해도 다시 전송한다", async () => {
  const queryKey = dailyLogByDateQueryKey(today());
  const daily = log();
  queryClient.setQueryData(queryKey, daily);
  markFlowLiveActivityReady("owner", true);
  open();
  expect(sync.mock.lastCall![0].day.revision).toBe(3);

  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const request = queryClient.fetchQuery({
    queryKey, staleTime: 0, retry: false,
    queryFn: async () => { await pending; throw new Error("offline"); },
  });
  fireEvent.click(screen.getByRole("switch", { name: /홈 화면 위젯/ }));
  const preference = { ownerId: "owner", showTitles: true };
  const during = sync.mock.lastCall![0];
  finish();
  await expect(request).rejects.toThrow("offline");
  expect(during).toEqual(preference);
  act(() => markFlowLiveActivityReady("owner", true));
  expect(sync).toHaveBeenLastCalledWith(preference);
  await queryClient.fetchQuery({ queryKey, staleTime: 0, queryFn: async () => daily });
  await waitFor(() => expect(sync.mock.lastCall![0].day?.todos[0].content).toBe("걷기"));
});
