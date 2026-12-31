import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { MongoClient, ObjectId, type Db } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DailyLogRepository } from "../../modules/daily-log/daily-log.repository.js";
import { appendTasks, listTasks, snapshotTasks, type Snapshot } from "./tasks.js";
import type { Task } from "./contracts.js";

const url = process.env.DAYLO_TEST_MONGO_URL;
const isolated = url && /^mongodb:\/\/127\.0\.0\.1:\d+\/daylo_test_[a-zA-Z0-9_-]+\?replicaSet=daylo-test-rs$/.test(url);

describe.skipIf(!isolated)("MCP daily log adapter • isolated replica set", () => {
  let client: MongoClient;
  let db: Db;
  const secret = randomBytes(32);
  const ids: string[] = [];
  const user = () => {
    const id = new ObjectId().toHexString();
    ids.push(id);
    return id;
  };
  const from = "2026-03-01", to = "2026-03-31";
  const query = { from, to, timeZone: "Asia/Seoul", incompleteOnly: true };
  const commit = (id: string, tasks: Task[], snapshot: Snapshot) =>
    client.withSession(session => session.withTransaction(() => appendTasks(db, session, id, tasks, snapshot)));
  beforeAll(async () => {
    client = await MongoClient.connect(url!);
    db = client.db();
  });
  afterAll(async () => {
    for (const name of ["DailyLog", "McpSource", "NotificationSettings", "RecurringTodo", "RecurringOccurrence"]) {
      await db.collection(name).deleteMany({ userId: { $in: ids } });
    }
    await client.close();
  });

  it("기존 Prisma로 신규 일지와 할 일의 UUID와 시각을 그대로 읽는다", async () => {
    const userId = user();
    const tasks = [{ date: from, title: "산책", scheduledAt: "2026-03-01T03:00:00.000Z" }];
    const [id] = await commit(userId, tasks, await snapshotTasks(db, userId, tasks));
    const prisma = new PrismaClient({ datasourceUrl: url! });
    try {
      const log = await prisma.dailyLog.findFirstOrThrow({ where: { userId, dateKey: from } });
      expect(log.todos).toMatchObject([{ id, pageId: log.pages[0].id, content: "산책", scheduledStartAt: new Date(tasks[0].scheduledAt) }]);
    } finally {
      await prisma.$disconnect();
    }
  });

  it("같은 버전에서 시작한 기존 앱의 집중 변경과 MCP 추가 중 한쪽만 저장하고 재시도하면 둘 다 보존한다", async () => {
    const userId = user();
    const initial = [{ date: from, title: "집중" }];
    const [original] = await commit(userId, initial, await snapshotTasks(db, userId, initial));
    const prisma = new PrismaClient({ datasourceUrl: url! });
    const repository = new DailyLogRepository(prisma);
    const read = () => prisma.dailyLog.findFirstOrThrow({ where: { userId, dateKey: from } });
    const startedAt = new Date();
    const startFocus = (log: Awaited<ReturnType<typeof read>>) => repository.replaceTodos(userId, from,
      log.todos.map(t => t.id === original ? { ...t, startedAt } : t), log);
    const batch = [{ date: from, title: "추가" }];
    try {
      const prior = await read();
      const preview = await snapshotTasks(db, userId, batch);
      const [mobile, mcp] = await Promise.allSettled([startFocus(prior), commit(userId, batch, preview)]);
      expect([mobile, mcp].filter(r => r.status === "fulfilled")).toHaveLength(1);
      if (mobile.status === "rejected") {
        expect(mobile.reason.message).toBe("DAILY_LOG_CONFLICT");
        await startFocus(await read());
      } else {
        expect(mcp).toMatchObject({ status: "rejected", reason: { message: "DAILY_LOG_CONFLICT" } });
        await commit(userId, batch, await snapshotTasks(db, userId, batch));
      }
      expect(await read()).toMatchObject({ revision: 3, todos: [
        { id: original, startedAt }, { content: "추가", startedAt: null },
      ] });
      expect(await db.collection("McpSource").countDocuments({ userId })).toBe(2);
    } finally {
      await prisma.$disconnect();
    }
  });

  it("미래 반복 규칙을 조회할 때 미생성 일지와 생성 이력을 만들지 않는다", async () => {
    const userId = user(), date = "2099-01-01";
    await db.collection("RecurringTodo").insertOne({
      userId, content: "예정", weekdays: [0, 1, 2, 3, 4, 5, 6], startDateKey: date,
      timeZone: query.timeZone, stopped: false, createdAt: new Date(),
    });
    const result = await listTasks(db, userId, { ...query, from: date, to: date, incompleteOnly: false }, secret);
    expect(result).toMatchObject({ tasks: [], storedOnly: true, nextCursor: null });
    for (const name of ["DailyLog", "RecurringOccurrence"]) {
      expect(await db.collection(name).countDocuments({ userId })).toBe(0);
    }
  });

  it("reads stored tasks only and binds pagination to owner, query and current versions", async () => {
    const userId = user(), other = user();
    const logs = db.collection("DailyLog");
    await expect(listTasks(db, userId, query, secret)).resolves.toMatchObject({ tasks: [], storedOnly: true });
    expect(await logs.countDocuments({ userId })).toBe(0);
    await logs.insertMany([
      { userId: other, dateKey: from, todos: [{ content: "other" }] },
      { userId, dateKey: "2026-04-01", todos: [{ content: "out" }] },
      { userId, dateKey: from, memo: "private", createdAt: new Date(), revision: 1,
        todos: Array.from({ length: 22 }, (_, order) => ({
          order, id: "private", content: String(order), done: order === 0, subtasks: [{ content: "private" }],
        })) },
    ]);
    const first = await listTasks(db, userId, query, secret);
    expect(first.tasks).toHaveLength(20);
    expect(first.tasks[0]).toEqual({ date: from, title: "1", page: 1, done: false, scheduledAt: null });
    expect(JSON.stringify(first)).not.toContain("private");
    const cursor = first.nextCursor!;
    await expect(listTasks(db, userId, { ...query, cursor }, secret)).resolves.toMatchObject({
      tasks: [{ title: "21" }], nextCursor: null,
    });
    for (const change of [{ incompleteOnly: false }, { timeZone: "UTC" }, { cursor: cursor + "x" }, { to: from }]) {
      await expect(listTasks(db, userId, { ...query, cursor, ...change }, secret)).rejects.toThrow("INVALID_CURSOR");
    }
    await expect(listTasks(db, other, { ...query, cursor }, secret)).rejects.toThrow("INVALID_CURSOR");
    await logs.updateOne({ userId, dateKey: from }, { $inc: { revision: 1 } });
    await expect(listTasks(db, userId, { ...query, cursor }, secret)).rejects.toThrow("INVALID_CURSOR");
    await expect(listTasks(db, userId, { ...query, to: "2026-04-01" }, secret)).rejects.toThrow("INVALID_DATE_RANGE");
  });

  it.each([{}, { revision: null }])("preserves legacy focus, timer and memo fields with %o", async legacy => {
    const userId = user();
    const logs = db.collection("DailyLog");
    const now = new Date();
    const original = { id: "old", order: 0, content: "Walk", done: true, subtasks: [{ content: "subtask" }],
      startedAt: now, pausedAt: now, muteReminderDateKey: from, resumeCount: 2, deviationSeconds: 72 };
    const fields = { userId, dateKey: from, createdAt: now, restStartedAt: now, memo: "private",
      stoppedFocusSeconds: 123, restAccumulatedSeconds: 12 };
    const { insertedId } = await logs.insertOne({ ...fields, ...legacy, todos: [original] });
    const settings = db.collection("NotificationSettings");
    await settings.insertOne({ userId, systemPermission: "granted", pushEnabled: true, intervalMinutes: 60,
      typeIncomplete: true, activeStartTime: "00:00", activeEndTime: "23:59", dayMode: "everyday" });
    const tasks = [{ date: to, title: "run" }, { date: from, title: "walk" },
      { date: from, title: "read" }, { date: from, title: "READ", time: "09:00", scheduledAt: from + "T00:00:00.000Z" }];
    const snapshot = await snapshotTasks(db, userId, tasks);
    expect(snapshot.duplicates).toEqual([false, true, true, true]);
    const pageId = "legacy:" + insertedId.toHexString();
    expect(snapshot.dates[from].pageId).toBe(pageId);
    const itemIds = await commit(userId, tasks, snapshot);
    expect(new Set(itemIds).size).toBe(4);
    expect(await logs.findOne({ userId, dateKey: from })).toMatchObject({
      ...fields, revision: 1, todoCount: 4, doneCount: 1, previewTodos: ["Walk", "walk", "read"],
      todos: [{ ...original, pageId }, { id: itemIds[1], pageId }, { id: itemIds[2], pageId },
        { id: itemIds[3], scheduledStartAt: new Date(from + "T00:00:00Z") }],
    });
    expect(await logs.findOne({ userId, dateKey: to })).toMatchObject({
      todos: [{ id: itemIds[0], pageId: snapshot.dates[to].pageId, done: false }], revision: 1, monthKey: "2026-03",
    });
    expect(await db.collection("McpSource").countDocuments({
      userId, kind: "task", source: "chatgpt", itemId: { $in: itemIds },
    })).toBe(4);
    expect((await settings.findOne({ userId }))?.nextReminderAt).toBeInstanceOf(Date);
  });

  it("appends to the first page while retaining flat order and rejects stale multi-day previews atomically", async () => {
    const userId = user();
    const logs = db.collection("DailyLog");
    const createdAt = new Date();
    await logs.insertOne({ userId, dateKey: to, createdAt, revision: 3,
      pages: [{ id: "b", order: 1, createdAt }, { id: "a", order: 0, createdAt }],
      todos: [{ pageId: "b", id: "old", order: 0, content: "last", done: false }] });
    const batch = [{ date: from, title: "first" }, { date: to, title: "second" }];
    const preview = await snapshotTasks(db, userId, batch);
    await commit(userId, batch.slice(1), preview);
    await expect(commit(userId, batch, preview)).rejects.toThrow("DAILY_LOG_CONFLICT");
    expect(await logs.countDocuments({ userId, dateKey: from })).toBe(0);
    expect(await db.collection("McpSource").countDocuments({ userId })).toBe(1);
    expect(await logs.findOne({ userId, dateKey: to })).toMatchObject({ revision: 4,
      previewTodos: ["second", "last"], todos: [{ pageId: "a", order: 0 }, { id: "old", pageId: "b", order: 1 }] });
    await expect(listTasks(db, userId, query, secret)).resolves.toMatchObject({
      tasks: [{ title: "second", page: 1 }, { title: "last", page: 2 }],
    });
  });

  it("accepts only one of two concurrent transactions targeting the same absent date", async () => {
    const userId = user();
    const tasks = [{ date: from, title: "race" }];
    const snapshot = await snapshotTasks(db, userId, tasks);
    const results = await Promise.allSettled([commit(userId, tasks, snapshot), commit(userId, tasks, snapshot)]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.collection("DailyLog").countDocuments({ userId })).toBe(1);
    expect(await db.collection("McpSource").countDocuments({ userId })).toBe(1);
  });

  it("does not recreate a removed page even if a legacy writer omitted the revision bump", async () => {
    const userId = user(), createdAt = new Date();
    const tasks = [{ date: from, title: "test" }];
    const logs = db.collection("DailyLog");
    await logs.insertOne({ userId, dateKey: from, createdAt, todos: [], pages: [{ id: "a", order: 0, createdAt }] });
    const snapshot = await snapshotTasks(db, userId, tasks);
    await logs.updateOne({ userId }, { $set: { pages: [] } });
    await expect(commit(userId, tasks, snapshot)).rejects.toThrow("DAILY_LOG_CONFLICT");
    expect(await logs.findOne({ userId })).toMatchObject({ pages: [], todos: [] });
    expect(await db.collection("McpSource").countDocuments({ userId })).toBe(0);
  });
});
