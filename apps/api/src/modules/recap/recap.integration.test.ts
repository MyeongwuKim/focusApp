import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { RecapService, currentSuggestions, currentReflection } from "./recap.service.js";
import { summarizeDay } from "./recap-ai.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { BreakdownService } from "../breakdown/breakdown.service.js";
import { dailyLogResolvers } from "../daily-log/daily-log.resolver.js";
import { executionResolvers } from "../execution/execution.resolver.js";

const url = process.env.DAYLO_TEST_MONGO_URL;
const allowed = Boolean(url && /^mongodb:\/\/127\.0\.0\.1:\d+\/daylo_test_[a-zA-Z0-9_-]+\?replicaSet=daylo-test-rs$/.test(url));
const suite = allowed ? describe : describe.skip;
const dateKey = "2026-12-10";

suite("하루 회고 · 격리 Mongo 및 모의 OpenAI", () => {
  let db: PrismaClient;

  beforeAll(async () => {
    db = new PrismaClient({ datasourceUrl: url! });
    await db.$runCommandRaw({ createIndexes: "ThoughtQuota", indexes: [{ key: { userId: 1 }, name: "ThoughtQuota_userId_key", unique: true }] });
  });
  afterAll(async () => { await db?.$disconnect(); });

  async function fixture() {
    const sessionToken = randomUUID();
    const { id: userId } = await db.user.create({ data: { email: sessionToken + "@example.invalid" } });
    await db.session.create({ data: { token: sessionToken, userId, expiresAt: new Date(Date.now() + 60_000) } });
    await db.thoughtRecord.create({ data: {
      userId, clientRecordId: randomUUID(), recordedDateKey: dateKey, sourceText: "꽃을 보았다.",
      targetDateKey: dateKey, mode: "new", timezone: "Asia/Seoul", state: "no_tasks", fingerprint: "fixture",
    } });
    return { sessionToken, userId };
  }

  it("미정리 원문만 있으면 AI를 호출하지 않으며 다른 기록을 회고할 때도 미정리 원문을 보내지 않는다", async () => {
    const owner = await fixture();
    const { userId } = owner;
    await db.thoughtRecord.updateMany({ where: { userId }, data: { state: "saved", sourceText: "집중 중 남긴 생각" } });
    await db.thoughtRecord.create({ data: {
      userId, clientRecordId: randomUUID(), sourceText: "비공개 산책을 하고 싶다.", recordedDateKey: "2026-12-09",
      targetDateKey: dateKey, mode: "new", timezone: "Asia/Seoul", state: "saved", fingerprint: "fixture",
    } });
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      const payload = JSON.parse(String(init.body)).input[1].content;
      expect(JSON.parse(payload)).toMatchObject({ notes: ["정리를 마친 기록."] });
      expect(payload).not.toContain("집중 중");
      expect(payload).not.toContain("비공개");
      return Response.json({
        status: "completed", output: [{ content: [{ type: "output_text", text: '{"plans":[],"done":[],"pending":[],"notes":[0]}' }] }],
      });
    });
    const service = new RecapService(db, 2, facts => summarizeDay(facts, { apiKey: "fake", model: "fake", fetcher }));
    await expect(service.generate(owner, dateKey, true)).rejects.toThrow("RECAP_EMPTY");
    expect(fetcher).not.toHaveBeenCalled();
    expect(await db.thoughtQuota.findUnique({ where: { userId } })).toBeNull();
    await db.thoughtRecord.create({ data: {
      userId, clientRecordId: randomUUID(), sourceText: "정리를 마친 기록.", recordedDateKey: dateKey,
      targetDateKey: dateKey, mode: "new", timezone: "Asia/Seoul", state: "no_tasks", fingerprint: "fixture",
    } });
    const saved = await service.generate(owner, dateKey, true);
    expect(saved.summary).toContain("정리를 마친 기록.");
    await db.thoughtRecord.updateMany({ where: { userId, state: "saved" }, data: { sourceText: "비공개 메모 변경" } });
    expect(await service.generate(owner, dateKey, true)).toEqual(saved);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("중복 생성을 막고 원문 변경 후 실패해도 직전 회고를 보존한다", async () => {
    const owner = await fixture();
    const fetcher = vi.fn(async () => Response.json({
      status: "completed", output: [{ content: [{ type: "output_text", text: '{"plans":[],"done":[],"pending":[],"notes":[0]}' }] }],
    }));
    const service = new RecapService(db, 3, facts => summarizeDay(facts, { apiKey: "fake", model: "fake", fetcher }));
    expect(await service.read(owner.userId, dateKey)).toBeNull();
    await Promise.allSettled([service.generate(owner, dateKey), service.generate(owner, dateKey)]);
    const saved = await service.generate(owner, dateKey);
    expect(saved.summary).toContain("꽃을 보았다.");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(await service.read((await fixture()).userId, dateKey)).toBeNull();
    await db.thoughtRecord.updateMany({ where: { userId: owner.userId }, data: { sourceText: "물을 주었다." } });
    fetcher.mockRejectedValueOnce(new Error("비공개"));
    await expect(service.generate(owner, dateKey)).rejects.toThrow("RECAP_AI_FAILED");
    expect(await service.read(owner.userId, dateKey)).toEqual({ ...saved, stale: true });
    expect((await service.generate(owner, dateKey)).summary).toContain("물을 주었다.");
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("완료와 미완료를 분리하고 실제 완료한 페이지, 확정된 집중 시간, 이월 건수를 집계한다", async () => {
    const owner = await fixture();
    const { userId } = owner;
    const base = { createdAt: new Date(), deviationSeconds: 0, resumeCount: 0 };
    await db.dailyLog.create({ data: {
      userId, dateKey, monthKey: dateKey.slice(0, 7), pages: [], previewTodos: [],
      stoppedFocusSeconds: 125, restAccumulatedSeconds: 90,
      todos: [
        { ...base, id: "a", content: "운동", order: 0, done: true, actualFocusSeconds: 180 },
        { ...base, id: "b", content: "산책", order: 1, done: false, startedAt: new Date(0), pausedAt: new Date(110_000), deviationSeconds: 50 },
        { ...base, id: "c", content: "요리", order: 2, done: false, startedAt: new Date(0) },
      ],
    } });
    await db.pageCompletionEvent.createMany({ data: ["a", "a", "b"].map(pageId => ({
      userId, dateKey, pageId, occurredAt: new Date(), occurrenceDateKey: dateKey, transitionId: randomUUID(),
    })) });
    await db.todoCarry.create({ data: {
      id: randomUUID(), userId, dateKey, targetDateKey: "2026-12-11", targetPageId: "test",
      fingerprint: "test", createdPage: false, sourceRevision: 1, targetRevision: 1, items: [{ id: "d" }],
    } });
    const summarize = vi.fn(async () => ({ summary:"회고", suggestions: [] }));
    await new RecapService(db, 1, summarize).generate(owner, dateKey);
    expect(summarize).toHaveBeenCalledWith({
      eligible: [], done: ["운동"], pending: ["산책", "요리"], focusSeconds: 365, restSeconds: 90, pages: 2, carried: 1, notes: ["꽃을 보았다."],
    });
  });

  it("하위 체크는 회고를 재사용하고 Flow와 위젯 완료는 상위와 확정된 집중·휴식만 갱신한다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Date.parse(`${dateKey}T04:00:00Z`);
    vi.setSystemTime(start);
    try {
      const owner = await fixture();
      const { userId, sessionToken } = owner;
      const ctx: GraphQLContext = {
        userId, prisma: db,
        request: { headers: { authorization: "Bearer " + sessionToken }, log: { warn() {} } } as unknown as GraphQLContext["request"],
        reply: {} as GraphQLContext["reply"],
      };
      const pageId = randomUUID();
      const todos = ["자료 정리", "문서 작성"].map((content, order) => ({
        id: randomUUID(), pageId, content, order, done: false, createdAt: new Date(),
        deviationSeconds: 0, resumeCount: 0,
      }));
      await db.dailyLog.create({ data: {
        userId, dateKey, monthKey: dateKey.slice(0, 7), todos, todoCount: 2, previewTodos: [],
        pages: [{ id: pageId, order: 0, createdAt: new Date() }],
      } });
      const summarize = vi.fn(async () => ({ summary: "회고", suggestions: [] }));
      const service = new RecapService(db, 3, summarize);
      const original = await service.generate(owner, dateKey);
      const breakdown = new BreakdownService(db, 1, vi.fn());
      const first = { dateKey, todoId: todos[0].id };
      const split = await breakdown.apply(owner, {
        ...first, requestId: randomUUID(), expectedRevision: 0, titles: ["이전 자료 확인"],
      });
      const checked = await breakdown.check(owner, {
        ...first, requestId: randomUUID(), expectedRevision: split.revision,
        subtaskId: split.todos[0].subtasks[0].id, done: true,
      });
      expect(checked).toMatchObject({ doneCount: 0, todoCount: 2 });
      expect(await service.generate(owner, dateKey)).toEqual(original);

      const { startFlow, controlFlow } = executionResolvers.Mutation;
      const flow = await startFlow(null, { input: {
        dateKey, pageId, requestId: randomUUID(), expectedRevision: checked.revision,
      } }, ctx);
      if (!flow || !("sessionId" in flow)) throw new Error("missing flow");
      const complete = {
        sessionId: flow.sessionId, currentTodoId: first.todoId, version: 1, expectedRevision: checked.revision,
        action: "COMPLETE", requestId: randomUUID(),
      };
      await controlFlow(null, { input: complete }, ctx);
      await controlFlow(null, { input: complete }, ctx);
      const daily = dailyLogResolvers.Mutation;
      const input = { dateKey, todoId: todos[1].id };
      await daily.startTodo(null, { input }, ctx);
      vi.setSystemTime(start + 15_000);
      await daily.pauseTodo(null, { input }, ctx);
      await daily.startRestSession(null, { input: { dateKey } }, ctx);
      vi.setSystemTime(start + 25_000);
      await daily.stopRestSession(null, { input: { dateKey } }, ctx);
      const resumed = await daily.resumeTodo(null, { input }, ctx);
      vi.setSystemTime(start + 40_000);
      const widget = { ...input, pageId, expectedRevision: resumed.revision ?? 0, timeZone: "Asia/Seoul" };
      const log = await daily.completeWidgetTodo(null, { input: widget }, ctx);
      expect(log).toMatchObject({ doneCount: 2, todoCount: 2, restAccumulatedSeconds: 10 });
      await expect(daily.completeWidgetTodo(null, { input: widget }, ctx)).rejects.toMatchObject({
        extensions: { code: "CONFLICT" },
      });
      expect(await executionResolvers.Query.activeFlow(null, {}, ctx)).toBeNull();
      expect(await db.pageCompletionEvent.count({ where: { userId, pageId } })).toBe(1);
      expect(await service.read(userId, dateKey)).toMatchObject({ stale: true });
      expect(summarize).toHaveBeenCalledTimes(1);
      const updated = await service.generate(owner, dateKey);
      expect(summarize).toHaveBeenLastCalledWith({
        done: ["자료 정리", "문서 작성"], pending: [], eligible: [], pages: 1,
        focusSeconds: 30, restSeconds: 10, carried: 0, notes: ["꽃을 보았다."],
      });
      expect(await service.generate(owner, dateKey)).toEqual(updated);
      expect(summarize).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("시간만 남은 날은 별도 AI 요청 없이 회고를 저장하고 같은 기록에 재사용한다", async () => {
    const owner = await fixture();
    const { userId } = owner;
    await db.thoughtRecord.updateMany({ where: { userId }, data: {
      recordedDateKey: "2026-12-09", state: "no_tasks", sourceText: "나중에 영어 공부를 하고 싶다.",
    } });
    await db.dailyLog.create({ data: {
      userId, dateKey, monthKey: dateKey.slice(0, 7), pages: [], previewTodos: [], todos: [],
      stoppedFocusSeconds: 120, restAccumulatedSeconds: 30,
    } });
    const summarize = vi.fn(async () => ({ summary: "AI 회고", suggestions: [] }));
    const service = new RecapService(db, 1, summarize);
    const result = await service.generate(owner, dateKey, true);
    expect(result.summary).toContain("집중 2분, 휴식 1분 미만");
    expect(await service.read(userId, dateKey)).toEqual(result);
    expect(await service.generate(owner, dateKey, true)).toEqual(result);
    expect(summarize).not.toHaveBeenCalled();
    expect(await db.thoughtQuota.findUnique({ where: { userId } })).toBeNull();
    await db.dailyLog.updateMany({ where: { userId, dateKey }, data: { restAccumulatedSeconds: 130 } });
    expect(await service.read(userId, dateKey)).toMatchObject({ stale: true });
  });

  it("생성 중에 근거가 변경되면 저장을 거부하고 사용량 한도를 준수한다", async () => {
    const owner = await fixture();
    const service = new RecapService(db, 1, async () => {
      await db.thoughtRecord.updateMany({ where: { userId: owner.userId }, data: { sourceText: "바뀐 원문" } });
      return { summary: "지난 기록", suggestions: [] };
    });
    await expect(service.generate(owner, dateKey)).rejects.toThrow("RECAP_CHANGED");
    expect(await service.read(owner.userId, dateKey)).toBeNull();
    await expect(service.generate(owner, dateKey)).rejects.toThrow("RECAP_LIMIT");
  });

  it("로그아웃 후 늦게 도착한 응답은 저장하지 않는다", async () => {
    const owner = await fixture();
    const service = new RecapService(db, 1, async () => {
      await db.session.delete({ where: { token: owner.sessionToken } });
      return { summary: "응답", suggestions: [] };
    });
    await expect(service.generate(owner, dateKey)).rejects.toThrow("UNAUTHORIZED");
    expect(await service.read(owner.userId, dateKey)).toBeNull();
  });

  it("서버가 원본 ID에 제안을 연결하고 선택 후에는 다시 제안하거나 이월 수에 더하지 않는다", async () => {
    const owner = await fixture();
    const { userId } = owner;
    const todo = { id: randomUUID(), order: 0, content: "포트폴리오 수정", done: false, createdAt: new Date(), deviationSeconds: 0, resumeCount: 0 };
    const log = await db.dailyLog.create({ data: {
      userId, dateKey, monthKey: dateKey.slice(0, 7), pages: [], previewTodos: [], todos: [todo],
    } });
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      const input = JSON.parse(String(init.body)).input[1].content;
      expect(input).not.toContain(todo.id);
      const { eligible, carried } = JSON.parse(input);
      expect(carried).toBe(0);
      const plans = eligible.length ? [{ pendingIndex: 0, source: todo.content, titles: ["화면 캡처하기", "설명 작성하기"] }] : [];
      const text = JSON.stringify({ done: [], pending: [0], notes: [0], plans });
      return Response.json({ status: "completed", output: [{ content: [{ type: "output_text", text }] }] });
    });
    const service = new RecapService(db, 4, facts => summarizeDay(facts, { apiKey: "fake", model: "fake", fetcher }));
    const { suggestions } = await service.generate(owner, dateKey);
    expect(suggestions).toHaveLength(2);
    expect(suggestions[0]).toMatchObject({ todoId: todo.id, title: "화면 캡처하기" });
    expect((await service.generate(owner, dateKey)).suggestions).toEqual(suggestions);
    const latest = () => db.$transaction(tx => currentSuggestions(tx, userId, dateKey));
    expect(await latest()).toEqual(suggestions);
    await db.dailyLog.update({ where: {id: log.id}, data: { todos: [{ ...todo, id: randomUUID() }] } });
    expect(await latest()).toEqual([]);
    await db.dailyLog.update({ where: {id: log.id}, data: { todos: [todo] } });
    const carry = await db.todoCarry.create({ data: {
      id: randomUUID(), userId, dateKey, targetDateKey: "2026-12-11", targetPageId: "test",
      fingerprint: "test", createdPage: false, sourceRevision: 1, targetRevision: 1, items: [{ id: "d", sourceTodoId: todo.id }],
    } });
    expect(await latest()).toEqual([]);
    expect(await service.read(userId, dateKey)).toMatchObject({ stale: true, suggestions: [] });
    expect((await service.generate(owner, dateKey)).suggestions).toEqual([]);
    await db.todoCarry.update({ where: {id: carry.id}, data: { undone: true } });
    expect((await service.generate(owner, dateKey)).suggestions).toHaveLength(2);
  });
  it("지난 30일 본인의 미실행 희망만 인용하고 다른 날 반복한 수를 검증해 추가·취소를 반영한다", async () => {
    const owner = await fixture();
    const { userId } = owner;
    const source = "영어 공부를 다시 시작하고 싶다.";
    const other = await fixture();
    const insert = async (sourceText: string, day: string, state = "no_tasks", user = userId) => {
      await db.thoughtRecord.create({ data: {
        userId: user, sourceText, state, clientRecordId: randomUUID(), recordedDateKey: day, targetDateKey: day,
        mode: "new", timezone: "Asia/Seoul", fingerprint: "fixture",
        ...(state === "committed" ? { result: [{ start: 0, end: 3 }] } : {}),
      } });
    };
    await insert(source, "2026-11-10");
    await insert(source, "2026-12-03");
    await insert("장보기. " + source, "2026-12-03", "committed");
    await insert(source, "2026-11-09");
    await insert(source, "2026-12-11");
    await insert(source, "2026-12-09", "failed");
    await insert(source, "2026-12-08", "no_tasks", other.userId);
    await insert("친구가 여행을 가고 싶다.", "2026-12-09");
    await insert("운동하고 싶지 않다.", "2026-12-09");
    await insert("공부를 하고 싶다.", "2026-12-09", "committed");
    await insert("mail@example.invalid. 영어 공부를 다시 시작하고 싶다.", "2026-12-09");
    await insert("제주도에 가고 싶다. https://example.invalid", "2026-12-09");
    await insert("010-0000-0000, 등산하고 싶다.", "2026-12-09");
    const legacy = new RecapService(db, 3, async facts => {
      expect(facts.ideas).toBeUndefined();
      return { summary: "당일 회고", suggestions: [] };
    });
    const old = await legacy.generate(owner, dateKey);
    expect(old.reflection).toBeNull();
    expect(await legacy.read(userId, dateKey)).toEqual(old);
    const title = "영어 단어 10개 읽기";
    const fetcher = vi.fn(async () => Response.json({
      status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify({
        done: [], pending: [], notes: [0], plans: [], reflection: { index: 0, source, title },
      }) }] }],
    }));
    const service = new RecapService(db, 3, facts => {
      expect(facts.ideas).toEqual([source]);
      return summarizeDay(facts, { apiKey: "fake", model: "fake", fetcher });
    });
    const saved = await service.generate(owner, dateKey, true);
    expect(saved.reflection).toMatchObject({ sourceText: source, dateKey: "2026-12-03", days: 2, title });
    expect(saved.summary).not.toContain("영어");
    expect(await service.read(userId, dateKey)).toEqual(saved);
    const latest = () => db.$transaction(tx => currentReflection(tx, userId, dateKey));
    const before = await latest();
    expect(before?.ideaId).toBeTruthy();
    const receipt = await db.todoCarry.create({ data: {
      id: randomUUID(), userId, dateKey, targetDateKey: "2026-12-11", targetPageId: "test",
      fingerprint: "test", createdPage: true, sourceRevision: 1, targetRevision: 1,
      items: [{ id: randomUUID(), title, sourceThoughtId: saved.reflection!.id, ideaId: before!.ideaId }],
    } });
    expect(await latest()).toBeNull();
    expect(await service.generate(owner, dateKey, true)).toEqual({ ...saved, reflection: null });
    await db.todoCarry.update({ where: { id: receipt.id }, data: { undone: true } });
    expect(await latest()).toEqual(saved.reflection);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await insert(source, "2026-12-08");
    expect(await latest()).toBeNull();
    const regenerated = await service.generate(owner, dateKey, true);
    expect(regenerated.reflection?.id).not.toEqual(saved.reflection!.id);
    expect((await latest())?.ideaId).toBe(before?.ideaId);
  });

  it("나중 날짜의 회고에서 이미 추가한 희망은 이전 날짜에서도 차단하고 취소하면 복원한다", async () => {
    const owner = await fixture();
    const { userId } = owner;
    const source = "영어 공부를 다시 시작하고 싶다.";
    const title = "영어 단어 10개 읽기";
    await db.thoughtRecord.create({ data: {
      userId, clientRecordId: randomUUID(), recordedDateKey: "2026-12-09", sourceText: source,
      targetDateKey: dateKey, mode: "new", timezone: "Asia/Seoul", state: "no_tasks", fingerprint: "fixture",
    } });
    const service = new RecapService(db, 3, async () => ({
      summary: "꽃을 보았다.", suggestions: [], reflection: { index: 0, source, title },
    }));
    const saved = await service.generate(owner, dateKey, true);
    const latest = () => db.$transaction(tx => currentReflection(tx, userId, dateKey));
    const receipt = await db.todoCarry.create({ data: {
      id: randomUUID(), userId, dateKey: "2026-12-11", targetDateKey: "2026-12-12", targetPageId: "test",
      fingerprint: "test", createdPage: true, sourceRevision: 1, targetRevision: 1,
      items: [{ id: randomUUID(), title, sourceThoughtId: randomUUID(), ideaId: saved.reflection!.ideaId }],
    } });
    expect(await latest()).toBeNull();
    await db.todoCarry.update({ where: { id: receipt.id }, data: { undone: true } });
    expect(await latest()).toEqual(saved.reflection);
  });
});
