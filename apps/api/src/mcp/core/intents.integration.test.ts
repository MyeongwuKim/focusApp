import { createHash, randomBytes, randomUUID } from "node:crypto";
import { MongoClient, ObjectId } from "mongodb";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Access, Draft } from "./contracts.js";
import { createIntents, type Intents } from "./intents.js";

const url = process.env.DAYLO_TEST_MONGO_URL;
const local = !!url && /^mongodb:\/\/127\.0\.0\.1:\d+\/daylo_test_[a-zA-Z0-9_-]+\?replicaSet=daylo-test-rs$/.test(url);

describe.skipIf(!local)("웹 확인과 영수증 · 격리 MongoDB", () => {
  const mongo = new MongoClient(local ? url! : "mongodb://127.0.0.1:1/unused");
  const db = mongo.db();
  const date = "2027-01-10";
  const draft: Draft = {
    timeZone: "Asia/Seoul", tasks: [{ title: "첫 후보", date }, { title: "둘째 후보", date }],
    note: { date, text: "테스트용 원문" },
  };
  const rows = db.collection("McpIntent");
  const grants = db.collection("TestIntentGrant");
  const ids = new Set<string>();
  let access: Access;
  let service: Intents;
  let userId: string;
  let active: boolean;

  beforeEach(async () => {
    active = true;
    userId = new ObjectId().toHexString();
    access = { accountId: userId, grantId: randomUUID(), scopes: ["tasks:create", "notes:write"] };
    await grants.insertOne({ userId, grantId: access.grantId, enabled: true });
    service = await createIntents({
      mongo, secret: randomBytes(32), origin: "https://example.test", clientId: "test",
      family: id => createHash("sha256").update(id).digest("hex"),
      active: async () => active,
      // 실제 서비스처럼 같은 grant에 대한 쓰기를 직렬화하되 외부 OAuth 서버는 사용하지 않는다.
      fence: async (session, { accountId, grantId }, stage) => {
        const result = await grants.updateOne({ userId: accountId, grantId, enabled: true },
          { $inc: { [stage === "prepare" ? "previews" : "writes"]: 1 } }, { session });
        if (!result.matchedCount) throw new Error("REVOKED");
      },
    });
  });

  afterEach(async () => {
    vi.useRealTimers();
    await rows.deleteMany({ id: { $in: [...ids] } });
    ids.clear();
    for (const name of ["McpSource", "DailyLog", "ThoughtQuota", "ThoughtRecord", "TestIntentGrant"]) {
      await db.collection(name).deleteMany({ userId });
    }
  });
  afterAll(async () => { await mongo.close(); });

  async function prepare(input = draft, repeatOf?: string) {
    const value = await service.prepare(access, input, repeatOf);
    ids.add(value.id);
    if (value.receipt) throw new Error("EXPECTED_CANDIDATE");
    return value;
  }

  it("초기 접근 검사 후 연결이 철회되면 후보나 영수증을 남기지 않는다", async () => {
    await grants.updateOne({ userId }, { $set: { enabled: false } });
    await expect(prepare()).rejects.toThrow("REVOKED");
  });

  it("커밋 전에 끊긴 요청은 함께 롤백하고 커밋 후 재조회는 기존 영수증을 유지한다", async () => {
    const { id, ids: choices } = await prepare();
    const { proof } = await service.review(userId, id, choices, true);
    const disconnected = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
    await expect(service.confirm(userId, id, proof, undefined, disconnected)).rejects.toThrow();
    expect(disconnected).toHaveBeenCalledTimes(2);
    for (const name of ["DailyLog", "ThoughtRecord", "McpSource"]) {
      expect(await db.collection(name).countDocuments({ userId })).toBe(0);
    }
    const receipt = await service.confirm(userId, id, proof);
    expect(await service.confirm(userId, id, proof, undefined, disconnected)).toEqual(receipt);
    expect(await db.collection("McpSource").countDocuments({ userId })).toBe(3);
  });

  it("페이지가 비어 있는 기존 일지도 재준비 후 확인값을 유지한다", async () => {
    await db.collection("DailyLog").insertOne({ userId, dateKey: date, pages: [], todos: [], revision: 2, createdAt: new Date() });
    const first = await prepare();
    const { proof } = await service.review(userId, first.id, first.ids, false);
    const retries = await Promise.all(Array.from({ length: 10 }, () => prepare()));
    for (const retry of retries) expect(retry.id).toBe(first.id);
    expect((await service.confirm(userId, first.id, proof)).taskIds).toHaveLength(2);
  });

  it("같은 제목의 두 시각을 선택하면 각각 다른 UUID로 저장한다", async () => {
    const tasks = ["09", "10"].map(hour => ({
      date, title: "산책", time: hour + ":00", scheduledAt: date + "T0" + (Number(hour) - 9) + ":00:00.000Z",
    }));
    const preview = await prepare({ tasks, timeZone: draft.timeZone });
    expect(preview.snapshot.duplicates).toEqual([true, true]);
    const { proof } = await service.review(userId, preview.id, preview.ids, false);
    const { taskIds } = await service.confirm(userId, preview.id, proof);
    expect(new Set(taskIds).size).toBe(2);
    const log = await db.collection("DailyLog").findOne({ userId, dateKey: date });
    expect(log?.todos).toMatchObject(tasks.map((t, i) => ({
      content: t.title, id: taskIds[i], scheduledStartAt: new Date(t.scheduledAt),
    })));
  });

  it("동시 준비와 확정 각 10건이 할 일과 메모를 한 번만 쓰고 같은 영수증을 반환한다", async () => {
    const prepared = await Promise.all(Array.from({ length: 10 }, () => prepare()));
    const [{ id, ids: choices }] = prepared;
    expect(new Set(prepared.map(p => p.id)).size).toBe(1);
    for (const candidate of prepared) expect(candidate.snapshot).toEqual(prepared[0].snapshot);
    const stored = JSON.stringify(await rows.findOne({ id }));
    for (const value of [draft.tasks[0].title, draft.note!.text, userId, access.grantId]) expect(stored).not.toContain(value);
    const { proof } = await service.review(userId, id, [choices[1]], true);
    const results = await Promise.all(Array.from({ length: 10 }, () => service.confirm(userId, id, proof)));
    const [receipt] = results;
    for (const item of results) expect(item).toEqual(receipt);
    expect(receipt.taskIds).toHaveLength(1);
    expect(await db.collection("DailyLog").findOne({ userId })).toMatchObject({
      todos: [{ id: receipt.taskIds[0], content: draft.tasks[1].title }],
    });
    expect((await db.collection("ThoughtRecord").findOne({ userId }))?._id.toHexString()).toBe(receipt.noteId);
    expect(await db.collection("McpSource").countDocuments({ userId })).toBe(2);
    expect(await grants.findOne({ userId })).toMatchObject({ writes: 1 });
    const done = await service.prepare(access, draft);
    expect(done).toMatchObject({ id, receipt });
    expect(done).not.toHaveProperty("draft");
    await expect(service.confirm(userId, id, "a".repeat(43))).rejects.toThrow();
    await expect(service.cancel(userId, id)).rejects.toThrow();
    await expect(prepare({ ...draft, note: undefined }, id)).rejects.toThrow();
    const [a, b] = await Promise.all([prepare(draft, id), prepare(draft, id)]);
    expect(a.id).not.toBe(id);
    expect(a.id).toBe(b.id);
    await expect(service.confirm(userId, a.id, proof)).rejects.toThrow();
    const now = Date.now();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now + 11 * 60_000);
    expect(await service.confirm(userId, id, proof)).toEqual(receipt);
    await expect(service.load(userId, a.id)).rejects.toThrow();
    expect((await prepare(draft, id)).id).not.toBe(a.id);
    vi.setSystemTime(now + 25 * 3_600_000);
    await expect(service.confirm(userId, id, proof)).rejects.toThrow();
  });

  it("메모 단독 확인은 발급 계정과 grant에 묶이고 DB에서 만료 시각을 조작하면 무효다", async () => {
    const noteOnly = { ...draft, tasks: [] };
    access.scopes = ["notes:write"];
    const { id } = await prepare(noteOnly);
    await expect(service.review(userId, id, [], false)).rejects.toThrow();
    const { proof } = await service.review(userId, id, [], true);
    const receipt = await service.confirm(userId, id, proof);
    expect(receipt).toEqual({ taskIds: [], noteId: expect.any(String) });
    expect(await db.collection("DailyLog").countDocuments({ userId })).toBe(0);
    await expect(service.prepare({ ...access, grantId: randomUUID() }, noteOnly, id)).rejects.toThrow();
    await expect(service.prepare({ ...access, accountId: randomUUID() }, noteOnly, id)).rejects.toThrow();
    active = false;
    await expect(service.confirm(userId, id, proof)).rejects.toThrow();
    active = true;
    await rows.updateOne({ id }, { $set: { expiresAt: new Date(Date.now() + 48 * 3_600_000) } });
    await expect(service.confirm(userId, id, proof)).rejects.toThrow();
  });

  it("권한 부족, 타인 접근, 중복·빈 선택, 변경 전 확인값, 철회와 취소를 거절한다", async () => {
    await expect(service.prepare({ ...access, scopes: ["tasks:create"] }, draft)).rejects.toThrow();
    const { id, ids: [a, b] } = await prepare();
    await expect(service.load(randomUUID(), id)).rejects.toThrow();
    await expect(prepare(draft, id)).rejects.toThrow();
    for (const invalid of [[], [a, a], [randomUUID()]]) {
      await expect(service.review(userId, id, invalid, true)).rejects.toThrow();
    }
    const old = await service.review(userId, id, [a], true);
    const current = await service.review(userId, id, [b], false);
    await expect(service.confirm(userId, id, old.proof)).rejects.toThrow();
    await expect(service.confirm(randomUUID(), id, current.proof)).rejects.toThrow();
    active = false;
    await expect(service.confirm(userId, id, current.proof)).rejects.toThrow();
    active = true;
    await grants.updateOne({ userId }, { $set: { enabled: false } });
    await expect(service.confirm(userId, id, current.proof)).rejects.toThrow("REVOKED");
    await service.cancel(userId, id);
    await expect(service.confirm(userId, id, current.proof)).rejects.toThrow();
    expect(await db.collection("McpSource").countDocuments({ userId })).toBe(0);
  });

  it("메모 한도 초과 시 할 일·출처·확정도 롤백하고 일지 변경 시 다시 준비한다", async () => {
    const { id, ids: choices } = await prepare();
    const { proof } = await service.review(userId, id, choices, true);
    await db.collection("ThoughtQuota").insertOne({ userId, recordWindowStartedAt: new Date(), recordWindowCount: 10 });
    await expect(service.confirm(userId, id, proof)).rejects.toThrow("THOUGHT_RECORD_LIMIT");
    expect(await db.collection("DailyLog").countDocuments({ userId })).toBe(0);
    expect(await db.collection("McpSource").countDocuments({ userId })).toBe(0);
    expect(await grants.findOne({ userId })).not.toHaveProperty("writes");
    const other = await prepare({ ...draft, note: undefined });
    const selected = await service.review(userId, other.id, other.ids, false);
    await service.confirm(userId, other.id, selected.proof);
    await expect(service.confirm(userId, id, proof)).rejects.toThrow("DAILY_LOG_CONFLICT");
    expect((await prepare()).id).not.toBe(id);
    await expect(service.load(userId, id)).rejects.toThrow();
  });
});
