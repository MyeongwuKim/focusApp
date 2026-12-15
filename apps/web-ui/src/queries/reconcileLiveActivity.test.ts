import { graphql, HttpResponse } from "msw";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryClient } from "../queryClient";
import { useAuthStore } from "../stores/useAuthStore";
import { server } from "../test/mocks/server";
import { dailyLogByDateQueryKey, dayloExecutionQueryKey } from "./daily-log";
import { markFlowLiveActivityReady, syncNativeAuthState } from "../utils/nativeBridge";
import { shouldReconcileFocusSnapshot } from "../features/daylo/nativeFocusPreview";
import { reconcileLiveActivity, recoverFocusOperation, refreshExecutionOnReturn, retryFocusRecovery } from "./reconcileLiveActivity";

const dateKey = "2026-12-13";
const event = {
  id: "skip-1", ownerId: "owner", dateKey, todoId: "one", action: "SKIP",
  revision: 7, sessionId: "flow-1", version: 3,
};
const log = { dateKey, revision: 7, todos: [{ id: "one", done: false, content: "장보기", order: 0 }] };
const flow = {
  sessionId: "flow-1", dateKey, pageId: "page", currentTodoId: "two", currentTitle: "전화하기",
  doneCount: 0, todoCount: 2, skippedCount: 1, revision: 7, version: 3, paused: false,
};
const acks: string[] = [];

beforeEach(() => {
  vi.stubEnv("VITE_API_ORIGIN", "http://localhost:4000");
  useAuthStore.setState({ token: "mock-token", user: { id: "owner", email: "owner@example.invalid" } });
  vi.stubGlobal("ReactNativeWebView", { postMessage(serialized: string) {
    const { type, payload } = JSON.parse(serialized);
    if (type === "REST_FOCUS_LIVE_ACTIVITY_CONTROL_EVENT_ACK") acks.push(payload.eventId);
  } });
  server.use(
    graphql.query("DailyLogByDate", () => HttpResponse.json({ data: { dailyLog: log } })),
    graphql.query("DayloExecution", () => HttpResponse.json({ data: { activeFlow: flow, activeTimer: null } })),
  );
});

afterEach(() => {
  acks.length = 0;
  useAuthStore.getState().clearAuth();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([
  { version: 2, revision: 7 },
  { version: 3, revision: 6 },
])("실행 응답의 버전 또는 날짜 revision이 이벤트보다 낮으면 표시하거나 ACK하지 않는다 ($version, $revision)", async stale => {
  server.use(graphql.query("DayloExecution", () => HttpResponse.json({ data: {
    activeFlow: { ...flow, ...stale, currentTodoId: "one" }, activeTimer: null,
  } }), { once: true }));
  await reconcileLiveActivity(dateKey, event);
  expect(acks).toEqual([]);
  expect(queryClient.getQueryData(dayloExecutionQueryKey)).toBeUndefined();
  await reconcileLiveActivity(dateKey, event);
  expect(acks).toEqual(["skip-1"]);
  expect(queryClient.getQueryData(dayloExecutionQueryKey)).toMatchObject({ activeFlow: { currentTodoId: "two" } });
});

it("같은 이벤트가 동시에 도착하면 한 번만 조회하고 ACK 유실 뒤 재전달에도 완료 요청을 반복하지 않는다", async () => {
  let reads = 0, writes = 0;
  const completed = { ...event, action: "COMPLETE", id: "done-1" };
  server.use(
    graphql.query("DailyLogByDate", () => {
      reads++;
      return HttpResponse.json({ data: { dailyLog: { ...log, todos: [{ ...log.todos[0], done: true }] } } });
    }),
    graphql.mutation("ControlFlow", () => {
      writes++;
      return HttpResponse.error();
    }),
  );
  await Promise.all([reconcileLiveActivity(dateKey, completed), reconcileLiveActivity(dateKey, completed)]);
  expect(acks).toEqual(["done-1"]);
  expect(reads).toBe(1);
  await reconcileLiveActivity(dateKey, completed);
  expect(acks).toEqual(["done-1", "done-1"]);
  expect(writes).toBe(0);
  expect(queryClient.getQueryData(dailyLogByDateQueryKey(dateKey))).toMatchObject({ todos: [{ id: "one", done: true }] });
});

it.each(["DailyLogByDate", "DayloExecution"])("%s 실패 시 ACK를 보류하고 같은 ID의 다음 전달에서 복구한다", async operation => {
  server.use(graphql.query(operation, () => new HttpResponse(null, {status: 503}), { once: true }));
  await reconcileLiveActivity(dateKey, event);
  expect(acks).toEqual([]);
  await reconcileLiveActivity(dateKey, event);
  expect(acks).toEqual(["skip-1"]);
});

it("다른 계정의 이벤트와 인증이 바뀐 뒤 도착한 이전 응답은 모두 무시한다", async () => {
  let reads = 0;
  server.use(graphql.query("DailyLogByDate", () => {
    reads++;
    useAuthStore.setState({ token: "other-token", user: { id: "other", email: "other@example.invalid" } });
    return HttpResponse.json({ data: { dailyLog: log } });
  }));
  await reconcileLiveActivity(dateKey, { ...event, ownerId: "other" });
  expect(reads).toBe(0);
  await reconcileLiveActivity(dateKey, event);
  expect(reads).toBe(1);
  expect(acks).toEqual([]);
  expect(queryClient.getQueryData(dailyLogByDateQueryKey(dateKey))).toBeUndefined();
  expect(queryClient.getQueryData(dayloExecutionQueryKey)).toBeUndefined();
});

it("서버의 날짜 revision이 이벤트보다 낮으면 미리 전달된 dailyLog까지 무시하고 재조회한다", async () => {
  server.use(graphql.query("DailyLogByDate", () => HttpResponse.json({ data: {
    dailyLog: { ...log, revision: 6 },
  } }), { once: true }));
  await reconcileLiveActivity(dateKey, { ...event, dailyLog: { ...log, revision: 9 } });
  expect(acks).toEqual([]);
  expect(queryClient.getQueryData(dailyLogByDateQueryKey(dateKey))).toBeUndefined();
  await reconcileLiveActivity(dateKey, event);
  expect(acks).toEqual(["skip-1"]);
  expect(queryClient.getQueryData(dailyLogByDateQueryKey(dateKey))).toMatchObject({ revision: 7 });
});

it("구 집중 이벤트의 전체 로그 대신 서버 날짜를 사용하고 원래 ID만 ACK한다", async () => {
  const previous = { id: "legacy", dateKey, todoId: "one", action: "pause", dailyLog: { ...log, revision: 99, todos: [] } };
  await reconcileLiveActivity(dateKey, previous);
  expect(acks).toEqual(["legacy"]);
  expect(queryClient.getQueryData(dailyLogByDateQueryKey(dateKey))).toMatchObject(log);
});

it("종료된 이전 Flow의 이벤트를 재전달해도 새 세션의 낮은 번호는 허용한다", async () => {
  server.use(graphql.query("DayloExecution", () => HttpResponse.json({ data: {
    activeFlow: { ...flow, sessionId: "replacement", version: 1 }, activeTimer: null,
  } })));
  await reconcileLiveActivity(dateKey, { ...event, action: "STOP" });
  expect(acks).toEqual(["skip-1"]);
  expect(queryClient.getQueryData(dayloExecutionQueryKey)).toMatchObject({
    activeFlow: { sessionId: "replacement", version: 1 },
  });
});

it("복귀 시 이전 revision의 진행 응답이 도착해도 현재 일시정지 상태로 기존 집중 카드만 갱신한다", async () => {
  const messages: unknown[] = [];
  vi.stubGlobal("ReactNativeWebView", { postMessage: (raw: string) => messages.push(JSON.parse(raw)) });
  markFlowLiveActivityReady("owner");
  const running = { ...log.todos[0], startedAt: "2026-12-13T01:00:00Z", pausedAt: null };
  const paused = { ...running, pausedAt: "2026-12-13T01:02:00Z" };
  const activeTimer = { dateKey, todoId: "one", paused: true, rest: false, title: "장보기" };
  queryClient.setQueryData(dailyLogByDateQueryKey(dateKey), { ...log, revision: 8, todos: [paused] });
  server.use(
    graphql.query("DayloExecution", () => HttpResponse.json({ data: { activeFlow: null, activeTimer } })),
    graphql.query("DailyLogByDate", () => HttpResponse.json({ data: { dailyLog: { ...log, todos: [running] } } })),
  );
  try {
    await refreshExecutionOnReturn();
    expect(queryClient.getQueryData(dailyLogByDateQueryKey(dateKey))).toMatchObject({ revision: 8, todos: [paused] });
    expect(messages).toMatchObject([{
      type: "REST_FOCUS_LIVE_ACTIVITY_UPDATE",
      payload: { dateKey, todoId: "one", revision: 8, isPaused: true, pausedAtMs: Date.parse(paused.pausedAt) },
    }]);
  } finally {
    syncNativeAuthState({ loggedIn: false, token: null, apiOrigin: "http://localhost:4000" });
  }
});

it("잠금화면 일시정지 전 시작한 실행 조회가 늦게 도착해도 최신 타이머를 받은 뒤 ACK한다", async () => {
  const running = { dateKey, todoId: "one", paused: false, rest: false, title: "장보기" };
  const paused = { ...running, paused: true };
  const changed = { ...log, revision: 8, todos: [{
    ...log.todos[0], startedAt: "2026-12-13T01:00:00Z", pausedAt: "2026-12-13T01:02:00Z",
  }] };
  const delayed = queryClient.fetchQuery({
    queryKey: dayloExecutionQueryKey, queryFn: async () => {
      await new Promise(resolve => setTimeout(resolve, 100));
      return { activeFlow: null, activeTimer: running };
    },
  }).catch(() => null);
  server.use(
    graphql.query("DailyLogByDate", () => HttpResponse.json({ data: { dailyLog: changed } })),
    graphql.query("DayloExecution", () => HttpResponse.json({ data: { activeFlow: null, activeTimer: paused } })),
  );
  await reconcileLiveActivity(dateKey, {
    dateKey, todoId: "one", ownerId: "owner", action: "pause", revision: 8, id: "pause-8",
  });
  await delayed;
  expect(queryClient.getQueryData(dayloExecutionQueryKey)).toMatchObject({ activeTimer: paused });
  expect(acks).toEqual(["pause-8"]);
});

it.each(["missing", "running", "rest"])("일시정지 후 서버 실행 상태가 %s이면 휴식 우선 규칙에 따라 ACK를 판정한다", async state => {
  const timer = { dateKey, todoId: "one", title: "장보기", paused: true, rest: false };
  const first = state === "missing" ? null : state === "rest" ? { ...timer, paused: false, todoId: null, rest: true } : { ...timer, paused: false };
  const changed = { ...log, revision: 8, todos: [{
    ...log.todos[0], startedAt: "2026-12-13T01:00:00Z", pausedAt: "2026-12-13T01:02:00Z",
  }] };
  let reads = 0;
  server.use(
    graphql.query("DailyLogByDate", () => HttpResponse.json({ data: { dailyLog: changed } })),
    graphql.query("DayloExecution", () => HttpResponse.json({ data: { activeFlow: null, activeTimer: reads++ ? timer : first } })),
  );
  const pause = { dateKey, todoId: "one", ownerId: "owner", action: "pause", revision: 8, id: "pause-8" };
  await reconcileLiveActivity(dateKey, pause);
  if (state !== "rest") {
    expect(acks).toEqual([]);
    await reconcileLiveActivity(dateKey, pause);
  }
  expect(acks).toEqual(["pause-8"]);
});

it("pending 없이 실패 상태만 와도 통신 복구 시 실제 성공한 일시정지를 한 번 반영한다", async () => {
  const running = { dateKey, todoId: "one", title: "장보기", paused: false, rest: false };
  const todo = { ...log.todos[0], startedAt: "2026-12-13T01:00:00Z", pausedAt: null };
  queryClient.setQueryData(dailyLogByDateQueryKey(dateKey), { ...log, todos: [todo] });
  queryClient.setQueryData(dayloExecutionQueryKey, { activeTimer: running, activeFlow: null });
  const paused = { ...todo, pausedAt: "2026-12-13T01:02:00Z" };
  let reads = 0;
  server.use(
    graphql.query("DailyLogByDate", () => ++reads === 1 ? HttpResponse.error()
      : HttpResponse.json({ data: { dailyLog: { ...log, revision: 8, todos: [paused] } } })),
    graphql.query("DayloExecution", () => HttpResponse.json({ data: { activeFlow: null, activeTimer: { ...running, paused: true } } })),
  );
  const failure = { dateKey, todoId: "one", ownerId: "owner", revision: 7, isPaused: false,
    phase: "failed", operationId: "failed-1", occurredAtMs: Date.now() };
  let attempt: Promise<void> | undefined;
  const deliver = () => shouldReconcileFocusSnapshot(failure, operationId => {
    attempt = recoverFocusOperation(dateKey, "one", operationId);
  });
  expect(deliver()).toBe(false);
  await attempt;
  expect(reads).toBe(1);
  retryFocusRecovery();
  await vi.waitFor(() => expect(queryClient.getQueryData(dayloExecutionQueryKey)).toMatchObject({ activeTimer: { paused: true } }));
  expect(queryClient.getQueryData(dailyLogByDateQueryKey(dateKey))).toMatchObject({ revision: 8, todos: [paused] });
  deliver();
  await attempt;
  expect(reads).toBe(2);
  expect(acks).toEqual([]);
});
