import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CarryRepository } from "../carry/carry.repository.js";
import { DailyLogRepository } from "../daily-log/daily-log.repository.js";
import { DailyLogService } from "../daily-log/daily-log.service.js";
import { BreakdownService } from "./breakdown.service.js";

const url = process.env.DAYLO_TEST_MONGO_URL;
const local = !!url && /^mongodb:\/\/127\.0\.0\.1:\d+\/daylo_test_[a-zA-Z0-9_-]+\?replicaSet=daylo-test-rs$/.test(url);

describe.runIf(local)("하위 체크리스트 전용 MongoDB", () => {
  const dateKey = "2026-12-12";
  let db: PrismaClient;
  beforeAll(async () => {
    db = new PrismaClient({ datasourceUrl: url! });
    await db.$runCommandRaw({ createIndexes: "DailyLog", indexes: [{ key: { userId: 1, dateKey: 1 }, name: "DailyLog_userId_dateKey_key", unique: true }] });
    await db.$runCommandRaw({ createIndexes: "ThoughtQuota", indexes: [{ key: { userId: 1 }, name: "ThoughtQuota_userId_key", unique: true }] });
  });
  afterAll(async () => { await db?.$disconnect(); });

  async function fixture() {
    const sessionToken = randomUUID(), todoId = randomUUID();
    const { id: userId } = await db.user.create({ data: { email: sessionToken + "@example.invalid" } });
    await db.session.create({ data: { userId, token: sessionToken, expiresAt: new Date(Date.now() + 600_000) } });
    // 이전 배포본과 동일하게 하위 목록, 페이지와 revision 필드를 저장하지 않는다.
    const now = { $date: new Date().toISOString() };
    await db.$runCommandRaw({ insert: "DailyLog", documents: [{
      userId, dateKey, monthKey: "2026-12", createdAt: now, updatedAt: now,
      todoCount: 1, doneCount: 0, previewTodos: ["여행 준비"], todos: [{
        id: todoId, content: "여행 준비", done: false, createdAt: now, order: 0,
        deviationSeconds: 10, resumeCount: 2, targetFocusMinutes: 30,
      }],
    }] });
    const generate = vi.fn(async (_title: string) => ["목적지 정하기", "교통편 확인"]);
    return {
      owner: { userId, sessionToken }, input: { dateKey, todoId, expectedRevision: 0, requestId: randomUUID() },
      service: new BreakdownService(db, 2, generate), generate,
    };
  }

  it("직접 실행한 제안만 요청하며 동일 요청은 저장한 결과를 반환하고 원본은 수정하지 않는다", async () => {
    const { service, owner, input, generate } = await fixture();
    const daily = new DailyLogRepository(db);
    const before = await daily.findByDate(owner.userId, dateKey);
    await expect(service.suggest(owner, input)).resolves.toEqual(["목적지 정하기", "교통편 확인"]);
    await expect(service.suggest(owner, input)).resolves.toEqual(["목적지 정하기", "교통편 확인"]);
    expect(generate).toHaveBeenCalledExactlyOnceWith("여행 준비");
    expect(await daily.findByDate(owner.userId, dateKey)).toEqual(before);
  });

  it("동시 적용·체크 재전송에도 1건만 반영하고 상위·집계·완료 시각을 보존한다", async () => {
    const { service, owner, input } = await fixture();
    const change = { ...input, titles: ["  목적지 정하기  "] };
    const [one, two] = await Promise.all([service.apply(owner, change), service.apply(owner, change)]);
    expect(one).toEqual(two);
    expect(one).toMatchObject({ revision: 1, todoCount: 1, doneCount: 0, todos: [{
      id: input.todoId, deviationSeconds: 10, resumeCount: 2, targetFocusMinutes: 30,
      subtasks: [{ title: "목적지 정하기", done: false, completedAt: null }],
    }] });
    const check = {
      ...input, expectedRevision: 1, requestId: randomUUID(), subtaskId: one.todos[0].subtasks[0].id, done: true,
    };
    const checked = await service.check(owner, check);
    expect(checked).toMatchObject({ revision: 2, todoCount: 1, doneCount: 0, todos: [{
      done: false, subtasks: [{ done: true, completedAt: expect.any(Date) }],
    }] });
    expect(await service.check(owner, check)).toEqual(checked);
    expect(await service.check(owner, { ...check, requestId: randomUUID(), expectedRevision: 2 })).toEqual(checked);
    expect(await db.pageCompletionEvent.count({ where: { userId: owner.userId } })).toBe(0);
    await expect(service.check(owner, { ...check, done: false })).rejects.toThrow("CONFLICT");
    const reset = await service.check(owner, { ...check, requestId: randomUUID(), expectedRevision: 2, done: false });
    expect(reset.todos[0].subtasks[0]).toMatchObject({ done: false, completedAt: null });
    expect(await service.check(owner, check)).toEqual(reset);
  });

  it("완료·재개와 직접 이월·실행 취소가 하위 순서와 완료 시각을 유지한다", async () => {
    const { service, owner, input } = await fixture();
    const daily = new DailyLogRepository(db);
    const actions = new DailyLogService(daily);
    const log = await service.apply(owner, { ...input, titles: ["예약", "짐 챙기기"] });
    const subtaskId = log.todos[0].subtasks[0].id;
    const checked = await service.check(owner, { ...input, subtaskId, expectedRevision: 1, done: true, requestId: randomUUID() });
    const subtasks = checked.todos[0].subtasks;
    const action = { userId: owner.userId, dateKey, todoId: input.todoId };
    const done = await actions.completeTodo(action);
    expect(done).toMatchObject({ doneCount: 1, todos: [{ done: true, subtasks }] });
    await expect(service.check(owner, {
      ...input, subtaskId, expectedRevision: done.revision, done: false, requestId: randomUUID(),
    })).rejects.toThrow("CONFLICT");
    const reopened = await actions.resetTodo(action);
    expect(reopened.todos[0].subtasks).toEqual(subtasks);
    const carry = new CarryRepository(db, "Asia/Seoul");
    const targetDateKey = "2026-12-13";
    const record = await carry.carry(owner, {
      dateKey, targetDateKey, todoIds: [input.todoId], requestId: randomUUID(), expectedRevision: reopened.revision,
    });
    expect((await daily.findByDate(owner.userId, targetDateKey))?.todos[0]).toMatchObject({ id: input.todoId, subtasks });
    await carry.undo(owner, record.id);
    expect((await daily.findByDate(owner.userId, dateKey))?.todos[0]).toMatchObject({ id: input.todoId, subtasks });
  });

  it("기존 목록과 중복·한도를 검사하고 다른 계정·만료 세션·오래된 revision을 거부한다", async () => {
    const { service, owner, input, generate } = await fixture();
    const other = await fixture();
    await expect(service.suggest(other.owner, input)).rejects.toThrow("CONFLICT");
    await expect(service.suggest({ ...owner, sessionToken: "gone" }, input)).rejects.toThrow("UNAUTHORIZED");
    for (const titles of [[], [" "], ["x".repeat(161)], ["Ｔｅｓｔ", "test"], ["여행 준비"]]) {
      await expect(service.apply(owner, { ...input, titles })).rejects.toThrow("BREAKDOWN_INVALID");
    }
    await service.apply(owner, { ...input, titles: ["교통편 확인", "숙소 예약"] });
    const next = { ...input, requestId: randomUUID() };
    await expect(service.suggest(owner, next)).rejects.toThrow("CONFLICT");
    expect(generate).not.toHaveBeenCalled();
    const current = { ...next, expectedRevision: 1 };
    for (const titles of [["교통편  확인"], Array.from({ length: 6 }, (_, i) => "단계 " + i)]) {
      await expect(service.apply(owner, { ...current, titles })).rejects.toThrow("BREAKDOWN_INVALID");
    }
    expect(await service.suggest(owner, current)).toEqual(["목적지 정하기"]);
    const result = await service.apply(owner, { ...current, requestId: randomUUID(), titles: ["경로 짜기"] });
    expect(result.todos[0].subtasks.map(t => t.title)).toEqual(["교통편 확인", "숙소 예약", "경로 짜기"]);
  });

  it("실패 후 재시도와 빈 결과를 처리하고 재생성만 이용 한도를 새로 차감한다", async () => {
    const { service, owner, input, generate } = await fixture();
    generate.mockRejectedValueOnce(new Error("private")).mockResolvedValueOnce([]);
    await expect(service.suggest(owner, input)).rejects.toThrow("BREAKDOWN_AI_FAILED");
    expect(await service.suggest(owner, input)).toEqual([]);
    expect(await service.suggest(owner, input)).toEqual([]);
    await expect(service.suggest(owner, { ...input, requestId: randomUUID() })).rejects.toThrow("BREAKDOWN_LIMIT");
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it("제안 중 재요청을 막고 제목 변경 후 늦게 도착한 제안을 반환하지 않는다", async () => {
    const { service, owner, input, generate } = await fixture();
    const daily = new DailyLogService(new DailyLogRepository(db));
    generate.mockImplementationOnce(async () => {
      await expect(service.suggest(owner, input)).rejects.toThrow("BREAKDOWN_BUSY");
      await daily.updateTodoContent({ userId: owner.userId, dateKey, todoId: input.todoId, content: "산책" });
      return ["교통편 확인"];
    });
    await expect(service.suggest(owner, input)).rejects.toThrow("CONFLICT");
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("기존에 저장된 과도한 길이의 제목은 AI 사용량을 차감하거나 전송하지 않는다", async () => {
    const { service, owner, input, generate } = await fixture();
    await db.dailyLog.updateMany({
      where: { userId: owner.userId },
      data: { todos: { updateMany: { where: { id: input.todoId }, data: { content: "가".repeat(161) } } } },
    });
    await expect(service.suggest(owner, input)).rejects.toThrow("BREAKDOWN_INVALID");
    expect(generate).not.toHaveBeenCalled();
    expect(await db.thoughtQuota.findUnique({ where: { userId: owner.userId } })).toBeNull();
  });

  it("하루 지난 제안은 재사용하지 않고 후속 요청에서 제거한다", async () => {
    const { service, owner, input } = await fixture();
    const userId = owner.userId;
    await service.suggest(owner, input);
    const createdAt = new Date(Date.now() - 86_401_000);
    await db.breakdownRequest.updateMany({ where: { userId }, data: { createdAt } });
    await expect(service.suggest(owner, input)).rejects.toThrow("CONFLICT");
    await service.suggest(owner, { ...input, requestId: randomUUID() });
    expect(await db.breakdownRequest.count({ where: { userId, createdAt } })).toBe(0);
  });
});
