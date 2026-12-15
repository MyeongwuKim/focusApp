import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { graphql, HttpResponse } from "msw";
import { afterEach, expect, it, vi } from "vitest";
import { server } from "../../test/mocks/server";
import { dayloExecutionQueryKey } from "../../queries/daily-log/queries";
import { useAuthStore } from "../../stores/useAuthStore";
import { setActivityTitles } from "../settings/activityPreference";
import { useFlowLiveActivity } from "./useFlowLiveActivity";

const bridge = vi.hoisted(() => ({ supported: true, sync: vi.fn() }));
vi.mock("../../utils/nativeBridge", () => ({
  supportsFlowLiveActivity: () => bridge.supported,
  syncFlowLiveActivity: bridge.sync,
}));

const flow = {
  dateKey: "2026-12-14", pageId: "original", sessionId: "session", currentTodoId: "one",
  currentTitle: "정리하기", nextTodoId: "two", nextTitle: "읽기", version: 1, revision: 5,
  doneCount: 0, todoCount: 2, skippedCount: 0, paused: false,
};

afterEach(() => {
  vi.unstubAllEnvs();
  useAuthStore.getState().clearAuth();
  localStorage.clear();
  bridge.sync.mockReset();
});

function openApp() {
  vi.stubEnv("VITE_API_ORIGIN", "http://localhost:4000");
  useAuthStore.setState({ token: "test", user: { id: "owner", email: "owner@example.invalid" } });
  const client = new QueryClient();
  const view = renderHook((verified: boolean) => useFlowLiveActivity(verified), {
    initialProps: true,
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  return { ...view, client };
}

it("Native가 준비되면 기본 숨김을 보내고 설정 변경·건너뛰기·종료를 같은 계정에 반영한다", async () => {
  bridge.supported = false;
  server.use(graphql.query("DayloExecution", () => HttpResponse.json({ data: { activeFlow: flow, activeTimer: null } })));
  const { client, rerender } = openApp();
  expect(bridge.sync).not.toHaveBeenCalled();
  bridge.supported = true;
  act(() => { window.dispatchEvent(new Event("daylo-live-activity-ready")); });
  await waitFor(() => expect(bridge.sync).toHaveBeenLastCalledWith(flow, false, "owner", null, undefined));
  bridge.sync.mockClear();
  rerender(true);
  expect(bridge.sync).not.toHaveBeenCalled();
  act(() => setActivityTitles(true));
  expect(bridge.sync).toHaveBeenLastCalledWith(flow, true, "owner", null, undefined);
  const next = { ...flow, version: 2, currentTodoId: "two", currentTitle: "읽기", skippedCount: 1 };
  act(() => client.setQueryData(dayloExecutionQueryKey, { activeFlow: next, activeTimer: null }));
  await waitFor(() => expect(bridge.sync).toHaveBeenLastCalledWith(next, true, "owner", null, undefined));
  act(() => client.setQueryData(dayloExecutionQueryKey, { activeFlow: flow, activeTimer: null }));
  expect(client.getQueryData(dayloExecutionQueryKey)).toEqual({ activeFlow: next, activeTimer: null });
  act(() => client.setQueryData(dayloExecutionQueryKey, { activeFlow: null, activeTimer: null }));
  await waitFor(() => expect(bridge.sync).toHaveBeenLastCalledWith(null, true, "owner", null, "session"));
  rerender(false);
  bridge.sync.mockClear();
  act(() => { window.dispatchEvent(new Event("daylo-live-activity-ready")); });
  expect(bridge.sync).not.toHaveBeenCalled();
});
