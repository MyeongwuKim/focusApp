import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { graphql, HttpResponse } from "msw";
import { server } from "../../test/mocks/server";
import { useAuthStore } from "../../stores/useAuthStore";
import { useLater } from "./useLater";

const item = {recordId:"record-1", start:5, title:"파리 여행 가기", recordedDateKey:"2026-12-11", suggestion:null};
beforeEach(() => {
  vi.stubEnv("VITE_API_ORIGIN", "http://localhost:4000");
  useAuthStore.getState().setAuthToken("test-account-session");
  useAuthStore.getState().setAuthUser({ id: "test-account", email: "test@example.test" });
  server.use(graphql.query("LaterThoughts", ({variables}) => HttpResponse.json({data:{
    laterThoughts: variables.cursor ? {items:[item], nextCursor:null} : {items:[], nextCursor:"next"},
  }})));
});
afterEach(() => {
  useAuthStore.getState().clearAuth();
  vi.unstubAllEnvs();
});
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry:false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => useLater(), { wrapper });
}
it("보관 항목이 없는 첫 페이지를 지나 조회하고 제안 요청만으로 할 일을 만들지 않는다", async () => {
  const calls: unknown[] = [];
  server.use(
    graphql.mutation("SuggestLater", ({variables}) => {
      calls.push(variables);
      return HttpResponse.json({data:{suggestLater:"파리 항공권 검색하기"}});
    }),
    graphql.mutation("ResolveLater", ({variables}) => {
      calls.push(variables);
      return HttpResponse.json({data:{resolveLater:{status:"created", dateKey:variables.dateKey, todoId:"t"}}});
    }),
  );
  const {result} = mount();
  await waitFor(() => expect(result.current.items).toEqual([item]));
  act(() => {
    result.current.run(item, {kind:"suggest"});
    result.current.run(item, {kind:"suggest"});
  });
  await waitFor(() => expect(result.current.suggestion).toBe("파리 항공권 검색하기"));
  expect(calls).toEqual([{recordId:item.recordId, start:item.start}]);
  act(() => result.current.run(item, {kind:"move", dateKey:"2026-12-14", useSuggestion:true}));
  await waitFor(() => expect(result.current.outcome?.status).toBe("created"));
  expect(calls[1]).toMatchObject({recordId:item.recordId,start:item.start,dateKey:"2026-12-14",useSuggestion:true});
});

it("사용자가 바뀐 뒤 이전 화면에 남아 있는 삭제 요청을 차단한다", async () => {
  const calls: unknown[] = [];
  server.use(graphql.mutation("ResolveLater", ({variables}) => {
    calls.push(variables);
    return HttpResponse.json({data:{resolveLater:{status:"removed", dateKey:null, todoId:null}}});
  }));
  const {result} = mount();
  await waitFor(() => expect(result.current.items).toEqual([item]));
  const stale = result.current.run;
  act(() => {
    useAuthStore.getState().setAuthUser({ id:"other", email:"other@example.test" });
    stale(item, {kind:"remove"});
  });
  await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
  expect(calls).toHaveLength(0);
});

it("날짜의 같은 항목과 중복되면 보관 상태를 유지하고 성공 안내를 생략한다", async () => {
  const onMoved = vi.fn();
  server.use(graphql.mutation("ResolveLater", ({variables}) => HttpResponse.json({data:{
    resolveLater:{status:"duplicate", dateKey:variables.dateKey, todoId:null},
  }})));
  const {result} = mount();
  await waitFor(() => expect(result.current.items).toEqual([item]));
  act(() => result.current.run(item, {kind:"move",dateKey:"2026-12-15",useSuggestion:false}, onMoved));
  await waitFor(() => expect(result.current.outcome?.status).toBe("duplicate"));
  expect(result.current.items).toEqual([item]);
  expect(onMoved).not.toHaveBeenCalled();
});
