import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ApolloServer } from "@apollo/server";
import { typeDefs, resolvers } from "../../graphql/schema.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { CarryRepository } from "../carry/carry.repository.js";
import { dailyLogResolvers } from "../daily-log/daily-log.resolver.js";
import { executionResolvers } from "./execution.resolver.js";

const url = process.env.DAYLO_TEST_MONGO_URL;
const isolated = !!url && /^mongodb:\/\/127\.0\.0\.1:\d+\/daylo_test_[a-zA-Z0-9_-]+\?replicaSet=daylo-test-rs$/.test(url);
const { startFlow, controlFlow, stopTodoFocus } = executionResolvers.Mutation;
const daily = dailyLogResolvers.Mutation;
const dateKey = "2026-04-20", other = "2026-04-21";
const a = { dateKey, todoId: "a" }, b = { dateKey, todoId: "b" }, c = { dateKey: other, todoId: "c" };
const start = () => ({ dateKey, pageId: "first", requestId: randomUUID(), expectedRevision: 0 });
const first = (sessionId: string, action: string) => ({
  sessionId, action, version: 1, expectedRevision: 0, requestId: randomUUID(), currentTodoId: "a",
});
const active = (ctx: GraphQLContext) => executionResolvers.Query.activeFlow(null, {}, ctx);
const timer = (ctx: GraphQLContext) => executionResolvers.Query.activeTimer(null, {}, ctx);

describe.runIf(isolated)("페이지 실행과 집중 · 격리 MongoDB", () => {
  let prisma: PrismaClient;
  beforeAll(async () => {
    prisma = new PrismaClient({ datasourceUrl: url! });
    await prisma.$runCommandRaw({ createIndexes: "DailyLog", indexes: [{ key: { userId: 1, dateKey: 1 }, name: "DailyLog_userId_dateKey_key", unique: true }] });
  });
  afterAll(async () => { await prisma?.$disconnect(); });

  async function fixture() {
    const token = randomUUID();
    const { id: userId } = await prisma.user.create({ data: { email: token + "@example.invalid" } });
    await prisma.session.create({ data: { userId, token, expiresAt: new Date(Date.now() + 600_000) } });
    for (const day of [dateKey, other]) {
      const pages = ["first", "second"].map((id, order) => ({ id, order, createdAt: new Date() }));
      const todos = (day === dateKey ? ["b", "a", "done", "outside"] : ["c"]).map((id, index) => ({
        id, content: id.toUpperCase(), done: id === "done", order: id === "a" ? 0 : index + 1,
        pageId: id === "outside" ? "second" : "first", createdAt: new Date(),
        startedAt: null, pausedAt: null, deviationSeconds: 0, resumeCount: 0, targetFocusMinutes: 25,
      }));
      await prisma.dailyLog.create({ data: {
        userId, dateKey: day, monthKey: "2026-04", todos, pages, revision: 0, todoCount: todos.length,
        doneCount: day === dateKey ? 1 : 0, previewTodos: [],
      } });
    }
    const ctx: GraphQLContext = {
      userId, prisma, request: { headers: { authorization: "Bearer " + token }, log: { warn() {} } } as unknown as GraphQLContext["request"],
      reply: {} as GraphQLContext["reply"],
    };
    const input = start();
    const begin = async () => {
      const session = await startFlow(null, { input }, ctx);
      if (!session || !("sessionId" in session)) throw new Error("missing session");
      return session;
    };
    return { ctx, userId, begin, owner: { userId, sessionToken: token } };
  }

  it("홈 위젯 중복 완료가 앱과 Flow에 한 번만 반영되고 이전 버전으로 다시 체크할 수 없다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-04-20T16:00:00Z"));
    const server = new ApolloServer<GraphQLContext>({ typeDefs, resolvers });
    try {
      const { ctx, begin, userId } = await fixture();
      await begin();
      // 서울은 이미 다음 날이지만 위젯이 표시하는 LA는 여전히 20일이다.
      const input = { ...a, pageId: "first", expectedRevision: 0, timeZone: "America/Los_Angeles" };
      const check = async (contextValue = ctx) => {
        const { body } = await server.executeOperation({
          query: `mutation CompleteWidgetTodo($input: CompleteWidgetTodoInput!) {
            completeWidgetTodo(input: $input) {
              dateKey revision doneCount todoCount pages { id order } todos { id pageId done order content }
            }
          }`,
          variables: { input },
        }, { contextValue });
        if (body.kind !== "single") throw new Error("missing result");
        return body.singleResult;
      };
      expect((await check({ ...ctx, userId: null })).errors?.[0].extensions?.code).toBe("UNAUTHORIZED");
      const results = await Promise.all([check(), check()]);
      expect(results.map(result => result.errors?.[0].extensions?.code ?? "OK").sort()).toEqual(["CONFLICT", "OK"]);
      expect(results.find(result => result.data)?.data?.completeWidgetTodo).toMatchObject({
        dateKey, revision: 1, doneCount: 2, todoCount: 4,
        todos: expect.arrayContaining([
          expect.objectContaining({ id: "a", done: true }),
          expect.objectContaining({ id: "b", done: false }),
        ]),
      });
      expect(await active(ctx)).toMatchObject({ currentTodoId: "b", revision: 1 });
      await daily.completeWidgetTodo(null, { input: { ...input, todoId: "b", expectedRevision: 1 } }, ctx);
      expect(await active(ctx)).toBeNull();
      expect(await prisma.pageCompletionEvent.count({ where: { userId } })).toBe(1);
      expect(await dailyLogResolvers.Query.dailyLog(null, { dateKey }, ctx)).toMatchObject({ doneCount: 3 });
      await daily.resetTodo(null, { input: a }, ctx);
      expect((await check()).errors?.[0].extensions?.code).toBe("CONFLICT");
      expect(await dailyLogResolvers.Query.dailyLog(null, { dateKey }, ctx)).toMatchObject({ doneCount: 2 });
    } finally {
      vi.useRealTimers();
      await server.stop();
    }
  });

  it("다른 날짜 탐색·추가·정렬 후에도 시작 순서를 유지하고 건너뛴 항목은 미완료로 둔다", async () => {
    const { ctx, begin } = await fixture();
    const flow = await begin();
    expect(flow).toMatchObject({ currentTodoId: "a", nextTodoId: "b", doneCount: 1, todoCount: 3, paused: false });
    expect(await begin()).toEqual(flow);
    await dailyLogResolvers.Query.dailyLog(null, { dateKey: other }, ctx);
    await daily.reorderPageTodos(null, { input: { dateKey, pageId: "first", todoIds: ["done", "b", "a"] } }, ctx);
    await daily.addTodoToPage(null, { input: { dateKey, pageId: "first", content: "나중에" } }, ctx);
    expect(await active(ctx)).toMatchObject({ currentTodoId: "a", nextTodoId: "b", todoCount: 4, revision: 2 });
    const skip = first(flow.sessionId, "SKIP");
    await expect(controlFlow(null, { input: skip }, ctx)).rejects.toMatchObject({ extensions: { code: "CONFLICT" } });
    const skipped = await controlFlow(null, { input: { ...skip, expectedRevision: 2 } }, ctx);
    expect(skipped).toMatchObject({ skippedCount: 1, flow: { currentTodoId: "b", version: 2, nextTodoId: null } });
    const last = { ...first(flow.sessionId, "SKIP"), currentTodoId: "b", version: 2, expectedRevision: 2 };
    expect(await controlFlow(null, { input: last }, ctx)).toMatchObject({ flow: null, skippedCount: 2, dailyLog: { doneCount: 1 } });
    expect(await active(ctx)).toBeNull();
  });

  it("동시 완료와 재전송이 다음 항목을 체크하지 않고 실제 페이지 완료 사건은 한 번만 쓴다", async () => {
    const { ctx, begin, userId } = await fixture();
    const flow = await begin();
    const input = first(flow.sessionId, "COMPLETE");
    const complete = () => controlFlow(null, { input }, ctx);
    const results = await Promise.all([complete(), complete()]);
    for (const result of results) expect(result).toMatchObject({ flow: { currentTodoId: "b", version: 2 }, dailyLog: { doneCount: 2 } });
    await expect(controlFlow(null, { input: first(flow.sessionId, "COMPLETE") }, ctx)).rejects.toMatchObject({ extensions: { code: "CONFLICT" } });
    await daily.completeTodo(null, { input: b }, ctx);
    expect(await active(ctx)).toBeNull();
    expect(await complete()).toMatchObject({ flow: null, dailyLog: { doneCount: 3 } });
    expect(await prisma.pageCompletionEvent.count({ where: { userId } })).toBe(1);
  });

  it("세션 소유권과 실행 버전을 확인하고 명시 종료 후에는 오래된 조작을 무시한다", async () => {
    const { ctx, begin } = await fixture();
    const otherOwner = await fixture();
    const flow = await begin();
    const input = first(flow.sessionId, "STOP");
    await expect(controlFlow(null, { input }, otherOwner.ctx)).rejects.toMatchObject({ extensions: { code: "CONFLICT" } });
    await expect(controlFlow(null, { input: { ...input, version: 3 } }, ctx)).rejects.toMatchObject({ extensions: { code: "CONFLICT" } });
    expect(await controlFlow(null, { input }, ctx)).toMatchObject({ flow: null, dailyLog: { doneCount: 1 } });
    await expect(controlFlow(null, { input: first(flow.sessionId, "SKIP") }, ctx)).rejects.toMatchObject({ extensions: { code: "CONFLICT" } });
  });

  it("동일 요청 ID를 사용자 범위로 격리하고 다른 동작과 만료된 세션에 대한 재전달을 차단한다", async () => {
    const firstOwner = await fixture();
    const secondOwner = await fixture();
    const { ctx, userId } = firstOwner;
    const input = start();
    const run = await startFlow(null, { input }, ctx);
    const another = await startFlow(null, { input }, secondOwner.ctx);
    if (!run || !("sessionId" in run) || !another || !("sessionId" in another)) throw new Error("missing flow");
    expect(another.sessionId).not.toEqual(run.sessionId);
    const skip = first(run.sessionId, "SKIP");
    await controlFlow(null, { input: skip }, ctx);
    await expect(controlFlow(null, { input: { ...skip, action: "COMPLETE" } }, ctx))
      .rejects.toMatchObject({ extensions: { code: "CONFLICT" } });
    await prisma.session.deleteMany({ where: { userId } });
    await expect(controlFlow(null, { input: skip }, ctx)).rejects.toMatchObject({ extensions: { code: "UNAUTHORIZED" } });
    expect(await active(secondOwner.ctx)).toMatchObject({ currentTodoId: "a", paused: false });
  });

  it("직접 이월을 되돌려도 기존 실행 순서에 복귀시키지 않으며 마지막 대상이 삭제되면 종료한다", async () => {
    const { ctx, owner, begin } = await fixture();
    await begin();
    const carry = new CarryRepository(prisma, "Asia/Seoul");
    const receipt = await carry.carry(owner, {
      dateKey, targetDateKey: other, expectedRevision: 0, todoIds: ["a"], requestId: randomUUID(),
    });
    expect(await active(ctx)).toMatchObject({ currentTodoId: "b", nextTodoId: null, version: 2 });
    await carry.undo(owner, receipt.id);
    expect(await active(ctx)).toMatchObject({ currentTodoId: "b", nextTodoId: null, version: 2 });
    await daily.deleteTodo(null, { input: b }, ctx);
    expect(await active(ctx)).toBeNull();
  });

  it("다른 날짜의 집중과 휴식 동안 보류하고 종료 후 명시적으로만 이어간다", async () => {
    const { ctx, begin } = await fixture();
    const flow = await begin();
    await daily.startTodo(null, { input: c }, ctx);
    await expect(daily.startTodo(null, { input: a }, ctx)).rejects.toMatchObject({ extensions: { code: "FLOW_BUSY" } });
    expect(await active(ctx)).toMatchObject({ paused: true, version: 2, currentTodoId: "a" });
    const resume = { ...first(flow.sessionId, "RESUME"), version: 2 };
    await daily.pauseTodo(null, { input: c }, ctx);
    await daily.startRestSession(null, { input: { dateKey: other } }, ctx);
    expect(await timer(ctx)).toMatchObject({ rest: true, dateKey: other });
    await expect(daily.resumeTodo(null, { input: c }, ctx)).rejects.toMatchObject({ extensions: { code: "FLOW_BUSY" } });
    await daily.stopRestSession(null, { input: { dateKey: other } }, ctx);
    expect(await timer(ctx)).toMatchObject({ rest: false, paused: true, todoId: "c" });
    await expect(controlFlow(null, { input: resume }, ctx)).rejects.toMatchObject({ extensions: { code: "FLOW_BUSY" } });
    await daily.resumeTodo(null, { input: c }, ctx);
    await daily.completeTodo(null, { input: c }, ctx);
    expect(await timer(ctx)).toBeNull();
    expect(await active(ctx)).toMatchObject({ paused: true });
    expect(await controlFlow(null, { input: resume }, ctx)).toMatchObject({ flow: { paused: false, version: 3, currentTodoId: "a" } });
  });

  it("서로 다른 날짜의 동시 집중 시작은 한 건만 허용하며 휴식만 시작해도 실행은 보류된다", async () => {
    const { ctx } = await fixture();
    const starts = await Promise.allSettled([a, c].map(input => daily.startTodo(null, { input }, ctx)));
    expect(starts.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const focus = await timer(ctx);
    if (!focus || !("todoId" in focus) || !focus.todoId) throw new Error("missing focus");
    const log = await dailyLogResolvers.Query.dailyLog(null, { dateKey: focus.dateKey }, ctx);
    await stopTodoFocus(null, { input: {
      dateKey: focus.dateKey, todoId: focus.todoId, expectedRevision: log?.revision, requestId: randomUUID(),
    } }, ctx);
    expect(await timer(ctx)).toBeNull();
    const updated = await dailyLogResolvers.Query.dailyLog(null, { dateKey }, ctx);
    await startFlow(null, { input: { ...start(), expectedRevision: updated?.revision ?? 0 } }, ctx);
    await daily.startRestSession(null, { input: { dateKey: other } }, ctx);
    expect(await active(ctx)).toMatchObject({ paused: true });
    await daily.stopRestSession(null, { input: { dateKey: other } }, ctx);
    expect(await active(ctx)).toMatchObject({ paused: true });
  });

  it("집중 종료에서 일시정지 시간을 제외하고 재시작·완료·완료 취소 후에도 정확히 한 번 누적한다", async () => {
    const { ctx, userId } = await fixture();
    await prisma.dailyLog.updateMany({
      where: { userId, dateKey },
      data: { todos: { updateMany: { where: { id: "a" }, data: {
        startedAt: new Date("2026-04-20T10:00:00Z"), pausedAt: new Date("2026-04-20T10:10:00Z"), deviationSeconds: 90,
      } } } },
    });
    const input = { ...a, requestId: randomUUID(), expectedRevision: 0 };
    const stop = () => stopTodoFocus(null, { input }, ctx);
    expect(await stop()).toMatchObject({ stoppedFocusSeconds: 510, revision: 1, doneCount: 1,
      todos: expect.arrayContaining([expect.objectContaining({ id: "a", done: false, startedAt: null, pausedAt: null, targetFocusMinutes: 25 })]) });
    await expect(daily.resumeTodo(null, { input: a }, ctx)).rejects.toThrow();
    await daily.startTodo(null, { input: a }, ctx);
    expect(await stop()).toMatchObject({ stoppedFocusSeconds: 510, revision: 2 });
    await daily.completeTodo(null, { input: a }, ctx);
    const edited = await daily.updateTodoActualFocus(null, { input: { ...a, actualFocusSeconds: 120 } }, ctx);
    expect(edited.stoppedFocusSeconds).toBe(510);
    const reopened = await daily.resetTodo(null, { input: a }, ctx);
    expect(reopened.stoppedFocusSeconds).toBe(630);
    expect(await daily.completeTodo(null, { input: a }, ctx)).toMatchObject({ stoppedFocusSeconds: 630, doneCount: 2 });
  });
});
