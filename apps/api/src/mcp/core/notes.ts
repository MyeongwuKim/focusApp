import { createHash } from "node:crypto";
import type { ClientSession, Db } from "mongodb";
import { z } from "zod";
import { noteInput, type Note } from "./contracts.js";

const recordLimit = z.coerce.number().int().min(1).max(1000).default(120);

/**
 * 호출자가 사용자와 grant를 잠근 확정 트랜잭션에 원문·저장량·출처만 기록한다.
 * ThoughtRepository.create와 같은 UTC 일자 및 60초 창을 쓰고 AI 작업과 lease는 건드리지 않는다.
 */
export async function saveNote(
  db: Db, session: ClientSession, userId: string, note: Note, intentId: string, timeZone: string,
  dailyLimit = recordLimit.parse(process.env.THOUGHT_RECORD_DAILY_LIMIT),
): Promise<string> {
  if (!session.inTransaction()) throw new Error("TRANSACTION_REQUIRED");
  if (!z.uuid().safeParse(intentId).success || !noteInput.safeParse({ note, timeZone }).success) {
    throw new Error("INVALID_THOUGHT");
  }

  const input = {
    clientRecordId: intentId, sourceText: note.text, recordedDateKey: note.date, timezone: timeZone,
    targetDateKey: note.date, targetPageId: null, mode: "current",
  };
  const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const records = db.collection("ThoughtRecord");
  const existing = await records.findOne({ userId, clientRecordId: intentId }, { session, projection: { fingerprint: 1 } });
  if (existing) {
    if (existing.fingerprint !== fingerprint) throw new Error("THOUGHT_REQUEST_CONFLICT");
    return existing._id.toHexString();
  }

  const now = new Date();
  const dayKey = now.toISOString().slice(0, 10);
  const quotas = db.collection("ThoughtQuota");
  const quota = await quotas.findOne({ userId }, {
    session, projection: { recordDayKey: 1, recordCount: 1, recordWindowStartedAt: 1, recordWindowCount: 1 },
  });
  const recordCount = quota?.recordDayKey === dayKey ? quota.recordCount ?? 0 : 0;
  const started = quota?.recordWindowStartedAt;
  const sameWindow = started instanceof Date && now.getTime() - started.getTime() < 60_000;
  const windowCount = sameWindow ? quota?.recordWindowCount ?? 0 : 0;
  if (recordCount >= dailyLimit || windowCount >= 10) throw new Error("THOUGHT_RECORD_LIMIT");

  await quotas.updateOne({ userId }, {
    $set: {
      recordDayKey: dayKey, recordCount: recordCount + 1, recordWindowStartedAt: sameWindow ? started : now,
      recordWindowCount: windowCount + 1, updatedAt: now,
    },
    $setOnInsert: { dayKey, count: 0 },
  }, { session, upsert: true });
  const result = await records.insertOne({
    ...input, userId, fingerprint, state: "saved", attemptCount: 0, createdAt: now, updatedAt: now,
  }, { session });
  const itemId = result.insertedId.toHexString();
  await db.collection("McpSource").insertOne({ userId, kind: "note", itemId, source: "chatgpt", createdAt: now }, { session });
  return itemId;
}
