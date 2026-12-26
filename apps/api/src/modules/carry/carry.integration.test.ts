import { randomUUID } from "node:crypto";
import { ApolloServer } from "@apollo/server";
import type { GraphQLContext } from "../../graphql/context.js";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ThoughtRepository } from "../thought/thought.repository.js";
import { RecapService } from "../recap/recap.service.js";
import { CarryRepository } from "./carry.repository.js";

const url = process.env.DAYLO_TEST_MONGO_URL;
const local = !!url && /^mongodb:\/\/127\.0\.0\.1:\d+\/daylo_test_[a-zA-Z0-9_-]+\?replicaSet=daylo-test-rs$/.test(url);

describe.runIf(local)("TodoCarry isolated Mongo integration", () => {
  const dateKey = "2026-12-31", targetDateKey = "2027-01-01";
  let db: PrismaClient, repo: CarryRepository;
  beforeAll(async () => {
    db = new PrismaClient({ datasourceUrl: url! });
    await db.$runCommandRaw({ createIndexes: "DailyLog", indexes: [{ key: { userId: 1, dateKey: 1 }, name: "DailyLog_userId_dateKey_key", unique: true }] });
    await db.$runCommandRaw({ createIndexes: "ThoughtQuota", indexes: [{ key: { userId: 1 }, name: "ThoughtQuota_userId_key", unique: true }] });
    repo = new CarryRepository(db, "Asia/Seoul");
  });
  afterAll(async () => { await db?.$disconnect(); });

  async function fixture() {
    const sessionToken = randomUUID();
    const { id: userId } = await db.user.create({ data: { email: sessionToken + "@example.invalid" } });
    await db.session.create({ data: { userId, token: sessionToken, expiresAt: new Date(Date.now() + 600_000) } });
    const todos = ["A", "B", "C", "D"].map((content, order) => ({
      id: randomUUID(), content, order, createdAt: new Date(), done: order === 1,
      deviationSeconds: 4, resumeCount: 1, targetFocusMinutes: 15,
      scheduledStartAt: new Date("2026-12-30T17:30:00Z"), muteReminderDateKey: dateKey,
      startedAt: order === 3 ? new Date() : null,
    }));
    const source = await db.dailyLog.create({ data: {
      userId, dateKey, monthKey: "2026-12", todos, memo: "memo", restAccumulatedSeconds: 25,
      todoCount: 4, doneCount: 1, previewTodos: ["A", "B", "C"],
    } });
    const input = { dateKey, targetDateKey, targetPageId: null, todoIds: [todos[2].id, todos[0].id], expectedRevision: 0, requestId: randomUUID() };
    const logs = () => db.dailyLog.findMany({ where: { userId }, orderBy: { dateKey: "asc" } });
    return { owner: { userId, sessionToken }, input, logs, source };
  }

  it("레거시 페이지의 미완료만 순서대로 옮기고 현지 예약을 유지하며 원복한다", async () => {
    const { owner, input, logs, source } = await fixture();
    const result = await repo.carry(owner, input);
    expect(result.titles).toEqual(["A", "C"]);
    const [before, after] = await logs();
    expect(before).toMatchObject({ todoCount: 2, doneCount: 1, memo: "memo", restAccumulatedSeconds: 25 });
    expect(after.todos[0]).toMatchObject({ id: source.todos[0].id, scheduledStartAt: new Date("2026-12-31T17:30:00Z"), targetFocusMinutes: 15, resumeCount: 1 });
    expect((await repo.list(owner.userId, dateKey))[0].canUndo).toBe(true);
    expect((await repo.undo(owner, result.id)).undone).toBe(true);
    const [restored, empty] = await logs();
    expect(restored.todos).toEqual(source.todos.map(todo => ({ ...todo, pageId: "legacy:" + source.id })));
    expect(empty).toMatchObject({ todos: [], pages: [], todoCount: 0 });
  });

  it("같은 요청을 한 번만 적용하고 중간 페이지에 추가한 뒤 원문 링크도 새 위치를 가리킨다", async () => {
    const { owner, input, logs, source } = await fixture();
    const thought = await db.thoughtRecord.create({ data: {
      userId: owner.userId, clientRecordId: randomUUID(), recordedDateKey: dateKey, targetDateKey: dateKey,
      timezone: "Asia/Seoul", sourceText: "A", mode: "new", state: "committed", fingerprint: "test",
      result: [{ title: "A", todoId: input.todoIds[1], dateKey, status: "created" }],
    } });
    const pages = ["first","second"].map((id, order) => ({ id, order, createdAt: new Date() }));
    await db.dailyLog.create({ data: {
      userId: owner.userId, dateKey: targetDateKey, monthKey: "2027-01", pages,
      todos: pages.map(page => ({ ...source.todos[0], id: randomUUID(), pageId: page.id, content: page.id, order: page.order })),
      previewTodos: ["first","second"], todoCount: 2,
    } });
    const request = { ...input, targetPageId: "first" };
    const [one, two] = await Promise.all([repo.carry(owner, request), repo.carry(owner, request)]);
    expect(one).toEqual(two);
    expect((await logs())[1].todos.map(todo => todo.content)).toEqual(["first","A","C","second"]);
    const archive = new ThoughtRepository(db, 20);
    expect((await archive.linkedTodos(owner.userId, thought.id))[0]).toMatchObject({ dateKey: targetDateKey, pageId: "first", linkState: "active" });
    await expect(archive.undo(owner, thought.id)).rejects.toThrow("THOUGHT_UNDO_CONFLICT");
    await repo.undo(owner, one.id);
    expect((await repo.list(owner.userId, dateKey))[0]).toMatchObject({ undone: true, canUndo: false });
    expect((await repo.carry(owner, request)).undone).toBe(true);
    expect((await archive.linkedTodos(owner.userId, thought.id))[0].dateKey).toBe(dateKey);
  });

  it("동시 이월과 편집 이후 취소, 다른 계정, 만료 세션, 완료·집중 중인 항목을 차단한다", async () => {
    const { owner, input, logs, source } = await fixture();
    for (const index of [1, 3]) {
      await expect(repo.carry(owner, { ...input, todoIds: [source.todos[index].id] })).rejects.toThrow("CARRY_CONFLICT");
    }
    await expect(repo.carry({ ...owner, sessionToken: "invalid" }, input)).rejects.toThrow("UNAUTHORIZED");
    await expect(repo.carry(owner, { ...input, targetPageId: "gone" })).rejects.toThrow("CARRY_CONFLICT");
    expect(await logs()).toHaveLength(1);
    const results = await Promise.allSettled([repo.carry(owner, input), repo.carry(owner, { ...input, requestId: randomUUID() })]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const [one] = await repo.list(owner.userId, dateKey);
    await expect(repo.undo((await fixture()).owner, one.id)).rejects.toThrow("CARRY_CONFLICT");
    const target = (await logs())[1];
    await db.dailyLog.update({ where: { id: target.id }, data: { memo: "new", revision: { increment: 1 } } });
    expect((await repo.list(owner.userId, dateKey))[0].canUndo).toBe(false);
    await expect(repo.undo(owner, one.id)).rejects.toThrow("CARRY_CONFLICT");
    expect((await logs())[1]).toMatchObject({ memo: "new", todoCount: 2 });
  });

  it("생각만 남긴 날의 첫 행동을 본인이 한 번만 다음 날에 추가하고 취소한다", async () => {
    const { owner, input, logs, source } = await fixture();
    const { userId } = owner;
    await db.dailyLog.delete({ where: { id: source.id } });
    const wish = "영어 공부 다시 시작하고 싶다.";
    for (const recordedDateKey of ["2026-12-29", "2026-12-30", dateKey]) {
      await db.thoughtRecord.create({ data: {
        userId, clientRecordId: randomUUID(), recordedDateKey, targetDateKey: recordedDateKey,
        timezone: "Asia/Seoul", sourceText: recordedDateKey === dateKey ? "산책했다." : wish,
        mode: "new", state: "no_tasks", fingerprint: "test",
      } });
    }
    const archive = new ThoughtRepository(db, 20);
    const day = await archive.archive(userId, 30, null, dateKey);
    expect(day.items.map(row => row.recordedDateKey)).toEqual([dateKey]);
    const title = "영어 단어 10개 읽기";
    const recap = new RecapService(db, 5, async () => ({
      summary: "산책했다.", suggestions: [], reflection: { index: 0, source: wish, title },
    }));
    const saved = await recap.generate(owner, dateKey, true);
    expect(saved.reflection).toMatchObject({ title, days: 2 });
    const req = { ...input, todoIds: [], thoughtSuggestionId: saved.reflection!.id };
    await expect(repo.carry(owner, { ...req, targetDateKey: "2027-01-02" })).rejects.toThrow("INVALID_CARRY");
    await expect(repo.carry(owner, { ...req, thoughtSuggestionId: randomUUID() })).rejects.toThrow("CARRY_CONFLICT");
    await expect(repo.carry((await fixture()).owner, req)).rejects.toThrow("CARRY_CONFLICT");
    expect(await logs()).toHaveLength(0);
    const added = await repo.carry(owner, req);
    expect(added.thoughtSuggestionId).toBe(req.thoughtSuggestionId);
    expect(await repo.carry(owner, req)).toEqual(added);
    expect((await logs())[1].todos.map(t => t.content)).toEqual([title]);
    expect((await recap.read(userId, dateKey))?.reflection).toBeNull();
    await repo.undo(owner, added.id);
    expect((await logs()).flatMap(row => row.todos)).toHaveLength(0);
    expect((await recap.read(userId, dateKey))?.reflection?.id).toBe(req.thoughtSuggestionId);
  });

  async function planFixture() {
    const base = await fixture();
    const recap = new RecapService(db, 5, async () => ({ summary: "회고", suggestions: [
      { pendingIndex: 0, title: "설명 작성" }, { pendingIndex: 0, title: "최종 검토" },
    ] }));
    const { suggestions } = await recap.generate(base.owner, dateKey);
    const picks = suggestions.map(({ id, title }) => ({ id, title }));
    return { ...base, picks };
  }

  it("추천과 기존 할 일을 함께 저장하고 취소할 때 원본은 그대로 두고 파생 항목만 제거한다", async () => {
    const { owner, input, logs, source, picks } = await planFixture();
    const request = { ...input, todoIds: [source.todos[2].id], suggestions: [{ ...picks[0], title: " 설명 초안 작성 " }, picks[1]] };
    const receipt = await repo.carry(owner, request);
    expect(receipt.sourceTodoIds).toEqual([source.todos[0].id]);
    expect(receipt.titles).toEqual(["설명 초안 작성", "최종 검토", "C"]);
    expect(await repo.carry(owner, request)).toEqual(receipt);
    const [before, after] = await logs();
    expect(before.todos.map(item => item.content)).toEqual(["A", "B", "D"]);
    expect(after.todos[2].id).toBe(source.todos[2].id);
    expect(after.todos[1].id).not.toBe(source.todos[0].id);
    expect(after.todos[1]).toMatchObject({ scheduledStartAt: null, targetFocusMinutes: null, deviationSeconds: 0, resumeCount: 0, done: false });
    await repo.undo(owner, receipt.id);
    const [restored, empty] = await logs();
    expect(restored.todos).toEqual(source.todos.map(todo => ({ ...todo, pageId: "legacy:" + source.id })));
    expect(empty).toMatchObject({ todos: [], pages: [], todoCount: 0 });
  });

  it("등록된 GraphQL 스키마에서 저장한 추천을 읽고 선택·추가·취소한다", async () => {
    const { typeDefs, resolvers } = await import("../../graphql/schema.js");
    const server = new ApolloServer<GraphQLContext>({ typeDefs, resolvers });
    const { owner, picks, input } = await planFixture();
    const contextValue = {
      userId: owner.userId, prisma: db,
      request: { headers: { authorization: "Bearer " + owner.sessionToken }, log: { warn() {} } },
      reply: {},
    } as unknown as GraphQLContext;
    async function execute(query: string, variables: Record<string, unknown>) {
      const response = await server.executeOperation({query, variables}, {contextValue});
      if (response.body.kind !== "single") throw new Error("Unexpected GraphQL response");
      expect(response.body.singleResult.errors).toBeUndefined();
      return response.body.singleResult.data;
    }
    try {
      const before = await execute(`query($date:String!){
        activityDates(monthKey:"2026-12")
        dailyRecap(dateKey:$date){ stale suggestions { id title } }
      }`, {date:dateKey});
      expect(before).toMatchObject({activityDates: [dateKey], dailyRecap:{stale:false, suggestions:picks}});
      const saved = await execute(`mutation($input:CarryTodosInput!){
        carryTodos(input:$input){id titles sourceTodoIds canUndo}
      }`, {input:{...input,todoIds:[],suggestions:[picks[0]]}});
      expect(saved).toMatchObject({carryTodos:{titles:[picks[0].title],canUndo:true}});
      const receipt = saved?.carryTodos as {id:string};
      const restored = await execute("mutation($id:ID!){undoTodoCarry(id:$id){undone}}", {id:receipt.id});
      expect(restored).toMatchObject({undoTodoCarry:{undone:true}});
    } finally {
      await server.stop();
    }
  });

  it("목적일의 미완료 제목과 예약 시각이 같으면 전체를 거절한다", async () => {
    const { owner, input, logs, source } = await fixture();
    await db.dailyLog.create({ data: {
      userId: owner.userId, dateKey: targetDateKey, monthKey: "2027-01",
      todos: [{ ...source.todos[0], id: randomUUID(), content: "  ａ ", scheduledStartAt: new Date("2026-12-31T17:30:12Z") }],
      previewTodos: ["a"], todoCount: 1,
    } });
    await expect(repo.carry(owner, input)).rejects.toThrow("CARRY_DUPLICATE");
    expect((await logs()).map(log => log.todoCount)).toEqual([4, 1]);
    expect(await repo.list(owner.userId, dateKey)).toEqual([]);
  });

  it("추천만 적용한 원본의 재이월을 막고 취소하면 다시 선택할 수 있다", async () => {
    const { owner, input, logs, source, picks } = await planFixture();
    const request = { ...input, todoIds: [], suggestions: picks };
    await expect(repo.carry(owner, { ...request, targetDateKey: "2027-01-02" })).rejects.toThrow("INVALID_CARRY");
    await expect(repo.carry(owner, { ...request, todoIds: [source.todos[0].id] })).rejects.toThrow("CARRY_CONFLICT");
    await expect(repo.carry(owner, { ...request, suggestions: [picks[0], { ...picks[1], title: " 설명   작성 " }] })).rejects.toThrow("CARRY_DUPLICATE");
    const receipt = await repo.carry(owner, request);
    const [before, after] = await logs();
    expect(before.todoCount).toBe(4);
    expect(after.todoCount).toBe(2);
    const next = { ...input, requestId: randomUUID(), expectedRevision: before.revision };
    await expect(repo.carry(owner, next)).rejects.toThrow("CARRY_CONFLICT");
    await expect(repo.carry(owner, { ...next, todoIds: [], suggestions: picks })).rejects.toThrow("CARRY_CONFLICT");
    await repo.undo(owner, receipt.id);
    const result = await repo.carry(owner, { ...next, expectedRevision: (await logs())[0].revision });
    expect(result.titles).toEqual(["A", "C"]);
  });

  it("정리된 원문이 추가되어 회고가 오래된 경우 추천과 원본을 모두 저장하지 않는다", async () => {
    const { owner, input, logs, source, picks } = await planFixture();
    await db.thoughtRecord.create({ data: {
      userId: owner.userId, clientRecordId: randomUUID(), recordedDateKey: dateKey, targetDateKey: dateKey,
      timezone: "Asia/Seoul", sourceText: "새 기록", mode: "new", state: "no_tasks", fingerprint: "fixture",
    } });
    await expect(repo.carry(owner, { ...input, todoIds: [source.todos[2].id], suggestions: picks })).rejects.toThrow("CARRY_CONFLICT");
    expect(await logs()).toHaveLength(1);
    expect(await repo.list(owner.userId, dateKey)).toEqual([]);
  });
});
