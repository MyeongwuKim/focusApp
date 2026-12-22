import type { Prisma, ThoughtRecord } from "@prisma/client";
import { z } from "zod";
import { isDateKey, MAX_EXTRACTED_ITEMS } from "./thought-extraction.js";
import { candidateSchema } from "./thought-receipt.js";

export const historySchema = candidateSchema.extend({
  historyDateKey: z.string().refine(isDateKey),
  parentId: z.string().min(1),
  sourceId: z.string().min(1),
  kind: z.enum(["subtask", "sibling"]),
});
type History = z.infer<typeof historySchema>;
type Goal = { title: string; inferred?: boolean };
type Context = Pick<ThoughtRecord, "userId" | "sourceText" | "recordedDateKey" | "targetDateKey">;
const todoSelect = {
  id: true, content: true, done: true,
  subtasks: { select: { id: true, title: true, done: true } },
} as const;
type Log = Prisma.DailyLogGetPayload<{ select: { dateKey: true; todos: { select: typeof todoSelect } } }>;
const titleKey = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\p{P}\s]/gu, "").replace(/하기$/, "");
const titles = (log: Log) => log.todos.flatMap(t => [t.content, ...t.subtasks.map(s => s.title)]);
const receipt = z.array(z.object({ status: z.string(), todoId: z.string().nullable() }));

/** 같은 변환에서 생성되고 목표의 구체적인 단어까지 공유해야 형제 항목으로 본다. */
function relatedIds(results: Prisma.JsonValue[]) {
  const linked = new Map<string, Set<string>>();
  for (const value of results) {
    const refs = receipt.safeParse(value && typeof value === "object" && !Array.isArray(value) ? value.refs : value);
    if (!refs.success) continue;
    const ids = new Set(refs.data.flatMap(r => r.status === "created" && r.todoId ? [r.todoId] : []));
    for (const id of ids) linked.set(id, ids);
  }
  return linked;
}

/** 동일 목표의 완료 근거가 있는 최신 하루만 사용한다. 원문 밖의 빈 구간은 나중에 항목별 고유 키다. */
export function selectHistory(record: Context, proposals: Goal[], logs: Log[], receipts: Prisma.JsonValue[], blocked: Log[]) {
  const goals = new Set(proposals.filter(p => !p.inferred).map(p => titleKey(p.title)));
  const seen = new Set([...proposals.map(p => p.title), ...blocked.flatMap(titles)].map(titleKey));
  const source = titleKey(record.sourceText);
  const linked = relatedIds(receipts);
  const limit = Math.min(2, MAX_EXTRACTED_ITEMS - proposals.length);
  const matches: History[] = [];
  for (const log of logs) {
    for (const parent of log.todos) {
      if (!parent.done || !goals.has(titleKey(parent.content))) continue;
      const add = (kind: History["kind"], sourceId: string, title: string) => {
        const key = titleKey(title);
        if (matches.length >= limit || key.length < 2 || title.length > 160 || seen.has(key) || source.includes(key)) return;
        const start = record.sourceText.length + 1 + matches.length;
        const candidate = historySchema.safeParse({
          kind, sourceId, parentId: parent.id, title, start, end: start, dateKey: record.targetDateKey, historyDateKey: log.dateKey,
        });
        if (!candidate.success) return;
        matches.push(candidate.data);
        seen.add(key);
      };
      for (const child of parent.subtasks) if (child.done) add("subtask", child.id, child.title);
      const siblings = linked.get(parent.id);
      if (!siblings || siblings.size < 2) continue;
      const topics = parent.content.split(/\s+/).map(titleKey)
        .filter(word => word.length >= 2 && !/^(준비|확인|정리|예약|검토|완료|다시|오늘|내일|이번|계획|작성|만들기)$/.test(word));
      for (const other of log.todos) {
        if (!other.done || other.id === parent.id || !siblings.has(other.id)) continue;
        const words = other.content.split(/\s+/).map(titleKey);
        if (topics.some(word => words.includes(word))) add("sibling", other.id, other.content);
      }
    }
    if (matches.length) break;
  }
  return matches;
}

/** 사용자와 날짜로 조회량을 제한한다. 다른 생각의 원문은 조회하지 않으며 모델 입력과 분리한다. */
export async function findHistory(db: Prisma.TransactionClient, record: Context, proposals: Goal[]) {
  if (!proposals.some(p => !p.inferred) || proposals.length >= MAX_EXTRACTED_ITEMS) return [];
  const { userId, targetDateKey, recordedDateKey } = record;
  const select = { dateKey: true, todos: { select: todoSelect } };
  const before = recordedDateKey < targetDateKey ? recordedDateKey : targetDateKey;
  const logs = await db.dailyLog.findMany({
    where: { userId, dateKey: { lt: before }, todos: { some: { done: true } } },
    orderBy: { dateKey: "desc" }, take: 90, select,
  });
  const goals = new Set(proposals.filter(p => !p.inferred).map(p => titleKey(p.title)));
  if (!logs.some(log => log.todos.some(t => t.done && goals.has(titleKey(t.content))))) return [];
  const blocked = await db.dailyLog.findMany({ where: { userId, dateKey: targetDateKey }, select });
  const records = await db.thoughtRecord.findMany({
    where: { userId, state: "committed" }, select: { result: true }, orderBy: { createdAt: "desc" }, take: 120,
  });
  return selectHistory(record, proposals, logs, records.map(r => r.result), blocked);
}

/** 확정 트랜잭션에서 제목·출처·완료 여부와 대상일 중복을 재검사하고 후보를 임의로 교체하지 않는다. */
export async function validateHistory(
  tx: Prisma.TransactionClient, record: Context, proposals: Goal[],
  selected: { item: History; choice: string }[],
) {
  if (!selected.length) return;
  const dates = new Set(selected.flatMap(({ item, choice }) =>
    isDateKey(choice) ? [item.historyDateKey, choice] : [item.historyDateKey]));
  const logs = await tx.dailyLog.findMany({
    where: { userId: record.userId, dateKey: { in: [...dates] } },
    select: { dateKey: true, todos: { select: todoSelect } },
  });
  const goals = new Set(proposals.filter(p => !p.inferred).map(p => titleKey(p.title)));
  for (const { item, choice } of selected) {
    const source = logs.find(log => log.dateKey === item.historyDateKey);
    const parent = source?.todos.find(t => t.id === item.parentId && t.done);
    const stillDone = item.kind === "subtask"
      ? parent?.subtasks.some(t => t.id === item.sourceId && t.done && t.title === item.title)
      : source?.todos.some(t => t.id === item.sourceId && t.done && t.content === item.title);
    // 나중에 보관할 항목과 다른 날짜의 동명 항목은 서로 중복이 아니다.
    const destination = logs.find(log => log.dateKey === choice);
    if (!parent || !goals.has(titleKey(parent.content)) || !stillDone ||
      (destination && titles(destination).some(title => titleKey(title) === titleKey(item.title)))) {
      throw new Error("THOUGHT_HISTORY_CHANGED");
    }
  }
}
