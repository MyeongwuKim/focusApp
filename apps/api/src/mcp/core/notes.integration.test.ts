import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { MongoClient } from "mongodb";
import { afterAll, describe, expect, it, vi } from "vitest";
import { ThoughtRepository } from "../../modules/thought/thought.repository.js";
import { ThoughtService } from "../../modules/thought/thought.service.js";
import { saveNote } from "./notes.js";

const url = process.env.DAYLO_TEST_MONGO_URL;
const local = !!url && /^mongodb:\/\/127\.0\.0\.1:\d+\/daylo_test_[a-zA-Z0-9_-]+\?replicaSet=daylo-test-rs$/.test(url);

describe.skipIf(!local)("MCP 원문 저장 · 격리 MongoDB", () => {
  const uri = local ? url! : "mongodb://127.0.0.1:1/unused";
  const client = new MongoClient(uri);
  const db = client.db();
  const prisma = new PrismaClient({ datasourceUrl: uri });
  const users: string[] = [];
  const note = { date: "2026-12-31", text: "  테스트 원문\n저장  " };
  const zone = "Asia/Seoul";

  async function owner() {
    const user = await prisma.user.create({ data: { email: randomUUID() + "@example.test" } });
    users.push(user.id);
    const sessionToken = randomUUID();
    await prisma.session.create({ data: { userId: user.id, token: sessionToken, expiresAt: new Date(Date.now() + 60_000) } });
    return { userId: user.id, sessionToken };
  }

  const write = (userId: string, id = randomUUID(), text = note.text, limit = 120) =>
    client.withSession(session => session.withTransaction(() =>
      saveNote(db, session, userId, { ...note, text }, id, zone, limit)));

  afterAll(async () => {
    const where = { userId: { in: users } };
    await db.collection("McpSource").deleteMany({ userId: { $in: users } });
    await prisma.thoughtRecord.deleteMany({ where });
    await prisma.thoughtQuota.deleteMany({ where });
    await prisma.session.deleteMany({ where });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await Promise.all([client.close(), prisma.$disconnect()]);
  });

  it("트랜잭션 밖의 호출과 잘못된 원문은 저장량을 차감하지 않고 거절한다", async () => {
    const { userId } = await owner();
    await expect(client.withSession(session => saveNote(db, session, userId, note, randomUUID(), zone)))
      .rejects.toThrow("TRANSACTION_REQUIRED");
    for (const text of ["   ", "a".repeat(8001), "a\0b"]) {
      await expect(write(userId, randomUUID(), text)).rejects.toThrow("INVALID_THOUGHT");
    }
    expect(await prisma.thoughtQuota.count({ where: { userId } })).toBe(0);
    expect(await prisma.thoughtRecord.count({ where: { userId } })).toBe(0);
  });

  it("원문과 작성일을 보존하고 동일 요청은 quota나 출처를 중복 생성하지 않는다", async () => {
    const { userId } = await owner();
    const id = randomUUID();
    const itemId = await write(userId, id);
    expect(await write(userId, id)).toBe(itemId);
    await expect(write(userId, id, "변경")).rejects.toThrow("THOUGHT_REQUEST_CONFLICT");
    await expect(write(userId, randomUUID(), note.text, 1)).rejects.toThrow("THOUGHT_RECORD_LIMIT");
    const record = await prisma.thoughtRecord.findUniqueOrThrow({ where: { id: itemId } });
    expect(record).toMatchObject({ userId, sourceText: note.text, recordedDateKey: note.date, timezone: zone,
      targetDateKey: note.date, targetPageId: null, mode: "current", clientRecordId: id,
      state: "saved", attemptCount: 0, result: null });
    expect(await prisma.thoughtQuota.findUnique({ where: { userId } })).toMatchObject({
      recordCount: 1, recordWindowCount: 1, count: 0, activeAttemptId: null,
    });
    expect(await db.collection("McpSource").countDocuments({ userId, itemId, kind: "note", source: "chatgpt" })).toBe(1);
    expect(await prisma.dailyLog.count({ where: { userId } })).toBe(0);
  });

  it("분당 한도와 일자 전환을 기존 원문 저장과 공유하고 실패 시 함께 롤백한다", async () => {
    const { userId } = await owner();
    await prisma.thoughtQuota.create({ data: {
      userId, dayKey: "2020-01-01", count: 2, recordDayKey: "2020-01-01", recordCount: 120,
      recordWindowCount: 10, recordWindowStartedAt: new Date(),
    } });
    await expect(write(userId)).rejects.toThrow("THOUGHT_RECORD_LIMIT");
    await prisma.thoughtQuota.update({ where: { userId }, data: { recordWindowStartedAt: new Date(0) } });
    await expect(client.withSession(session => session.withTransaction(async () => {
      await saveNote(db, session, userId, note, randomUUID(), zone);
      throw new Error("abort");
    }))).rejects.toThrow("abort");
    expect(await prisma.thoughtRecord.count({ where: { userId } })).toBe(0);
    expect(await db.collection("McpSource").countDocuments({ userId })).toBe(0);
    expect(await prisma.thoughtQuota.findUnique({ where: { userId } })).toMatchObject({ recordCount: 120 });
    await write(userId);
    expect(await prisma.thoughtQuota.findUnique({ where: { userId } })).toMatchObject({
      dayKey: "2020-01-01", count: 2, recordCount: 1, recordWindowCount: 1,
    });
  });

  it("앱 AI 정리 진행 중 같은 사용자의 MCP 저장은 AI 횟수와 lease를 변경하지 않는다", async () => {
    const auth = await owner();
    const { userId } = auth;
    const repo = new ThoughtRepository(prisma, 20);
    const initial = await repo.create(auth, {
      sourceText: "앱 원문", clientRecordId: randomUUID(), timezone: zone,
      targetDateKey: note.date, recordedDateKey: note.date, targetPageId: null, mode: "current",
    });
    const extractor = vi.fn(async () => {
      await write(userId);
      return [];
    });
    const result = await new ThoughtService(repo, extractor).convert(auth, initial.id);
    expect(result.state).toBe("no_tasks");
    expect(extractor).toHaveBeenCalledTimes(1);
    expect(await prisma.thoughtQuota.findUnique({ where: { userId } })).toMatchObject({ count: 1, recordCount: 2 });
    expect(await prisma.thoughtRecord.count({ where: { userId, state: "saved", attemptCount: 0 } })).toBe(1);
  });
});
