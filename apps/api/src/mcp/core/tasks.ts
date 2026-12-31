import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { ObjectId, type ClientSession, type Db } from "mongodb";
import { z } from "zod";
import { normalizeDatePages, orderTodosByPages, type DatePageSource } from "../../modules/daily-log/daily-log.pages.js";
import { refreshReminderScheduleForUser } from "../../modules/notification-batch/notification-reminder-schedule.js";
import { zone, type Task } from "./contracts.js";

type Log = Omit<DatePageSource, "id"> & {
  userId: string; dateKey: string; monthKey: string; revision?: number | null; updatedAt: Date;
  stoppedFocusSeconds: number; restAccumulatedSeconds: number;
  todoCount: number; doneCount: number; previewTodos: string[];
};

export type Snapshot = {
  dates: Record<string, { logId: string | null; revision: number | null; pageId: string; createPage: boolean }>;
  duplicates: boolean[];
};

const logs = (db: Db) => db.collection<Log>("DailyLog");
const date = z.iso.date();
const pageSize = 20;
const view = (log: Log & { _id: ObjectId }) => normalizeDatePages({ ...log, id: log._id.toHexString() });
const normalized = (title: string) => title.trim().toLowerCase();

/** 날짜별 읽기는 미생성 일지나 반복 항목을 만들지 않는다. 문서 버전이 바뀌면 이전 커서를 거부한다. */
export async function listTasks(db: Db, userId: string, input: {
  from: string; to: string; timeZone: string; incompleteOnly: boolean; cursor?: string;
}, secret: Buffer) {
  const { from, to, timeZone, incompleteOnly, cursor } = input;
  if (!date.safeParse(from).success || !date.safeParse(to).success || from > to ||
      Date.parse(to) - Date.parse(from) >= 31 * 86400000) throw new Error("INVALID_DATE_RANGE");
  const docs = logs(db).find({ userId, dateKey: { $gte: from, $lte: to } }, {
    projection: { dateKey: 1, revision: 1, createdAt: 1, pages: 1, "todos.pageId": 1, "todos.order": 1,
      "todos.done": 1, "todos.content": 1, "todos.scheduledStartAt": 1 },
    sort: { dateKey: 1 },
  });
  const versions: [ObjectId, number | null][] = [];
  const sign = (offset: number) => offset + "." + createHmac("sha256", secret)
    .update(JSON.stringify(["list_tasks", userId, from, to, timeZone, incompleteOnly, versions, offset]))
    .digest("base64url");
  const offset = cursor === undefined ? 0 : Number(cursor.split(".")[0]);
  if (cursor !== undefined && (!Number.isSafeInteger(offset) || offset <= 0)) throw new Error("INVALID_CURSOR");
  const tasks: Array<{ date: string; page: number; title: string; scheduledAt: string | null; done: boolean }> = [];
  let count = 0;
  // 날짜별로 정렬하고 요청한 범위만 보관한다. 뒷날의 변경도 커서 검증에 포함한다.
  for await (const log of docs) {
    versions.push([log._id, log.revision ?? null]);
    if (count > offset + pageSize) continue;
    const { pages, todos } = view(log);
    const numbers = new Map(pages.map((p, index) => [p.id, index + 1]));
    for (const todo of orderTodosByPages(pages, todos)) {
      if (incompleteOnly && todo.done) continue;
      if (++count <= offset) continue;
      if (count > offset + pageSize) break;
      tasks.push({ date: log.dateKey, page: numbers.get(todo.pageId!)!, title: todo.content,
        scheduledAt: todo.scheduledStartAt?.toISOString() ?? null, done: todo.done });
    }
  }
  if (cursor !== undefined) {
    const expected = Buffer.from(sign(offset));
    if (Buffer.byteLength(cursor) !== expected.length ||
        !timingSafeEqual(Buffer.from(cursor), expected)) throw new Error("INVALID_CURSOR");
  }
  const end = offset + pageSize;
  return { from, to, timeZone, incompleteOnly, storedOnly: true, tasks,
    nextCursor: count > end ? sign(end) : null };
}

/** 후보 및 기존 항목의 제목 중복은 경고용이다. 사용자가 선택한 동일 제목을 자동 제외하지 않는다. */
export async function snapshotTasks(db: Db, userId: string, tasks: Task[]): Promise<Snapshot> {
  const dates: Snapshot["dates"] = {};
  if (!tasks.length) return { dates, duplicates: [] };
  const keys = [...new Set(tasks.map(task => date.parse(task.date)))];
  const docs = await logs(db).find({ userId, dateKey: { $in: keys } }, {
    projection: { dateKey: 1, revision: 1, createdAt: 1, pages: 1, "todos.pageId": 1, "todos.content": 1 },
  }).toArray();
  const existing = new Map<string, Set<string>>();
  for (const key of keys) {
    const log = docs.find(row => row.dateKey === key);
    const pageId = log && view(log).pages[0]?.id;
    dates[key] = { logId: log?._id.toHexString() ?? null, revision: log?.revision ?? null,
      pageId: pageId ?? randomUUID(), createPage: pageId === undefined };
    existing.set(key, new Set(log?.todos.map(t => normalized(t.content))));
  }
  const duplicates = tasks.map((task, i) => existing.get(task.date)!.has(normalized(task.title)) ||
    tasks.some((t, j) => j !== i && t.date === task.date && normalized(t.title) === normalized(task.title)));
  return { dates, duplicates };
}

// 알림 발송이나 배치 호출 없이 앱과 같은 재계산 함수를 현재 Mongo 트랜잭션에 연결한다.
async function refreshReminder(db: Db, session: ClientSession, userId: string) {
  const settings = db.collection("NotificationSettings");
  const prisma = { notificationSettings: {
    findUnique: ({ select }: { select: Record<string, boolean> }) =>
      settings.findOne({ userId }, { session, projection: select }),
    update: ({ data }: { data: { nextReminderAt: Date | null } }) =>
      settings.updateOne({ userId }, { $set: { nextReminderAt: data.nextReminderAt, updatedAt: new Date() } }, { session }),
  } } as unknown as Parameters<typeof refreshReminderScheduleForUser>[0]["prisma"];
  await refreshReminderScheduleForUser({ prisma, userId, timezone: zone.default("Asia/Seoul").parse(process.env.NOTIFICATION_BATCH_TIMEZONE) });
}

/** 선택 순서로 UUID를 부여한 뒤 날짜순으로 쓰고, 한 날짜라도 바뀌었으면 영수증과 함께 롤백한다. */
export async function appendTasks(db: Db, session: ClientSession, userId: string, tasks: Task[], snapshot: Snapshot) {
  if (!session.inTransaction()) throw new Error("TRANSACTION_REQUIRED");
  if (!tasks.length) return [];
  const createdAt = new Date();
  const ids = tasks.map(() => randomUUID());
  for (const dateKey of [...new Set(tasks.map(t => t.date))].sort()) {
    const expected = snapshot.dates[dateKey];
    const log = await logs(db).findOne({ userId, dateKey }, { session, projection: { memo: 0 } });
    if (!expected || (log?._id.toHexString() ?? null) !== expected.logId ||
        (log?.revision ?? null) !== expected.revision) throw new Error("DAILY_LOG_CONFLICT");

    const { pages, todos }: Pick<ReturnType<typeof view>, "pages" | "todos"> = log ? view(log) : { pages: [], todos: [] };
    if (expected.createPage !== (pages.length === 0)) throw new Error("DAILY_LOG_CONFLICT");
    if (!pages.length) pages.push({ id: expected.pageId, order: 0, createdAt });
    if (pages[0].id !== expected.pageId) throw new Error("DAILY_LOG_CONFLICT");
    let order = todos.reduce((max, t) => Math.max(max, t.order), -1) + 1;
    tasks.forEach((task, index) => {
      if (task.date !== dateKey) return;
      todos.push({
        id: ids[index], pageId: expected.pageId, taskId: null, titleSnapshot: null, content: task.title,
        done: false, order: order++, createdAt, subtasks: [], startedAt: null,
        scheduledStartAt: task.scheduledAt ? new Date(task.scheduledAt) : null, targetFocusMinutes: null,
        muteReminderDateKey: null, pausedAt: null, completedAt: null, deviationSeconds: 0,
        resumeCount: 0, actualFocusSeconds: null,
      });
    });
    const fields = {
      pages, todos: pages.length > 1 ? orderTodosByPages(pages, todos) : todos,
      revision: (expected.revision ?? 0) + 1, updatedAt: createdAt, todoCount: todos.length,
      doneCount: todos.filter(t => t.done).length,
    };
    const previewTodos = [...fields.todos].sort((a, b) => a.order - b.order).slice(0, 3).map(t => t.content);
    if (!log) {
      try {
        await logs(db).insertOne({ ...fields, userId, dateKey, monthKey: dateKey.slice(0, 7), previewTodos,
          createdAt, stoppedFocusSeconds: 0, restAccumulatedSeconds: 0 }, { session });
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === 11000) throw new Error("DAILY_LOG_CONFLICT");
        throw error;
      }
    } else {
      // Mongo의 null 조건은 구버전의 누락 필드와 명시적 null 모두에 일치한다.
      const result = await logs(db).updateOne({ _id: log._id, userId, dateKey, revision: expected.revision },
        { $set: { ...fields, previewTodos } }, { session });
      if (!result.matchedCount) throw new Error("DAILY_LOG_CONFLICT");
    }
  }
  await db.collection("McpSource").insertMany(ids.map(itemId => ({
    userId, kind: "task", itemId, source: "chatgpt", createdAt,
  })), { session });
  await refreshReminder(db, session, userId);
  return ids;
}
