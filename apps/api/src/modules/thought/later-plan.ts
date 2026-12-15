import type { Prisma, PrismaClient, ThoughtRecord } from "@prisma/client";
import { z } from "zod";
import { normalizeDatePages } from "../daily-log/daily-log.pages.js";
import { DailyLogRepository } from "../daily-log/daily-log.repository.js";
import { isDateKey } from "./thought-extraction.js";
import { planThoughtDate, type ThoughtResultRef } from "./thought-plan.js";
import { readLater, type LaterItem } from "./thought-receipt.js";

export type LaterChoice = {
  recordId: string;
  start: number;
  dateKey?: string | null;
  remove?: boolean | null;
  useSuggestion?: boolean | null;
};

const cursorSchema = z.object({ time: z.iso.datetime(), id: z.string().regex(/^[a-f0-9]{24}$/) });
const pageSize = 20;

/** 원문 전체를 가져오지 않고 한 기록의 후보들은 같은 페이지에서 반환한다. */
export async function listLaterItems(prisma: PrismaClient, userId: string, cursor?: string | null) {
  let before;
  if (cursor != null) {
    try {
      if (cursor.length > 180) throw new Error();
      const key = cursorSchema.parse(JSON.parse(Buffer.from(cursor, "base64url").toString()));
      const time = new Date(key.time);
      before = [{ createdAt: { lt: time } }, { createdAt: time, id: { lt: key.id } }];
    } catch { throw new Error("INVALID_ARCHIVE_CURSOR"); }
  }
  const records = await prisma.thoughtRecord.findMany({
    where: { userId, state: { in: ["committed", "no_tasks", "undone"] }, ...(before && { OR: before }) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: pageSize + 1,
    select: { id: true, result: true, recordedDateKey: true, createdAt: true },
  });
  const last = records[pageSize - 1];
  const nextCursor = records.length > pageSize
    ? Buffer.from(JSON.stringify({ time: last.createdAt, id: last.id })).toString("base64url") : null;
  const items = records.slice(0, pageSize).flatMap(record =>
    (readLater(record.result) ?? []).map(({ start, title, suggestion }) => ({
      recordId: record.id, start, title, recordedDateKey: record.recordedDateKey, suggestion: suggestion ?? null,
    })));
  return { items, nextCursor };
}

/** 나중에 배치한 항목은 최초 Flow의 실행 취소 범위에서 분리한다. */
type LaterRef = ThoughtResultRef & { useSuggestion: boolean };
export function laterRefs(record: ThoughtRecord): LaterRef[] {
  const value = record.result;
  if (!value || typeof value !== "object" || Array.isArray(value) || !Array.isArray(value.laterRefs)) return [];
  return value.laterRefs as unknown as LaterRef[];
}

export function withLater(record: ThoughtRecord, later: LaterItem[], refs = laterRefs(record)) {
  const value = record.result;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("THOUGHT_NOT_FOUND");
  return { ...value, later, laterRefs: refs } as Prisma.InputJsonObject;
}

export async function resolveLaterItem(tx: Prisma.TransactionClient, record: ThoughtRecord, choice: LaterChoice) {
  const { start, dateKey, remove, useSuggestion } = choice;
  if (remove ? dateKey != null || useSuggestion : !dateKey || !isDateKey(dateKey) || dateKey.startsWith("0000-")) {
    throw new Error("INVALID_THOUGHT");
  }
  const later = readLater(record.result) ?? [];
  const item = later.find(row => row.start === start);
  const refs = laterRefs(record);
  const saved = refs.find(ref => ref.start === start);
  const created = (ref: ThoughtResultRef) => ({ status: "created", dateKey: ref.dateKey, todoId: ref.todoId });
  if (!item) {
    const replay = saved && saved.dateKey === dateKey && saved.useSuggestion === !!useSuggestion;
    return replay ? created(saved) : { status: "unavailable" };
  }
  const remaining = later.filter(row => row.start !== start);
  const { userId, id } = record;
  if (!dateKey) {
    await tx.thoughtRecord.update({ where: { id }, data: { result: withLater(record, remaining) } });
    return { status: "removed" };
  }
  const title = useSuggestion ? item.suggestion : item.title;
  if (!title) throw new Error("INVALID_THOUGHT");
  const dates = new DailyLogRepository(tx);
  const log = await dates.upsertDailyLog({ userId, dateKey, monthKey: dateKey.slice(0, 7) });
  const plan = planThoughtDate(normalizeDatePages(log), [{
    suggestBreakdown: !useSuggestion && !!item.suggestBreakdown,
    title, start, end: item.end, dateKey, scheduledStartAt: null,
  }], { targetDateKey: dateKey, targetPageId: null, mode: "current" }, dateKey, new Date());
  if (!plan.changed) return { status: "duplicate", dateKey };
  await dates.replaceTodos(userId, dateKey, plan.todos, log, plan.pages);
  const ref = { ...plan.results[0], useSuggestion: !!useSuggestion };
  await tx.thoughtRecord.update({ where: { id }, data: { result: withLater(record, remaining, [...refs, ref]) } });
  return created(ref);
}
