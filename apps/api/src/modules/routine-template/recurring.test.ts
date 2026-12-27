import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { occurs, RecurringRepository } from "./recurring.repository.js";

const schedule = {
  content: "주간 회의", weekdays: [1], timeZone: "Asia/Seoul", startDateKey: "2026-12-28",
  scheduledTimeHHmm: "09:00", endDateKey: "2027-01-04", sourceTodoId: null,
};

it("달력 날짜로 요일과 종료일까지 비교하고 시작일의 원본을 이중 등록하지 않는다", () => {
  expect(occurs(schedule, "2026-12-21")).toBe(false);
  expect(occurs(schedule, "2026-12-28")).toBe(true);
  expect(occurs({ ...schedule, sourceTodoId: "source" }, "2026-12-28")).toBe(false);
  expect(occurs(schedule, "2026-12-29")).toBe(false);
  expect(occurs(schedule, "2027-01-04")).toBe(true);
  expect(occurs(schedule, "2027-01-11")).toBe(false);
});

it.each([{ weekdays: [] }, { weekdays: [2,2] }, { weekdays: [-1] }, { weekdays: [7] },
  { startDateKey: "2026-02-29" }, { endDateKey: "2026-12-23" }, { scheduledTimeHHmm: "25:01" },
  { endDateKey: "2026-12-28", weekdays: [3] }, { timeZone: "Invalid/Zone" }, { content: " " }])("잘못된 반복 입력을 쓰기 전에 거절한다 %j", async invalid => {
  const repo = new RecurringRepository({} as PrismaClient);
  await expect(repo.create({ userId: "a", sessionToken: "b" }, { ...schedule, clientRequestId: randomUUID(), ...invalid }))
    .rejects.toThrow("INVALID_RECURRENCE");
});

const url = process.env.DAYLO_TEST_MONGO_URL;
const local = !!url && /^mongodb:\/\/127\.0\.0\.1:\d+\/daylo_test_[a-zA-Z0-9_-]+\?replicaSet=daylo-test-rs$/.test(url);

describe.runIf(local)("반복 할 일 격리 MongoDB", () => {
  let db: PrismaClient, repo: RecurringRepository;
  beforeAll(async () => {
    db = new PrismaClient({ datasourceUrl: url! });
    await db.$runCommandRaw({ createIndexes: "DailyLog", indexes: [
      { key: { userId: 1, dateKey: 1 }, name: "DailyLog_userId_dateKey_key", unique: true },
    ] });
    repo = new RecurringRepository(db);
  });
  afterAll(() => db.$disconnect());

  async function account() {
    const sessionToken = randomUUID();
    const { id: userId } = await db.user.create({ data: { email: sessionToken + "@example.invalid" } });
    await db.session.create({ data: { userId, token: sessionToken, expiresAt: new Date(Date.now() + 600_000) } });
    return { userId, sessionToken };
  }

  it("동시 요청의 중복과 변조를 막고 삭제한 항목은 재생성하지 않는다", async () => {
    const owner = await account(), { userId } = owner;
    const input = { ...schedule, clientRequestId: randomUUID() };
    const [first, second] = await Promise.all([repo.create(owner, input), repo.create(owner, input)]);
    expect(first.id).toBe(second.id);
    await expect(repo.create(owner, { ...input, content: "다른 일정" })).rejects.toThrow("RECURRENCE_CONFLICT");
    await expect(repo.create(owner, { ...input, clientRequestId: randomUUID() })).rejects.toThrow("RECURRENCE_DUPLICATE");
    const dateKey = input.startDateKey;
    const generate = () => repo.materialize(owner, dateKey);
    expect((await Promise.all([generate(), generate()])).sort()).toEqual([0,1]);
    const log = await db.dailyLog.findFirstOrThrow({ where: { userId, dateKey } });
    expect(log.todos).toHaveLength(1);
    expect(log.todos[0].scheduledStartAt?.toISOString()).toBe("2026-12-28T00:00:00.000Z");
    await db.dailyLog.update({ where: { id: log.id }, data: { todos: [] } });
    expect(await generate()).toBe(0);
    const stranger = await account();
    expect(await repo.list(stranger.userId)).toEqual([]);
    await expect(repo.stop(stranger, first.id)).rejects.toThrow("RECURRENCE_CONFLICT");
    await expect(repo.materialize({ ...owner, sessionToken: stranger.sessionToken }, "2027-01-04")).rejects.toThrow("UNAUTHORIZED");
    expect(await repo.stop(owner, first.id)).toBe(true);
    expect(await repo.materialize(owner, "2027-01-04")).toBe(0);
    expect(await repo.list(userId)).toEqual([]);
  });

  it("동시 등록 시 고유한 요청 ID로 같은 규칙을 등록해도 하나만 허용한다", async () => {
    const owner = await account();
    const results = await Promise.allSettled([1, 2].map(() =>
      repo.create(owner, { ...schedule, clientRequestId: randomUUID() })));
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    const [rule] = await repo.list(owner.userId);
    const [count] = await Promise.all([repo.materialize(owner, schedule.startDateKey), repo.stop(owner, rule.id)]);
    expect(await repo.materialize(owner, schedule.startDateKey)).toBe(0);
    expect(await db.recurringOccurrence.count({ where: { userId: owner.userId } })).toBe(count);
    expect(await db.dailyLog.count({ where: { userId: owner.userId } })).toBe(count);
  });

  it("기존 날짜의 메모와 시작 시각을 보존하고 원본과 수동 작성한 동일 항목은 건너뛴다", async () => {
    const owner = await account(), { userId } = owner;
    const dateKey = schedule.startDateKey;
    const task = { id: randomUUID(), content: "운동", done: false, order: 0, createdAt: new Date(),
      startedAt: new Date(), deviationSeconds: 3, resumeCount: 4, targetFocusMinutes: 20, resumeNote: "이어할 내용" };
    await db.dailyLog.create({ data: { userId, dateKey, monthKey: dateKey.slice(0, 7), todos: [task], memo: "보존", previewTodos: ["운동"] } });
    const daily = { ...schedule, scheduledTimeHHmm: null, weekdays: [0,1,2,3,4,5,6] };
    await repo.create(owner, { ...daily, clientRequestId: randomUUID(), sourceTodoId: task.id, content: "원본" });
    await repo.create(owner, { ...daily, clientRequestId: randomUUID(), content: "운동" });
    await repo.create(owner, { ...daily, clientRequestId: randomUUID(), content: "독서" });
    expect(await repo.materialize(owner, dateKey)).toBe(1);
    const log = await db.dailyLog.findFirstOrThrow({ where: { userId, dateKey } });
    expect(log).toMatchObject({ memo: "보존", todoCount: 2, doneCount: 0, previewTodos: ["운동", "독서"] });
    expect(log.todos[0]).toMatchObject(task);
    expect(log.todos[1].pageId).toBe(log.todos[0].pageId);
    expect(await repo.materialize(owner, "2026-12-29")).toBe(3);
  });
});
