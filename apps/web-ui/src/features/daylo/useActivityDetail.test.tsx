import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { graphql, HttpResponse } from "msw";
import { server } from "../../test/mocks/server";
import { useAuthStore } from "../../stores/useAuthStore";
import { useDailyLogQuery } from "../../queries/daily-log/queries";
import { useActivityDetail } from "./useActivityDetail";

const dateKey = "2026-12-12";
const old = { dateKey, summary: "독서를 마쳤어요.", stale: true, generatedAt: "2026-12-12T10:00:00Z" };
beforeEach(() => {
  vi.stubEnv("VITE_API_ORIGIN", "http://localhost:4000");
  useAuthStore.getState().setAuthToken("test-account-session");
  useAuthStore.getState().setAuthUser({ id: "test-account", email: "test@example.test" });
  server.use(
    graphql.query("DailyRecap", () => HttpResponse.json({ data: { dailyRecap: old } })),
    graphql.query("TodoCarries", () => HttpResponse.json({ data: { todoCarries: [] } })),
  );
});
afterEach(() => {
  useAuthStore.getState().clearAuth();
  vi.unstubAllEnvs();
});

function mount(withDates = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => {
    useDailyLogQuery({ dateKey: withDates ? dateKey : null });
    useDailyLogQuery({ dateKey: withDates ? "2026-12-13" : null });
    return useActivityDetail(dateKey);
  }, { wrapper });
}

it("저장한 회고를 먼저 보여주고 재생성 중 중복 실행과 실패로 인한 덮어쓰기를 막는다", async () => {
  let calls = 0;
  server.use(graphql.mutation("GenerateDailyRecap", () => {
    calls++;
    return HttpResponse.json({ errors: [{ message: "failed" }] });
  }));
  const { result } = mount();
  await waitFor(() => expect(result.current.recap.data).toEqual(old));
  expect(calls).toBe(0);
  act(() => { result.current.generate(); result.current.generate(); });
  await waitFor(() => expect(result.current.error).toBeTruthy());
  expect(calls).toBe(1);
  expect(result.current.recap.data).toEqual(old);
});

it("이월 요청의 응답이 유실되면 양일 기록을 확인하고 동일한 재시도에만 요청 ID를 재사용한다", async () => {
  const requests: { requestId: string; expectedRevision: number }[] = [];
  const dates: string[] = [];
  server.use(
    graphql.mutation("CarryTodos", ({ variables }) => {
      requests.push(variables.input as typeof requests[number]);
      return HttpResponse.json({ errors: [{ message: "unavailable" }] });
    }),
    graphql.query("DailyLogByDate", ({ variables }) => {
      dates.push(String(variables.dateKey));
      return HttpResponse.json({ data: { dailyLog: null } });
    }),
  );
  const { result } = mount(true);
  await waitFor(() => expect(dates).toHaveLength(2));
  dates.length = 0;
  const selection = { targetDateKey: "2026-12-13", targetPageId: null, todoIds: ["a"] };
  for (const [index, revision] of [5, 5, 6].entries()) {
    act(() => result.current.carry(selection, revision));
    await waitFor(() => {
      expect(requests).toHaveLength(index + 1);
      expect(result.current.error).toBe("carry");
      expect(result.current.pending).toBe(false);
    });
  }
  expect(requests.map(req => req.expectedRevision)).toEqual([5, 5, 6]);
  expect(requests[0].requestId).toBe(requests[1].requestId);
  expect(requests[0].requestId).not.toBe(requests[2].requestId);
  expect(dates).toContain("2026-12-12");
  expect(dates).toContain("2026-12-13");
});

it("12월 말 이월과 취소 시 열려 있지 않은 1월 통계도 다시 조회한다", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({children}: {children:ReactNode}) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const receipt = { id:"r",dateKey:"2026-12-31",targetDateKey:"2027-01-01",targetPageId:"p",titles:["운동"],sourceTodoIds:[],undone:false,canUndo:true };
  let count = 1;
  server.use(
    graphql.mutation("CarryTodos", () => { count++; return HttpResponse.json({data:{carryTodos:receipt}}); }),
    graphql.mutation("UndoTodoCarry", () => { count--; return HttpResponse.json({data:{undoTodoCarry:{...receipt,undone:true}}}); }),
  );
  const keys = [["daily-logs","2027-01"],["stats-daily-detail",receipt.targetDateKey]];
  for (const queryKey of keys) await client.fetchQuery({queryKey,queryFn:async () => count});
  const { result } = renderHook(() => useActivityDetail(receipt.dateKey), {wrapper});
  act(() => result.current.carry({targetDateKey:receipt.targetDateKey,targetPageId:"p",todoIds:["t"]},1));
  await waitFor(() => expect(result.current.success).toBe("carry"));
  for (const key of keys) expect(client.getQueryData(key)).toBe(2);
  act(() => result.current.undo(receipt));
  await waitFor(() => expect(result.current.success).toBe("undo"));
  for (const key of keys) expect(client.getQueryData(key)).toBe(1);
});

it("할 일이 없는 날에도 지난 생각 제안 ID만 한 번 보내고 취소 시 같은 제안을 구분한다", async () => {
  const selection = { thoughtSuggestionId: "first", targetDateKey: "2026-12-13", todoIds: [] };
  const receipt = { ...selection, id: "receipt", dateKey, targetPageId: "p", titles: ["단어장 펴기"], sourceTodoIds: [], undone: false, canUndo: true };
  const requests: unknown[] = [];
  server.use(
    graphql.mutation("CarryTodos", ({ variables }) => {
      requests.push(variables.input);
      return HttpResponse.json({ data: { carryTodos: receipt } });
    }),
    graphql.mutation("UndoTodoCarry", () => HttpResponse.json({ data: { undoTodoCarry: { ...receipt, undone:true } } })),
  );
  const { result } = mount();
  act(() => { result.current.carry(selection, 0); result.current.carry(selection, 0); });
  await waitFor(() => expect(result.current.success).toBe("carry"));
  expect(requests).toEqual([{ ...selection, expectedRevision: 0, dateKey, requestId: expect.any(String) }]);
  expect(result.current.thoughtActionId).toBe("first");
  act(() => result.current.undo(receipt));
  await waitFor(() => expect(result.current.success).toBe("undo"));
  expect(result.current.thoughtActionId).toBe("first");
});
