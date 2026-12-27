import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Prisma, PrismaClient, TodoCarry } from "@prisma/client";
import { z } from "zod";
import { assertAuthenticatedWrite } from "../../common/auth/write-fence.js";
import { DailyLogRepository, isDailyLogConflict } from "../daily-log/daily-log.repository.js";
import { normalizeDatePages, orderTodosByPages } from "../daily-log/daily-log.pages.js";
import { isDateKey, localTimeToUtc } from "../thought/thought-extraction.js";
import { currentReflection, currentSuggestions } from "../recap/recap.service.js";
import type { ThoughtOwner } from "../thought/thought.repository.js";

const date = z.string().refine(isDateKey);
const inputSchema = z.object({
  dateKey: date, targetDateKey: date, targetPageId: z.string().min(1).max(200).nullish().transform(value => value ?? null),
  todoIds: z.array(z.string().min(1).max(200)).max(1000), requestId: z.uuid(), expectedRevision: z.number().int().nonnegative(),
  thoughtSuggestionId: z.uuid().nullish(),
  suggestions: z.array(z.object({ id: z.uuid(), title: z.string().trim().min(1).max(120) })).max(20).nullish(),
}).refine(({ targetDateKey, dateKey, todoIds, suggestions, thoughtSuggestionId }) => thoughtSuggestionId
  ? !todoIds.length && !suggestions?.length && Date.parse(targetDateKey) - Date.parse(dateKey) === 86_400_000
  : targetDateKey > dateKey &&
  (todoIds.length || suggestions?.length) && new Set(todoIds).size === todoIds.length &&
  (!suggestions?.length || (Date.parse(targetDateKey) - Date.parse(dateKey) === 86_400_000 &&
    new Set(suggestions.map(s => s.id)).size === suggestions.length)));

const items = z.array(z.union([
  z.object({ id: z.string(), title: z.string(), sourceThoughtId: z.uuid(), ideaId: z.uuid() }),
  z.object({ id: z.string(), title: z.string(), sourceTodoId: z.string() }),
  z.object({
    id: z.string(), title: z.string(), pageId: z.string(), order: z.number().int(), index: z.number().int(),
    scheduledStartAt: z.string().nullable(), muteReminderDateKey: z.string().nullable(),
  }),
])).nonempty();

function sourceIds(snapshots: z.infer<typeof items>) {
  return snapshots.flatMap(item => "sourceTodoId" in item ? [item.sourceTodoId] : []);
}

function duplicateKey(todo: { content: string; scheduledStartAt: Date | null }) {
  const title = todo.content.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
  return JSON.stringify([title, todo.scheduledStartAt?.toISOString().slice(0, 16) ?? null]);
}

const digest = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const conflict = () => new Error("CARRY_CONFLICT");
function view(row: TodoCarry, canUndo: boolean) {
  const snapshots = items.parse(row.items);
  return { id: row.id, dateKey: row.dateKey, targetDateKey: row.targetDateKey, targetPageId: row.targetPageId,
    thoughtSuggestionId: "sourceThoughtId" in snapshots[0] ? snapshots[0].sourceThoughtId : null,
    sourceTodoIds: [...new Set(sourceIds(snapshots))], titles: snapshots.map(item => item.title), undone: row.undone, canUndo: !row.undone && canUndo };
}

// 서버 알림 시간대의 시·분을 유지한다. DST로 사라진 시각은 임의로 바꾸지 않는다.
function reschedule(original: Date | null, target: string, timezone: string) {
  if (!original) return null;
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).format(original);
  const result = localTimeToUtc(target, clock, timezone);
  if (!result) throw new Error("CARRY_SCHEDULE");
  result.setUTCSeconds(original.getUTCSeconds(), original.getUTCMilliseconds());
  return result;
}

/** 출발일·도착일·이월 이력을 인증 세션과 같은 트랜잭션으로 저장한다. */
export class CarryRepository {
  constructor(private readonly db: PrismaClient, private readonly timezone: string) {}

  private async write<T>(owner: ThoughtOwner, action: (tx: Prisma.TransactionClient) => Promise<T>) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.db.$transaction(async tx => {
          await assertAuthenticatedWrite(tx, owner);
          return action(tx);
        }, { timeout: 12_000 });
      } catch (error) {
        if (!isDailyLogConflict(error) && (error as { code?: string } | null)?.code !== "P2002") throw error;
        if (attempt >= 5) throw conflict();
        // 같은 계정의 선행 쓰기가 커밋된 뒤 새 트랜잭션에서 세션과 이월 이력을 다시 확인한다.
        await delay(20 * 2 ** attempt);
      }
    }
  }

  /** 두 날짜 중 하나라도 변경된 이월은 내역만 보여 주고 취소를 막는다. */
  async list(userId: string, dateKey: string) {
    if (!isDateKey(dateKey)) throw new Error("INVALID_CARRY");
    const rows = await this.db.todoCarry.findMany({ where: { userId, dateKey }, orderBy: { createdAt: "desc" } });
    if (!rows.length) return [];
    const logs = await this.db.dailyLog.findMany({ where: { userId, dateKey: { in: [dateKey, ...rows.map(row => row.targetDateKey)] } }, select: { dateKey: true, revision: true } });
    const revisions = new Map(logs.map(log => [log.dateKey, log.revision]));
    return rows.map(row => view(row, revisions.get(dateKey) === row.sourceRevision && revisions.get(row.targetDateKey) === row.targetRevision));
  }

  /** 요청 ID의 재전송에는 기존 결과만 돌려준다. 원본 배열 위치와 예약 시각은 복구를 위해 보관한다. */
  async carry(owner: ThoughtOwner, raw: unknown) {
    const parsed = inputSchema.safeParse(raw);
    if (!parsed.success) throw new Error("INVALID_CARRY");
    const { userId } = owner;
    const { dateKey, targetDateKey, todoIds, targetPageId, requestId, expectedRevision } = parsed.data;
    const { suggestions, thoughtSuggestionId, ...legacy } = parsed.data;
    const id = digest([userId, requestId]), fingerprint = digest(thoughtSuggestionId ? { ...legacy, thoughtSuggestionId } : suggestions?.length ? { ...legacy, suggestions } : legacy);
    return this.write(owner, async tx => {
      const repo = new DailyLogRepository(tx);
      const previous = await tx.todoCarry.findFirst({ where: { id, userId } });
      if (previous) {
        if (previous.fingerprint !== fingerprint) throw conflict();
        const source = await repo.findByDate(userId, dateKey);
        const target = await repo.findByDate(userId, targetDateKey);
        return view(previous, source?.revision === previous.sourceRevision && target?.revision === previous.targetRevision);
      }
      // 원문만 있는 날은 로그가 없을 수 있다. 저장된 제안을 검증한 뒤에만 출발일을 만든다.
      const reflection = thoughtSuggestionId ? await currentReflection(tx, userId, dateKey) : null;
      if (thoughtSuggestionId && reflection?.id !== thoughtSuggestionId) throw conflict();
      const source = await repo.findByDate(userId, dateKey) ?? (reflection && expectedRevision === 0
        ? await repo.upsertDailyLog({ userId, dateKey, monthKey: dateKey.slice(0, 7) }) : null);
      if (!source || (source.revision ?? 0) !== expectedRevision) throw conflict();
      const from = normalizeDatePages(source), ids = new Set(todoIds);
      const ordered = orderTodosByPages(from.pages, from.todos);
      const selected = ordered.filter(todo => ids.has(todo.id));
      if (selected.length !== ids.size || new Set(selected.map(todo => todo.id)).size !== ids.size ||
        selected.some(todo => todo.done || todo.startedAt || todo.pausedAt)) throw conflict();

      // 한 번 세분화한 원본은 이월을 취소하기 전까지 다시 옮기거나 세분화하지 않는다.
      const active = await tx.todoCarry.findMany({ where: { userId, dateKey, undone: false }, select: { items: true } });
      const planned = new Set(active.flatMap(row => sourceIds(items.parse(row.items))));
      if (selected.some(todo => planned.has(todo.id))) throw conflict();
      const available = suggestions?.length ? await currentSuggestions(tx, userId, dateKey) : [];
      const generated = reflection
        ? [{ id: randomUUID(), title: reflection.title, sourceThoughtId: reflection.id, ideaId: reflection.ideaId }]
        : (suggestions ?? []).map(pick => {
        const match = available.find(option => option.id === pick.id);
        const original = match && ordered.find(todo => todo.id === match.todoId);
        if (!original || original.done || original.startedAt || original.pausedAt ||
          ids.has(original.id) || planned.has(original.id)) throw conflict();
        return { id: randomUUID(), title: pick.title, sourceTodoId: original.id };
      });

      const target = await repo.upsertDailyLog({ userId, dateKey: targetDateKey, monthKey: targetDateKey.slice(0, 7) });
      const to = normalizeDatePages(target);
      if (to.todos.some(todo => ids.has(todo.id))) throw conflict();
      if (reflection && to.todos.some(todo =>
        duplicateKey({ ...todo, scheduledStartAt: null }) === duplicateKey({ content: reflection.title, scheduledStartAt: null })
      )) throw new Error("CARRY_DUPLICATE");
      const pageId = targetPageId ?? randomUUID();
      if (!targetPageId) to.pages.push({ id: pageId, order: (to.pages.at(-1)?.order ?? -1) + 1, createdAt: new Date() });
      else if (!to.pages.some(page => page.id === pageId)) throw conflict();

      let order = to.todos.reduce((max, todo) => Math.max(max, todo.order), -1);
      const snapshots: z.infer<typeof items> = [];
      // 추천은 원본의 집중·예약 설정을 물려받지 않는 새 할 일이다.
      for (const item of generated) {
        to.todos.push({ id: item.id, pageId, content: item.title, order: ++order, done: false, createdAt: new Date(),
          startedAt: null, pausedAt: null, completedAt: null, scheduledStartAt: null, actualFocusSeconds: null,
          deviationSeconds: 0, resumeCount: 0, targetFocusMinutes: null, muteReminderDateKey: null });
        snapshots.push(item);
      }
      const positions = new Map(ordered.map((todo, index) => [todo.id, index]));
      for (const todo of selected) {
        to.todos.push({ ...todo, pageId, order: ++order,
          scheduledStartAt: reschedule(todo.scheduledStartAt, targetDateKey, this.timezone),
          muteReminderDateKey: todo.muteReminderDateKey === dateKey ? targetDateKey : todo.muteReminderDateKey });
        snapshots.push({ id: todo.id, title: todo.content, pageId: todo.pageId!, order: todo.order, index: positions.get(todo.id)!,
          scheduledStartAt: todo.scheduledStartAt?.toISOString() ?? null, muteReminderDateKey: todo.muteReminderDateKey ?? null });
      }
      // 기존 중복은 건드리지 않고 이번에 추가할 항목끼리, 또는 기존 미완료와 겹치는 경우에만 거절한다.
      const occupied = new Set(target.todos.filter(todo => !todo.done).map(duplicateKey));
      for (const todo of to.todos.slice(target.todos.length)) {
        const key = duplicateKey(todo);
        if (occupied.has(key)) throw new Error("CARRY_DUPLICATE");
        occupied.add(key);
      }
      const a = await repo.replaceTodos(userId, dateKey, orderTodosByPages(from.pages, ordered.filter(todo => !ids.has(todo.id))), source, from.pages);
      const b = await repo.replaceTodos(userId, targetDateKey, orderTodosByPages(to.pages, to.todos), target, to.pages);
      const row = await tx.todoCarry.create({ data: { id, userId, dateKey, targetDateKey, targetPageId: pageId, fingerprint,
        items: snapshots, sourceRevision: a.revision!, targetRevision: b.revision!, createdPage: !targetPageId } });
      return view(row, true);
    });
  }

  /** 양쪽 revision과 이동한 항목의 소속을 재검증한 뒤 이월로 생성한 빈 장만 제거한다. */
  async undo(owner: ThoughtOwner, id: string) {
    const { userId } = owner;
    return this.write(owner, async tx => {
      const row = await tx.todoCarry.findFirst({ where: { id, userId } });
      if (!row) throw conflict();
      if (row.undone) return view(row, false);
      const repo = new DailyLogRepository(tx);
      const source = await repo.findByDate(userId, row.dateKey), target = await repo.findByDate(userId, row.targetDateKey);
      if (!source || !target || source.revision !== row.sourceRevision || target.revision !== row.targetRevision) throw conflict();
      const from = normalizeDatePages(source), to = normalizeDatePages(target);
      const snapshots = items.parse(row.items).sort((a, b) =>
        ("index" in a ? a.index : -1) - ("index" in b ? b.index : -1));
      const ids = new Set(snapshots.map(item => item.id));
      const moving = new Map(to.todos.map(todo => [todo.id, todo]));
      if (moving.size !== to.todos.length || from.todos.some(todo => ids.has(todo.id))) throw conflict();
      for (const item of snapshots) {
        const todo = moving.get(item.id);
        if (!todo || todo.pageId !== row.targetPageId || todo.startedAt || todo.pausedAt || todo.done || todo.content !== item.title) throw conflict();
        if ("sourceTodoId" in item || "sourceThoughtId" in item) continue;
        if (!from.pages.some(page => page.id === item.pageId)) throw conflict();
        from.todos.splice(item.index, 0, { ...todo, pageId: item.pageId, order: item.order,
          scheduledStartAt: item.scheduledStartAt ? new Date(item.scheduledStartAt) : null, muteReminderDateKey: item.muteReminderDateKey });
      }
      const remaining = to.todos.filter(todo => !ids.has(todo.id));
      if (row.createdPage && remaining.some(todo => todo.pageId === row.targetPageId)) throw conflict();
      await repo.replaceTodos(userId, row.dateKey, from.todos.map((todo, order) => ({ ...todo, order })), source, from.pages);
      await repo.replaceTodos(userId, row.targetDateKey, orderTodosByPages(to.pages, remaining), target, to.pages.filter(page => !row.createdPage || page.id !== row.targetPageId));
      return view(await tx.todoCarry.update({ where: { id, userId }, data: { undone: true } }), false);
    });
  }
}
