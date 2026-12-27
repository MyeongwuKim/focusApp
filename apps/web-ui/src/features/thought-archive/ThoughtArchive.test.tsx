import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { graphql, HttpResponse } from "msw";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { AppNavigationProvider } from "../../providers/AppNavigationProvider";
import { useAuthStore } from "../../stores/useAuthStore";
import { server } from "../../test/mocks/server";
import { ThoughtArchive } from "./ThoughtArchive";
import { searchConditions } from "./searchFilters";

const dateKey = "2026-12-08";
const record = {
  id: "first", clientRecordId: "synthetic", recordedDateKey: dateKey, targetDateKey: dateKey, mode:"current",
  targetPageId: "sheet-one", sourceText:"우표 두 장 사기", state: "saved", results: [], affectedDates: [],
};

function open(search: string) {
  const navigation = {
    goPage: vi.fn(), goBack: vi.fn(), openMenu: vi.fn(), closeMenu: vi.fn(),
    activeRoute: "memo" as const, navigateTo: vi.fn(), goMain: vi.fn(), goSettings: vi.fn(),
  };
  const client = new QueryClient({defaultOptions:{queries:{retry:false}}});
  render(<MemoryRouter initialEntries={["/memo"]}>
    <QueryClientProvider client={client}>
      <AppNavigationProvider value={navigation}>
        <ThoughtArchive forcedSearch={search}/>
      </AppNavigationProvider>
    </QueryClientProvider>
  </MemoryRouter>);
  return { ...navigation, client };
}

beforeEach(() => {
  vi.stubEnv("VITE_API_ORIGIN","http://localhost:4000");
  useAuthStore.getState().setAuthToken("test-account-session");
  useAuthStore.getState().setAuthUser({id:"test-account",email:"test@example.test"});
});
afterEach(() => {
  cleanup();
  useAuthStore.getState().clearAuth();
  vi.unstubAllEnvs();
});

it("미정리 필터로 저장한 생각만 요청하고 정리 화면에는 식별자와 대상 위치만 전달한다", async () => {
  let document = "";
  server.use(graphql.query("ThoughtArchive", ({query}) => {
    document = query;
    return HttpResponse.json({data: {thoughtArchive: {items:[record], nextCursor:null}}});
  }));
  const navigation = open("?mode=pending");
  fireEvent.click(await screen.findByRole("button", {name: /우표 두 장/}));
  expect(document).toContain("pendingOnly: true");
  fireEvent.click(screen.getByRole("button", {name:"이 생각 정리하기"}));
  expect(navigation.goPage).toHaveBeenCalledWith("/thinking-space", {query:{date:dateKey, page:"sheet-one", recordId:"first"}});
});

it("검색 결과에서 원문을 열었다가 검색어를 유지하고 실행일의 할 일로 이동한다", async () => {
  const terms: string[] = [];
  server.use(
    graphql.query("DayloSearch", ({variables}) => {
      terms.push(variables.text as string);
      return HttpResponse.json({data: {dayloSearch: {items:[
        {kind:"thought", id:"first", dateKey, text:record.sourceText, done:null},
        {kind:"todo", id:"todo2", dateKey:"2026-12-09", text:"우표 사기", done:false},
      ],nextCursor:null}}});
    }),
    graphql.query("ThoughtRecord", () => HttpResponse.json({data:{thoughtRecord: record}})),
  );
  const navigation = open("?mode=search");
  const field = screen.getByRole("searchbox");
  fireEvent.compositionStart(field);
  fireEvent.change(field, {target:{value:"우"}});
  fireEvent.change(field, {target:{value:"우표"}});
  fireEvent.compositionEnd(field);
  fireEvent.submit(screen.getByRole("search"));
  fireEvent.click(await screen.findByRole("button",{name:/생각 · 2026/}));
  expect(await screen.findByRole("heading", {name:"원문"})).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name:"목록으로"}));
  expect(field).toHaveValue("우표");
  expect(terms).toEqual(["우표"]);
  fireEvent.click(screen.getByRole("button", {name:/미완료/}));
  expect(navigation.goPage).toHaveBeenCalledWith("/date-tasks", {query:{date:"2026-12-09",todoId:"todo2"}, replace:true});
  fireEvent.click(screen.getByRole("button", {name:"검색어 지우기"}));
  await waitFor(() => expect(navigation.client.getQueryCache().getAll().some(q => q.queryKey.includes("우표"))).toBe(false));
});

it("조회 기간은 오늘을 포함해 연도 경계와 윤달을 현지 날짜로 계산한다", () => {
  const now = new Date(2028, 0, 2, 0, 3);
  expect(searchConditions({kind:"TODO", period:"week"}, now))
    .toEqual({filter:"TODO", from:"2027-12-27", through:"2028-01-02"});
  expect(searchConditions({kind:"THOUGHT", period:"recent"}, now))
    .toEqual({filter:"THOUGHT", from:"2027-12-04", through:"2028-01-02"});
  expect(searchConditions({kind:"all", period:"month"}, new Date(2028, 1, 2)))
    .toEqual({from:"2028-02-01", through:"2028-02-29"});
});

it("검색 조건을 바꾸면 첫 페이지로 돌아가고 초기화해도 검색어를 유지한다", async () => {
  const request = vi.fn();
  server.use(graphql.query("DayloSearch", ({variables}) => {
    request(variables);
    const page = variables.cursor ? "두번째" : "첫번째";
    return HttpResponse.json({data: {dayloSearch: {
      items: [{kind:"todo", id:page, dateKey, text:"우표 " + page, done:variables.filter === "DONE"}],
      nextCursor: variables.cursor ? null : "next",
    }}});
  }));
  open("?mode=search");
  const select = screen.getByRole("combobox", {name:"기록 종류"});
  fireEvent.change(select, {target:{value:"OPEN"}});
  fireEvent.change(screen.getByRole("combobox", {name:"검색 기간"}), {target:{value:"week"}});
  expect(request).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole("searchbox"), {target:{value:"우표"}});
  fireEvent.submit(screen.getByRole("search"));
  fireEvent.click(await screen.findByRole("button", {name:"검색 결과 더 보기"}));
  await screen.findByRole("button", {name:/두번째/});
  expect(request).toHaveBeenLastCalledWith({text:"우표", cursor:"next", filter:"OPEN", from:expect.any(String), through:expect.any(String)});
  fireEvent.change(select, {target:{value:"DONE"}});
  await screen.findByRole("button", {name:/할 일 · 완료/});
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({cursor:null,filter:"DONE"}));
  expect(screen.queryByRole("button", {name:/두번째/})).toBeNull();
  fireEvent.click(screen.getByRole("button", {name:"검색 조건 초기화"}));
  await waitFor(() => expect(request).toHaveBeenLastCalledWith({text:"우표",cursor:null}));
  expect(screen.getByRole("searchbox")).toHaveValue("우표");
  expect(select).toHaveFocus();
});

it("할 일에서 원문이 연결되지 않았을 때 다른 기록으로 대체하지 않는다", async () => {
  server.use(graphql.query("TodoSource", () => HttpResponse.json({data: {todoSource: null}})));
  open("?todoId=manual");
  expect(await screen.findByText("연결된 원문이 없어요.")).toBeVisible();
  expect(screen.queryByRole("heading", {name:"원문"})).toBeNull();
});

it("나중에 검색 결과에서 선택한 원문 위치만 일정 시트로 넘긴다", async () => {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
  }
  let moved = false;
  const move = vi.fn();
  server.use(
    graphql.query("DayloSearch", () => HttpResponse.json({data: {dayloSearch: {
      items: moved ? [] : [{kind:"later", id:"first:12", dateKey, text:record.sourceText, done:null}],
      nextCursor: null,
    }}})),
    graphql.mutation("ResolveLater", ({variables}) => {
      move(variables);
      moved = true;
      return HttpResponse.json({data: {resolveLater:{status:"created", dateKey:"2026-12-13", todoId:"moved"}}});
    }),
  );
  open("?mode=search");
  fireEvent.change(screen.getByRole("searchbox"), {target:{value:"우표"}});
  fireEvent.submit(screen.getByRole("search"));
  fireEvent.click(await screen.findByRole("button", {name:/나중에 · 2026/}));
  fireEvent.click(screen.getByLabelText("날짜 지정"));
  fireEvent.change(screen.getByLabelText("연월 이동"), {target:{value:"2026-12"}});
  fireEvent.click(screen.getByLabelText("2026-12-13"));
  expect(move).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("12월 13일 적용"));
  expect(await screen.findByText("2026.12.13 할 일로 옮겼어요.")).toBeVisible();
  expect(move).toHaveBeenCalledWith({recordId: "first", start: 12, dateKey: "2026-12-13", remove:false, useSuggestion:false});
  expect(screen.queryByRole("dialog")).toBeNull();
});
