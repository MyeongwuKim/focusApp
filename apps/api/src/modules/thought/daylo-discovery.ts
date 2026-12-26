import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { isDateKey, isTimezone } from "./thought-extraction.js";

const PAGE_SIZE = 30;
// 완료 여부는 할 일에만 적용한다. 기존 메모와 생각 원문은 같은 종류로 조회한다.
const searchConditions = {
  THOUGHT: { "rows.kind": "thought" },
  TODO: { "rows.kind": "todo" },
  OPEN: { "rows.kind": "todo", "rows.done": false },
  DONE: { "rows.kind": "todo", "rows.done": true },
  LATER: { "rows.kind": "later" },
} as const;
export type DayloSearchOptions = {
  filter?: keyof typeof searchConditions | null;
  from?: string | null;
  through?: string | null;
};

const searchKey = z.object({
  dateKey: z.string().refine(isDateKey),
  kind: z.enum(["thought", "todo", "later"]),
  id: z.string().min(1).max(200),
});
const searchItems = z.array(searchKey.extend({ text: z.string(), done: z.boolean().nullable() }));

/** 검색어와 본문 없이 마지막 날짜, 종류, 항목 ID만으로 다음 페이지를 지정한다. */
function searchCursor(value?: string | null) {
  if (value == null) return null;
  try {
    if (!value || value.length > 2048) throw new Error();
    return searchKey.parse(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
  } catch {
    throw new Error("INVALID_ARCHIVE_CURSOR");
  }
}

/** 현지 날짜 범위 양끝을 포함한다. 다음 페이지는 같은 날의 남은 행도 읽도록 커서 날짜까지 포함한다. */
function searchDates({ from, through }: DayloSearchOptions, cursorDate?: string): Prisma.InputJsonObject {
  if (from == null && through == null) return cursorDate ? { $lte: cursorDate } : { $exists: true };
  if (!from || !through || !isDateKey(from) || !isDateKey(through) ||
      from.startsWith("0000-") || from > through) throw new Error("INVALID_DATE_RANGE");
  return { $gte: from, $lte: cursorDate && cursorDate < through ? cursorDate : through };
}

/**
 * 생각과 날짜 문서 양쪽에서 소유자를 먼저 제한한다. 원문 및 나중에는 기록일,
 * 할 일은 이동 후의 현재 날짜로 검색하며 날짜별 기존 메모도 원문으로 취급한다.
 * 종류와 완료 상태를 먼저 좁힌 뒤 일치하는 한 페이지와 다음 행만 읽는다.
 * 조건을 생략한 구버전은 전체를 조회하며 완료 표시가 없는 기존 할 일은 미완료다.
 */
export async function dayloSearch(
  prisma: PrismaClient, userId: string, text: string, cursor?: string | null, options: DayloSearchOptions = {},
) {
  const term = text.trim();
  if (!term || term.length > 80 || term.includes("\0")) throw new Error("INVALID_SEARCH");
  const key = searchCursor(cursor);
  const dates = searchDates(options, key?.dateKey);
  const { filter } = options;
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pipeline: Prisma.InputJsonObject[] = [
    { $match: { userId, recordedDateKey: dates } },
    { $project: { _id: 0, dateKey: "$recordedDateKey", rows: { $concatArrays: [
      [{ kind: "thought", id: { $toString: "$_id" }, text: "$sourceText", done: null }],
      { $map: { input: { $ifNull: ["$result.later", []] }, as: "item", in: {
        kind: "later", id: { $concat: [{ $toString: "$_id" }, ":", { $toString: "$$item.start" }] },
        text: "$$item.title", done: null,
      } } },
    ] } } },
    { $unionWith: { coll: "DailyLog", pipeline: [
      { $match: { userId, dateKey: dates } },
      { $project: { _id: 0, dateKey: 1, rows: { $concatArrays: [
        [{ kind: "thought", id: { $concat: ["legacy:", { $toString: "$_id" }] }, text: "$memo", done: null }],
        { $map: { input: { $ifNull: ["$todos", []] }, as: "item", in: {
          kind: "todo", id: "$$item.id", text: "$$item.content", done: { $ifNull: ["$$item.done", false] },
        } } },
      ] } } },
    ] } },
    { $unwind: "$rows" },
    { $match: {
      ...(filter ? searchConditions[filter] : {}),
      $expr: { $regexMatch: {
        input: { $ifNull: ["$rows.text", ""] }, regex: { $literal: escaped }, options: "i",
      } },
    } },
    { $project: { dateKey: 1, kind: "$rows.kind", id: "$rows.id", text: "$rows.text", done: "$rows.done" } },
  ];
  if (key) pipeline.push({ $match: { $or: [
    { dateKey: { $lt: key.dateKey } },
    { dateKey: key.dateKey, kind: { $gt: key.kind } },
    { dateKey: key.dateKey, kind: key.kind, id: { $gt: key.id } },
  ] } });
  pipeline.push({ $sort: { dateKey: -1, kind: 1, id: 1 } }, { $limit: PAGE_SIZE + 1 });
  const rows = searchItems.parse(await prisma.thoughtRecord.aggregateRaw({ pipeline, options: { maxTimeMS: 3000 } }));
  const items = rows.slice(0, PAGE_SIZE);
  const nextCursor = rows.length > PAGE_SIZE
    ? Buffer.from(JSON.stringify(searchKey.parse(items[PAGE_SIZE - 1]))).toString("base64url")
    : null;
  return { items, nextCursor };
}

/** 직접 이월만 누적한다. 새 ID가 생기는 회고 제안과 취소한 건은 기존 작업의 이월 횟수가 아니다. */
function countMoves(carries: { items: Prisma.JsonValue }[]) {
  const counts = new Map<string, number>();
  for (const carry of carries) {
    if (!Array.isArray(carry.items)) continue;
    for (const item of carry.items) {
      if (!item || typeof item !== "object" || Array.isArray(item) || typeof item.id !== "string" ||
          typeof item.pageId !== "string" || typeof item.index !== "number") continue;
      counts.set(item.id, (counts.get(item.id) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * 기준일 포함 8주간의 완료 및 이월 항목을 제공한다. 기록이 없는 집중 시간과
 * 완료 시각은 추측하지 않는다. 일지 날짜와 실제 완료일이 다를 수 있어 완료일과
 * 0~23시 사이의 시각은 같은 기기 시간대로 한 번에 계산한다.
 */
export async function dayloHistory(prisma: PrismaClient, userId: string, through: string, timezone: string) {
  if (!isDateKey(through) || through.startsWith("0000-") || !timezone || timezone.length > 100 || !isTimezone(timezone)) {
    throw new Error("INVALID_DATE_RANGE");
  }
  const start = new Date(Date.parse(through) - 55 * 86_400_000).toISOString().slice(0, 10);
  const dateKey = { gte: start, lte: through };
  const [logs, carries] = await Promise.all([
    prisma.dailyLog.findMany({
      where: { userId, dateKey }, orderBy: { dateKey: "desc" }, take: 56,
      select: { dateKey: true, todos: { select: {
        id: true, content: true, done: true, actualFocusSeconds: true, completedAt: true,
      } } },
    }),
    prisma.todoCarry.findMany({
      where: { userId, dateKey, targetDateKey: { lte: through }, undone: false }, select: { items: true },
    }),
  ]);
  const counts = countMoves(carries);
  const local = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hourCycle: "h23", hour: "2-digit",
  });
  return logs.flatMap(log => log.todos.flatMap(todo => {
    const carryCount = counts.get(todo.id) ?? 0;
    if (!todo.done && !carryCount) return [];
    const seconds = todo.actualFocusSeconds ?? 0;
    const completed = todo.done && todo.completedAt
      ? Object.fromEntries(local.formatToParts(todo.completedAt).map(({ type, value }) => [type, value]))
      : null;
    return [{
      todoId: todo.id, title: todo.content, dateKey: log.dateKey, done: todo.done, carryCount,
      focusMinutes: todo.done && seconds > 0 ? Math.max(1, Math.round(seconds / 60)) : null,
      completedHour: completed ? Number(completed.hour) : null,
      completedDateKey: completed ? `${completed.year.padStart(4, "0")}-${completed.month}-${completed.day}` : null,
    }];
  }));
}
