import { randomUUID } from "node:crypto";
import { ApolloServer } from "@apollo/server";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { GraphQLContext } from "../../graphql/context.js";
import { dailyLogResolvers, dailyLogTypeDefs } from "./daily-log.resolver.js";
import { DailyLogRepository } from "./daily-log.repository.js";
import { DailyLogService } from "./daily-log.service.js";
import { normalizeDatePages } from "./daily-log.pages.js";

// 테스트용 localhost replica set의 전용 DB를 명시한 경우에만 실제 저장을 실행한다.
// DATABASE_URL이나 배포 DB로 fallback하지 않는다.
const uri = process.env.DAYLO_TEST_MONGO_URL ?? "";
const isolated = /^mongodb:\/\/127\.0\.0\.1:\d+\/daylo_test_[a-zA-Z0-9_-]+\?replicaSet=daylo-test-rs$/.test(uri);

describe.skipIf(!isolated)("DailyLog Mongo compatibility and transaction", () => {
  let prisma: PrismaClient;
  let repository: DailyLogRepository;
  let service: DailyLogService;
  let server: ApolloServer<GraphQLContext>;
  const userId = "fixture-" + randomUUID();
  const dates = ["2026-04-25", "2026-04-26"];

  beforeAll(async () => {
    prisma = new PrismaClient({ datasourceUrl: uri });
    repository = new DailyLogRepository(prisma);
    service = new DailyLogService(repository);
    server = new ApolloServer<GraphQLContext>({
      typeDefs: ["type Query { _empty: String } type Mutation { _empty: String }", dailyLogTypeDefs],
      resolvers: dailyLogResolvers,
    });
    await prisma.$runCommandRaw({
      createIndexes: "DailyLog", indexes: [{ key: { userId: 1, dateKey: 1 }, name: "DailyLog_userId_dateKey_key", unique: true }]
    });
    await prisma.$runCommandRaw({
      createIndexes: "PageCompletionEvent", indexes: [{ key: { userId: 1, transitionId: 1 }, name: "PageCompletionEvent_userId_transitionId_key", unique: true }]
    });
    // Raw fixture intentionally omits new fields; Prisma create() would supply the new schema fields.
    const createdAt = { $date: "2026-04-25T00:00:00.000Z" };
    await prisma.$runCommandRaw({
      insert: "DailyLog",
      documents: dates.map((dateKey, index) => ({
        userId, dateKey, monthKey: "2026-04", memo: "legacy memo", createdAt, updatedAt: createdAt,
        todos: [{
          id: "legacy-task-" + index, taskId: null, titleSnapshot: null, content: "legacy title", done: false, order: 7,
          createdAt, startedAt: null, scheduledStartAt: null, targetFocusMinutes: 25, pausedAt: null, completedAt: null,
          deviationSeconds: 12, resumeCount: 3, actualFocusSeconds: null, muteReminderDateKey: null,
        }],
        restAccumulatedSeconds: 60, restStartedAt: null, todoCount: 1, doneCount: 0, previewTodos: ["legacy title"],
        ...(index === 1 ? { revision: null } : {}),
      })),
    });
  });

  afterAll(async () => {
    await server?.stop();
    await prisma?.$disconnect();
  });

  /** 실제 세션 문서와 요청의 Bearer token을 연결한 GraphQL 문맥이다. */
  async function sessionFixture() {
    const fixtureId = randomUUID();
    const owner = await prisma.user.create({ data: { email: `${fixtureId}@example.invalid` } });
    const token = `fixture-${fixtureId}`;
    await prisma.session.create({ data: {
      userId: owner.id, token, expiresAt: new Date(Date.now() + 600_000)
    } });
    const contextValue: GraphQLContext = {
      userId: owner.id, prisma,
      request: { id: "integration-fixture", headers: { authorization: `Bearer ${token}` }, log: { warn() {} } } as unknown as GraphQLContext["request"],
      reply: {} as GraphQLContext["reply"],
    };
    return { owner, token, contextValue };
  }

  async function mutate(contextValue: GraphQLContext, query: string, variables: Record<string, unknown>) {
    const response = await server.executeOperation({ query, variables }, { contextValue });
    if (response.body.kind !== "single") throw new Error("Unexpected integration GraphQL response");
    return response.body.singleResult;
  }

  it("missing와 명시적 null revision 레거시 로그에서 동일한 페이지 ID로 안전하게 첫 변경을 저장한다", async () => {
    for (const [index, dateKey] of dates.entries()) {
      const initial = (await repository.findByDate(userId, dateKey))!;
      expect(initial.revision).toBeNull();
      expect(initial.pages).toEqual([]);
      const legacyPage = normalizeDatePages(initial).pages[0];
      expect(legacyPage.id).toBe("legacy:" + initial.id);
      const updated = await service.updateTodoContent({ userId, dateKey, todoId: "legacy-task-" + index, content: "edited title" });
      expect(updated.revision).toBe(1);
      expect(updated.pages).toEqual([legacyPage]);
      expect(updated.todos[0]).toMatchObject({
        id: "legacy-task-" + index, pageId: legacyPage.id, content: "edited title", order: 7,
        targetFocusMinutes: 25, deviationSeconds: 12, resumeCount: 3,
      });
      expect(updated.memo).toBe("legacy memo");
      expect(updated.restAccumulatedSeconds).toBe(60);
      expect(updated.previewTodos).toEqual(["edited title"]);
    }
  });

  it("stale revision의 저장을 거부하고 실제 동시 변경에서 최신 추가·수정 결과를 보존한다", async () => {
    const dateKey = dates[0];
    const before = (await repository.findByDate(userId, dateKey))!;
    await service.updateTodoContent({ userId, dateKey, todoId: "legacy-task-0", content: "latest" });
    await expect(repository.replaceTodos(userId, dateKey, before.todos, before)).rejects.toThrow("DAILY_LOG_CONFLICT");
    await Promise.all([
      service.addTodo({ userId, dateKey, content: "parallel addition" }),
      service.updateTodoContent({ userId, dateKey, todoId: "legacy-task-0", content: "parallel edit" }),
    ]);
    const current = (await repository.findByDate(userId, dateKey))!;
    expect(current.todos.map((todo) => todo.content)).toEqual(["parallel edit", "parallel addition"]);
    expect(current.todoCount).toBe(2);
    expect(current.previewTodos).toEqual(["parallel edit", "parallel addition"]);
  });

  it("여러 날짜의 변경을 같은 transaction에 저장했다가 실패하면 모두 되돌린다", async () => {
    const before = await Promise.all(dates.map((dateKey) => repository.findByDate(userId, dateKey)));
    await expect(prisma.$transaction(async (tx) => {
      const writer = new DailyLogRepository(tx);
      for (const dateKey of dates) {
        const log = (await writer.findByDate(userId, dateKey))!;
        await writer.replaceTodos(userId, dateKey, log.todos.map((todo) => ({ ...todo, content: "must roll back" })), log);
      }
      throw new Error("TEST_ROLLBACK");
    })).rejects.toThrow("TEST_ROLLBACK");
    const after = await Promise.all(dates.map((dateKey) => repository.findByDate(userId, dateKey)));
    expect(after).toEqual(before);
  });

  it("마지막 항목의 실제 완료와 페이지 완료 이력을 원자적으로 저장하고 중복 완료 사건을 만들지 않는다", async () => {
    const dateKey = dates[1];
    const action = { userId, dateKey, todoId: "legacy-task-1" };
    const result = await service.completeTodo(action);
    await service.completeTodo(action);
    const events = await prisma.pageCompletionEvent.findMany({ where: { userId, dateKey } });
    expect(result.doneCount).toBe(1);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ pageId: result.todos[0].pageId, transitionId: expect.any(String) });
  });

  it("기존 flat GraphQL 호출은 활성 세션에 저장되고 그 세션이 종료되면 이미 인증된 문맥에서도 신규 기록 및 기존 할 일 변경이 거부된다", async () => {
    const { owner, token, contextValue } = await sessionFixture();
    const dateKey = "2026-04-27";
    const addQuery = `mutation Add($input: AddTodoInput!) {
      addTodo(input: $input) { todos { id content done startedAt } todoCount doneCount }
    }`;
    const added = await mutate(contextValue, addQuery, { input: { dateKey, content: "legacy client fixture" } });
    expect(added.errors).toBeUndefined();
    expect(added.data?.addTodo).toMatchObject({ todoCount: 1, doneCount: 0, todos: [{ id: expect.any(String), content: "legacy client fixture", done: false, startedAt: null }] });
    const addedLog = (await repository.findByDate(owner.id, dateKey))!;
    const todoId = addedLog.todos[0].id;
    const startQuery = `mutation Start($input: TodoActionInput!) { startTodo(input: $input) { todos { id startedAt } } }`;
    const started = await mutate(contextValue, startQuery, { input: { dateKey, todoId } });
    expect(started.errors).toBeUndefined();
    expect(started.data?.startTodo).toMatchObject({ todos: [{ id: todoId, startedAt: expect.any(String) }] });
    const current = (await repository.findByDate(owner.id, dateKey))!;
    await prisma.session.deleteMany({ where: { userId: owner.id, token } });

    const lateAdd = await mutate(contextValue, addQuery, { input: { dateKey: "2026-04-28", content: "late fixture" } });
    expect(lateAdd.errors?.[0].extensions?.code).toBe("UNAUTHORIZED");
    const latePause = await mutate(contextValue, `mutation Pause($input: TodoActionInput!) { pauseTodo(input: $input) { todos { id pausedAt } } }`, {
      input: { dateKey, todoId }
    });
    expect(latePause.errors?.[0].extensions?.code).toBe("UNAUTHORIZED");
    expect(await prisma.dailyLog.count({ where: { userId: owner.id } })).toBe(1);
    expect(await repository.findByDate(owner.id, dateKey)).toEqual(current);
  });

  it("존재하지 않는 계정의 이전 인증 문맥에서는 레거시 날짜 메모 저장으로도 사용자 기록을 재생성할 수 없다", async () => {
    const { owner, contextValue } = await sessionFixture();
    // 계정 삭제는 세션과 계정을 함께 종료한다. 해당 문맥은 이미 요청에서 확보한 것으로 간주한다.
    await prisma.$transaction(async (tx) => {
      await tx.session.deleteMany({ where: { userId: owner.id } });
      await tx.user.delete({ where: { id: owner.id } });
    });
    const rejected = await mutate(contextValue, `mutation Memo($input: UpsertDailyLogInput!) { upsertDailyLog(input: $input) { memo } }`, {
      input: { dateKey: "2026-04-28", memo: "fixture memo" }
    });
    expect(rejected.errors?.[0].extensions?.code).toBe("UNAUTHORIZED");
    expect(await prisma.dailyLog.count({ where: { userId: owner.id } })).toBe(0);
  });

  it("페이지 이동은 소유자의 같은 버전에서 한 번만 저장되고 취소하면 기존 순서가 복원된다", async () => {
    const { owner, contextValue } = await sessionFixture();
    const other = await sessionFixture();
    const dateKey = "2026-04-30";
    for (const content of ["one", "two", "three"]) {
      await service.addTodoToPage({ userId: owner.id, dateKey, content });
    }
    const before = (await repository.findByDate(owner.id, dateKey))!;
    const sourcePageId = before.pages[0].id;
    const todoIds = [before.todos[0].id, before.todos[2].id];
    const input = { dateKey, sourcePageId, todoIds, expectedRevision: before.revision };
    const query = `mutation Move($input: MovePageTodosInput!) {
      movePageTodos(input: $input) { revision pages { id todoCount } todos { id pageId order } }
    }`;
    const foreign = await mutate(other.contextValue, query, { input });
    expect(foreign.errors?.[0].extensions?.code).toBe("BAD_USER_INPUT");
    const results = await Promise.all([mutate(contextValue, query, { input }), mutate(contextValue, query, { input })]);
    expect(results.filter(result => !result.errors)).toHaveLength(1);
    expect(results.find(result => result.errors)?.errors?.[0].extensions?.code).toBe("CONFLICT");
    const after = (await repository.findByDate(owner.id, dateKey))!;
    expect(after.pages).toHaveLength(2);
    expect(after.revision).toBe(before.revision! + 1);
    expect(after.previewTodos).toEqual(["two", "one", "three"]);
    const undo = await mutate(contextValue, query, { input: {
      ...input, sourcePageId: after.pages[1].id, targetPageId: sourcePageId, expectedRevision: after.revision,
      targetOrderIds: before.todos.map(todo => todo.id), removeEmptySource: true,
    } });
    expect(undo.errors).toBeUndefined();
    const restored = (await repository.findByDate(owner.id, dateKey))!;
    expect(restored.todos).toEqual(before.todos);
    expect(restored.pages).toEqual(before.pages);
    expect(restored.previewTodos).toEqual(before.previewTodos);
    expect(await prisma.pageCompletionEvent.count({ where: { userId: owner.id } })).toBe(0);
  });
});
