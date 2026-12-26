import { findHistory, historySchema, validateHistory } from "./thought-history.js";
import { laterRefs, listLaterItems, resolveLaterItem, withLater, type LaterChoice } from "./later-plan.js";
import { setTimeout as delay } from "node:timers/promises";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma, PrismaClient, ThoughtRecord } from "@prisma/client";
import { assertAuthenticatedWrite } from "../../common/auth/write-fence.js";
import { DailyLogRepository, isDailyLogConflict } from "../daily-log/daily-log.repository.js";
import { normalizeDatePages, orderTodosByPages } from "../daily-log/daily-log.pages.js";
import { candidateSchema, readLater, type LaterItem } from "./thought-receipt.js";
import { isDateKey, localTimeToUtc, MAX_TARGET_DATES, type ExtractedThoughtItem } from "./thought-extraction.js";
import { isUndoableTodo, planThoughtDate, type ThoughtResultRef, type ThoughtTarget } from "./thought-plan.js";

export type ThoughtOwner = { userId: string; sessionToken: string };
export type CreateThoughtInput = ThoughtTarget & {
  clientRecordId: string; sourceText: string; recordedDateKey: string; timezone: string;
};

// 확인 대기 중에는 생성 영수증(배열)과 구별해 보관한다. 클라이언트가 제목이나 시각을 다시 보내지 않는다.
const reviewSchema = z.object({
  historySuggestions: z.array(historySchema).max(2).default([]),
  proposals: z.array(candidateSchema.extend({
    scheduledStartAt: z.iso.datetime().nullable(),
    classification: z.enum(["task", "later", "uncertain", "action"]).optional(),
    inferred: z.boolean().optional(),
    explicitDate: z.string().refine(isDateKey).nullish(),
    explicitTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullish(),
  })).max(40),
});

type Proposal = z.infer<typeof reviewSchema>["proposals"][number];

/** 날짜만 바꿀 때 작성 시간대의 시각은 유지한다. 이전 후보는 저장된 UTC 시각에서 복원한다. */
function selectedTask(item: Proposal, choice: string, timezone: string): ExtractedThoughtItem {
  const legacyTask = choice === "task" && !item.inferred && item.classification !== "action";
  const dateKey = legacyTask ? item.dateKey : choice;
  if (!isDateKey(dateKey) || dateKey.startsWith("0000-")) throw new Error("INVALID_THOUGHT");
  let scheduledStartAt = item.scheduledStartAt ? new Date(item.scheduledStartAt) : null;
  if (item.explicitTime || (scheduledStartAt && dateKey !== item.dateKey)) {
    const time = item.explicitTime ?? new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone, hourCycle: "h23", hour: "2-digit", minute: "2-digit",
    }).format(scheduledStartAt!);
    scheduledStartAt = localTimeToUtc(dateKey, time, timezone);
    if (!scheduledStartAt) throw new Error("THOUGHT_TIME_INVALID");
  }
  return { ...item, dateKey, scheduledStartAt };
}

const LEASE_MS = 60_000;
const MAX_ATTEMPTS = 4;
const terminalStates = new Set(["committed", "no_tasks", "undone", "cancelled"]);

function fingerprint(input: CreateThoughtInput) {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

export function readThoughtResults(record: Pick<ThoughtRecord, "result">): ThoughtResultRef[] {
  const { result } = record;
  const refs = result && typeof result === "object" && !Array.isArray(result) ? result.refs : result;
  return Array.isArray(refs) ? refs as unknown as ThoughtResultRef[] : [];
}

function affectedDates(record: Pick<ThoughtRecord, "result">) {
  return [...new Set(readThoughtResults(record).filter(ref => ref.todoId).map(ref => ref.dateKey))];
}

/** 검색과 보관함이 같은 기존 메모를 가리키도록 날짜 문서 ID에 구분자를 붙인다. */
function legacyMemo(log: { id: string; dateKey: string; memo: string | null; createdAt: Date }) {
  return {
    id: `legacy:${log.id}`, clientRecordId: null, sourceText: log.memo!, recordedDateKey: log.dateKey,
    targetDateKey: log.dateKey, targetPageId: null, mode: "current", state: "legacy", errorCode: null,
    createdAt: log.createdAt.toISOString(), results: [], historySuggestions: [], affectedDates: [],
  };
}

function validateTodoId(todoId: string) {
  if (!todoId.trim() || todoId.length > 200) throw new Error("TODO_NOT_FOUND");
}

function isRetryable(error: unknown) {
  return isDailyLogConflict(error) || ["P2002", "P2034"].includes((error as { code?: string } | null)?.code ?? "");
}

/** 원문과 작업 상태를 사용자별로 저장하고 날짜 로그의 공통 writer와 하나의 commit으로 연결한다. */
export class ThoughtRepository {
  constructor(private readonly prisma: PrismaClient, private readonly dailyLimit: number, private readonly recordDailyLimit = 120) {}

  private async transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try { return await this.prisma.$transaction(work, { timeout: 12_000 }); }
      catch (error) {
        if (attempt >= 5 || !isRetryable(error)) throw error;
        // 같은 계정의 선행 기록이 세션 검증과 저장을 마칠 시간을 두고 다시 읽는다.
        await delay(20 * 2 ** attempt);
      }
    }
  }

  async create(owner: ThoughtOwner, input: CreateThoughtInput) {
    const payloadFingerprint = fingerprint(input);
    return this.transaction(async tx => {
      await assertAuthenticatedWrite(tx, owner);
      const existing = await tx.thoughtRecord.findUnique({ where: { userId_clientRecordId: { userId: owner.userId, clientRecordId: input.clientRecordId } } });
      if (existing) {
        if (existing.fingerprint !== payloadFingerprint) throw new Error("THOUGHT_REQUEST_CONFLICT");
        return existing;
      }
      const now = new Date();
      const dayKey = now.toISOString().slice(0, 10);
      const quota = await tx.thoughtQuota.findUnique({ where: { userId: owner.userId } });
      const recordCount = quota?.recordDayKey === dayKey ? quota.recordCount ?? 0 : 0;
      const sameWindow = quota?.recordWindowStartedAt && now.getTime() - quota.recordWindowStartedAt.getTime() < 60_000;
      const windowCount = sameWindow ? quota?.recordWindowCount ?? 0 : 0;
      if (recordCount >= this.recordDailyLimit || windowCount >= 10) throw new Error("THOUGHT_RECORD_LIMIT");
      const recordQuota = { recordDayKey: dayKey, recordCount: recordCount + 1, recordWindowStartedAt: sameWindow ? quota!.recordWindowStartedAt : now, recordWindowCount: windowCount + 1 };
      if (quota) await tx.thoughtQuota.update({ where: { userId: owner.userId }, data: recordQuota });
      else await tx.thoughtQuota.create({ data: { userId: owner.userId, dayKey, count: 0, ...recordQuota } });
      return tx.thoughtRecord.create({ data: { ...input, userId: owner.userId, fingerprint: payloadFingerprint, state: "saved" } });
    });
  }

  async get(userId: string, id: string) {
    if (!/^[a-f\d]{24}$/i.test(id)) throw new Error("THOUGHT_NOT_FOUND");
    const record = await this.prisma.thoughtRecord.findFirst({ where: { userId, id } });
    if (!record) throw new Error("THOUGHT_NOT_FOUND");
    return record;
  }

  private async findInTransaction(tx: Prisma.TransactionClient, userId: string, id: string) {
    if (!/^[a-f\d]{24}$/i.test(id)) throw new Error("THOUGHT_NOT_FOUND");
    const record = await tx.thoughtRecord.findFirst({ where: { userId, id } });
    if (!record) throw new Error("THOUGHT_NOT_FOUND");
    return record;
  }

  async claim(owner: ThoughtOwner, id: string) {
    return this.transaction(async tx => {
      await assertAuthenticatedWrite(tx, owner);
      const record = await this.findInTransaction(tx, owner.userId, id);
      const now = new Date();
      if (record.state === "review" || terminalStates.has(record.state) || (record.state === "processing" && record.leaseUntil && record.leaseUntil > now)) return { record, attemptId: null };
      if (record.attemptCount >= MAX_ATTEMPTS) throw new Error("THOUGHT_ATTEMPT_LIMIT");
      const { attemptId, leaseUntil } = await this.reserveAI(tx, owner.userId, id, now);
      const updated = await tx.thoughtRecord.update({ where: { id }, data: { state: "processing", attemptId, leaseUntil, attemptCount: { increment: 1 }, errorCode: null } });
      return { record: updated, attemptId };
    });
  }

  /** 원문 정리와 첫 행동 제안은 사용자의 일일 한도와 동시 실행 잠금을 공유한다. */
  private async reserveAI(tx: Prisma.TransactionClient, userId: string, id: string, now: Date) {
    const dayKey = now.toISOString().slice(0, 10);
    const quota = await tx.thoughtQuota.findUnique({ where: { userId } });
    if (quota?.activeAttemptId && quota.leaseUntil && quota.leaseUntil > now) throw new Error("THOUGHT_BUSY");
    const count = quota?.dayKey === dayKey ? quota.count : 0;
    if (count >= this.dailyLimit) throw new Error("THOUGHT_DAILY_LIMIT");
    const attemptId = randomUUID();
    const leaseUntil = new Date(now.getTime() + LEASE_MS);
    const quotaData = { dayKey, count: count + 1, activeRecordId: id, activeAttemptId: attemptId, leaseUntil };
    if (quota) await tx.thoughtQuota.update({ where: { userId }, data: quotaData });
    else await tx.thoughtQuota.create({ data: { userId, ...quotaData } });
    return { attemptId, leaseUntil };
  }

  private async release(tx: Prisma.TransactionClient, userId: string, id: string, attemptId: string) {
    await tx.thoughtQuota.updateMany({ where: { userId, activeRecordId: id, activeAttemptId: attemptId }, data: { activeRecordId: null, activeAttemptId: null, leaseUntil: null } });
  }

  /** 이미 시작된 공급자 요청은 트랜잭션 재시도 중 다시 호출하지 않고 확정 결과만 저장한다. */
  async commit(owner: ThoughtOwner, id: string, attemptId: string, items: ExtractedThoughtItem[], review = false, classified = false, historyContext?: ThoughtRecord) {
    // 부가 조회가 실패해도 원래 AI 결과는 검토할 수 있도록 쓰기 트랜잭션 밖에서 준비한다.
    const historySuggestions = review && classified && historyContext?.userId === owner.userId && historyContext.id === id
      ? await findHistory(this.prisma, historyContext, items).catch(() => [])
      : [];
    return this.transaction(async tx => {
      await assertAuthenticatedWrite(tx, owner);
      const record = await this.findInTransaction(tx, owner.userId, id);
      if (record.state === "cancelled" && record.attemptId === attemptId) {
        await this.release(tx, owner.userId, id, attemptId);
        return tx.thoughtRecord.update({ where: { id }, data: { attemptId: null, leaseUntil: null } });
      }
      if (record.state !== "processing" || record.attemptId !== attemptId) return record;
      const quota = await tx.thoughtQuota.findUnique({ where: { userId: owner.userId } });
      const now = new Date();
      if (quota?.activeAttemptId !== attemptId || !quota.leaseUntil || quota.leaseUntil <= now) throw new Error("THOUGHT_EXPIRED");
      await this.release(tx, owner.userId, id, attemptId);
      if (review) {
        const proposals = items.map(item => ({ ...item, scheduledStartAt: item.scheduledStartAt?.toISOString() ?? null }));
        return tx.thoughtRecord.update({ where: { id }, data: {
          state: "review", result: historySuggestions.length ? { proposals, historySuggestions } : { proposals }, attemptId: null, leaseUntil: null,
        } });
      }
      return this.applyItems(tx, record, items, classified ? [] : undefined);
    });
  }

  /** 구절별 분류 확인은 저장된 후보만 사용한다. 재전송과 취소 경합은 같은 기록의 최종 상태로 수렴한다. */
  async confirm(owner: ThoughtOwner, id: string, choices?: string[] | null) {
    return this.transaction(async tx => {
      await assertAuthenticatedWrite(tx, owner);
      const record = await this.findInTransaction(tx, owner.userId, id);
      if (record.state !== "review") return record;
      const { proposals, historySuggestions } = reviewSchema.parse(record.result);
      // 구버전의 일괄 확인으로 보류한 구절까지 등록하지 않는다.
      if (choices == null && (!proposals.length || proposals.some(item => item.classification))) return record;
      const selection = choices ?? proposals.map(() => "task");
      // 구버전 또는 설정을 끈 클라이언트는 원문 후보만 보낸다.
      if (selection.length !== proposals.length && selection.length !== proposals.length + historySuggestions.length) throw new Error("INVALID_THOUGHT");
      const selectedHistory = historySuggestions.flatMap((item, i) => {
        const choice = selection[proposals.length + i];
        return choice !== undefined && choice !== "exclude" ? [{ item, choice }] : [];
      });
      await validateHistory(tx, record, proposals, selectedHistory);
      const tasks: ExtractedThoughtItem[] = [];
      const later: LaterItem[] = [];
      proposals.forEach((item, index) => {
        const choice = selection[index];
        if (choice === "exclude") return;
        if (choice === "later") later.push(candidateSchema.parse(item));
        else tasks.push(selectedTask(item, choice, record.timezone));
      });
      historySuggestions.forEach(({ title, dateKey, start, end }, index) => {
        const choice = selection[proposals.length + index];
        if (choice === undefined || choice === "exclude") return;
        const item = { title, dateKey, start, end };
        if (choice === "later") later.push(item);
        else tasks.push(selectedTask({ ...item, inferred: true, scheduledStartAt: null }, choice, record.timezone));
      });
      if (new Set(tasks.map(task => task.dateKey)).size > MAX_TARGET_DATES) throw new Error("INVALID_THOUGHT");
      return this.applyItems(tx, record, tasks, choices == null ? undefined : later);
    }).catch(async (error: unknown) => {
      if (!(error instanceof Error) || !["THOUGHT_TARGET_CHANGED", "THOUGHT_TIME_INVALID", "THOUGHT_HISTORY_CHANGED"].includes(error.message)) throw error;
      // 날짜별 저장이 전부 롤백된 뒤에만 수정 경로를 안내한다. 동시 확정·취소 결과가 있으면 우선한다.
      const latest = await this.get(owner.userId, id);
      return latest.state === "review" ? { ...latest, errorCode: error.message } : latest;
    });
  }

  /** 바로 정리와 확인 후 정리 모두 확정 시점의 페이지를 기준으로 중복을 검사한다. */
  private async applyItems(tx: Prisma.TransactionClient, record: ThoughtRecord, items: ExtractedThoughtItem[], later?: LaterItem[]) {
    const { id, userId } = record;
    const now = new Date();
    const refs: ThoughtResultRef[] = [];
    const grouped = new Map<string, ExtractedThoughtItem[]>();
    for (const item of items) grouped.set(item.dateKey, [...(grouped.get(item.dateKey) ?? []), item]);
    const dates = new DailyLogRepository(tx);
    for (const [dateKey, dateItems] of [...grouped].sort(([a], [b]) => a.localeCompare(b))) {
      const log = await dates.upsertDailyLog({ userId: userId, dateKey, monthKey: dateKey.slice(0, 7) });
      const plan = planThoughtDate(normalizeDatePages(log), dateItems, {
        targetDateKey: record.targetDateKey, targetPageId: record.targetPageId, mode: record.mode === "new" ? "new" : "current",
      }, dateKey, now);
      const saved = plan.changed ? await dates.replaceTodos(userId, dateKey, plan.todos, log, plan.pages) : log;
      refs.push(...plan.results.map(ref => ({ ...ref, commitRevision: saved.revision ?? 0 })));
    }
    refs.sort((a, b) => a.start - b.start);
    return tx.thoughtRecord.update({ where: { id }, data: {
      state: refs.some(ref => ref.status === "created") ? "committed" : "no_tasks",
      result: (later ? { refs, later } : refs) as Prisma.InputJsonValue,
      completedAt: now, attemptId: null, leaseUntil: null, errorCode: null,
    } });
  }

  /** 실패 상태는 같은 attempt에만 기록하며 원본이나 다른 정상 커밋은 변경하지 않는다. */
  async fail(userId: string, id: string, attemptId: string, errorCode: string) {
    return this.transaction(async tx => {
      const current = await this.findInTransaction(tx, userId, id);
      if (current.state === "cancelled" && current.attemptId === attemptId) {
        await this.release(tx, userId, id, attemptId);
        return tx.thoughtRecord.update({ where: { id }, data: { attemptId: null, leaseUntil: null } });
      }
      if (current.state !== "processing" || current.attemptId !== attemptId) return current;
      const result = await tx.thoughtRecord.updateMany({ where: { id, userId, state: "processing", attemptId }, data: { state: "failed", errorCode, attemptId: null, leaseUntil: null } });
      await this.release(tx, userId, id, attemptId);
      if (!result.count) return this.findInTransaction(tx, userId, id);
      return this.findInTransaction(tx, userId, id);
    });
  }

  async cancel(owner: ThoughtOwner, id: string) {
    return this.transaction(async tx => {
      await assertAuthenticatedWrite(tx, owner);
      const record = await this.findInTransaction(tx, owner.userId, id);
      if (terminalStates.has(record.state)) return record;
      // 공급자 호출은 이미 진행 중일 수 있으므로 해당 attempt의 lease는 완료/만료까지 유지한다.
      // 취소한 검토에 과거 할 일 제목과 출처 ID를 남기지 않는다.
      const review = record.state === "review" ? reviewSchema.parse(record.result) : null;
      return tx.thoughtRecord.update({ where: { id }, data: {
        state: "cancelled", errorCode: null,
        ...(review?.historySuggestions.length && { result: { proposals: review.proposals } }),
      } });
    });
  }

  async undo(owner: ThoughtOwner, id: string) {
    return this.transaction(async tx => {
      await assertAuthenticatedWrite(tx, owner);
      const record = await this.findInTransaction(tx, owner.userId, id);
      if (record.state === "undone") return record;
      if (record.state !== "committed") throw new Error("THOUGHT_NOT_COMMITTED");
      const refs = readThoughtResults(record);
      const dates = new DailyLogRepository(tx);
      for (const dateKey of affectedDates(record)) {
        const dateRefs = refs.filter(ref => ref.status === "created" && ref.dateKey === dateKey && ref.todoId);
        const log = await dates.findByDate(owner.userId, dateKey);
        // 이월한 항목을 삭제된 것으로 오인해 원문만 취소 상태로 남기지 않는다.
        const present = new Set(log?.todos.map(todo => todo.id));
        const missing = dateRefs.flatMap(ref => ref.todoId && !present.has(ref.todoId) ? [ref.todoId] : []);
        if (missing.length && await tx.dailyLog.findFirst({
          where: { userId: owner.userId, todos: { some: { id: { in: missing } } } }, select: { id: true },
        })) throw new Error("THOUGHT_UNDO_CONFLICT");
        if (!log) continue;
        const { pages, todos } = normalizeDatePages(log);
        for (const ref of dateRefs) {
          const todo = todos.find(t => t.id === ref.todoId);
          if (todo && !isUndoableTodo(todo, ref)) throw new Error("THOUGHT_UNDO_CONFLICT");
        }
        const todoIds = new Set(dateRefs.map(ref => ref.todoId));
        const kept = todos.filter(todo => !todoIds.has(todo.id));
        const createdPageIds = new Set(dateRefs.filter(ref => ref.createdPage).map(ref => ref.pageId));
        // 중간에 페이지의 순서/다른 내용이 변경되었을 수 있으므로 빈 페이지 제거는 보수적으로 한다.
        const pageRevisionUnchanged = dateRefs[0]?.commitRevision === (log.revision ?? 0);
        const remainingPages = pages.filter(page => !pageRevisionUnchanged || !createdPageIds.has(page.id) || kept.some(todo => todo.pageId === page.id));
        if (kept.length !== todos.length) await dates.replaceTodos(owner.userId, dateKey, orderTodosByPages(remainingPages, kept), log, remainingPages);
      }
      const newRefs = refs.map(ref => ref.status === "created" ? { ...ref, status: "undone" } : ref);
      const later = readLater(record.result);
      const result = later ? { ...withLater(record, later), refs: newRefs } : newRefs;
      return tx.thoughtRecord.update({ where: { id }, data: { state: "undone", result } });
    });
  }

  listLater(userId: string, cursor?: string | null) {
    return listLaterItems(this.prisma, userId, cursor);
  }

  /** AI 호출을 트랜잭션 밖에 두고, 응답 시점에도 같은 소유자의 미처리 항목인지 확인한다. */
  async suggestLater(owner: ThoughtOwner, id: string, start: number, generate: (title: string) => Promise<string>) {
    const { userId } = owner;
    const claim = await this.transaction(async tx => {
      await assertAuthenticatedWrite(tx, owner);
      const record = await this.findInTransaction(tx, userId, id);
      const item = readLater(record.result)?.find(row => row.start === start);
      if (!item) throw new Error("THOUGHT_NOT_FOUND");
      if (item.suggestion) return { cached: item.suggestion } as const;
      const lease = await this.reserveAI(tx, userId, id, new Date());
      return { title: item.title, ...lease } as const;
    });
    if (claim.cached != null) return claim.cached;
    const { attemptId, title } = claim;
    try {
      const suggestion = await generate(title).catch(() => { throw new Error("LATER_AI_FAILED"); });
      return await this.transaction(async tx => {
        await assertAuthenticatedWrite(tx, owner);
        const record = await this.findInTransaction(tx, userId, id);
        const later = readLater(record.result) ?? [];
        const item = later.find(row => row.start === start);
        if (!item || item.title !== title) throw new Error("THOUGHT_NOT_FOUND");
        const quota = await tx.thoughtQuota.findUnique({ where: { userId } });
        if (quota?.activeAttemptId !== attemptId || claim.leaseUntil <= new Date()) throw new Error("LATER_AI_FAILED");
        item.suggestion = suggestion;
        await tx.thoughtRecord.update({ where: { id }, data: { result: withLater(record, later) } });
        await this.release(tx, userId, id, attemptId);
        return suggestion;
      });
    } catch (error) {
      await this.transaction(tx => this.release(tx, userId, id, attemptId));
      throw error;
    }
  }

  resolveLater(owner: ThoughtOwner, input: LaterChoice) {
    return this.transaction(async tx => {
      await assertAuthenticatedWrite(tx, owner);
      const record = await this.findInTransaction(tx, owner.userId, input.recordId);
      return resolveLaterItem(tx, record, input);
    });
  }

  /** 기록 화면에서만 기존 메모 읽기를 허용한다. 변환과 취소는 실제 생각 ID만 받는다. */
  async archiveRecord(userId: string, id: string) {
    if (!/^legacy:[a-f\d]{24}$/i.test(id)) return recordView(await this.get(userId, id), "archive");
    const log = await this.prisma.dailyLog.findFirst({
      where: { userId, id: id.slice(7) }, select: { id: true, dateKey: true, memo: true, createdAt: true },
    });
    if (!log?.memo?.trim()) throw new Error("THOUGHT_NOT_FOUND");
    return legacyMemo(log);
  }

  /** 바로 저장한 원문만 요청할 때는 날짜 메모와 변환 중이거나 확정한 기록을 제외한다. */
  async archive(userId: string, limit: number, cursor?: string | null, dateKey?: string | null, pendingOnly = false) {
    if (dateKey != null && !isDateKey(dateKey)) throw new Error("INVALID_ARCHIVE_CURSOR");
    let before: { date: string; time: string; id: string } | null = null;
    if (cursor) {
      try {
        before = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
        if (!before || (dateKey && before.date !== dateKey) || !isDateKey(before.date) || !Number.isFinite(Date.parse(before.time)) || typeof before.id !== "string" || !/^(legacy:)?[a-f\d]{24}$/i.test(before.id)) throw new Error();
      } catch { throw new Error("INVALID_ARCHIVE_CURSOR"); }
    }
    const beforeTime = before ? new Date(before.time) : null;
    const recordCursor = before && beforeTime ? {
      OR: [
        { recordedDateKey: { lt: before.date } },
        { recordedDateKey: before.date, createdAt: { lt: beforeTime } },
        { recordedDateKey: before.date, createdAt: beforeTime, ...(before.id.startsWith("legacy:") ? {} : { id: { lt: before.id } }) },
      ],
    } : {};
    const [records, memos] = await Promise.all([
      this.prisma.thoughtRecord.findMany({ where: { userId, ...(pendingOnly ? { state: "saved" } : {}), ...(dateKey ? { recordedDateKey: dateKey } : {}), ...recordCursor }, orderBy: [{ recordedDateKey: "desc" }, { createdAt: "desc" }, { id: "desc" }], take: limit + 1 }),
      pendingOnly ? [] : this.prisma.dailyLog.findMany({
        where: { userId, memo: { not: null }, ...(dateKey ? { dateKey } : before ? { dateKey: { lte: before.date } } : {}) },
        select: { id: true, dateKey: true, memo: true, createdAt: true }, orderBy: { dateKey: "desc" }, take: limit + 2,
      }),
    ]);
    const items = [
      ...records.map(record => ({ ...recordView(record, "archive"), keyDate: record.recordedDateKey, keyTime: record.createdAt.toISOString() })),
      ...memos.filter(log => log.memo?.trim()).map(log => ({
        ...legacyMemo(log), keyDate: log.dateKey, keyTime: log.createdAt.toISOString(),
      })),
    ].sort((a, b) => b.keyDate.localeCompare(a.keyDate) || b.keyTime.localeCompare(a.keyTime) || b.id.localeCompare(a.id));
    const filtered = before ? items.filter(item => item.keyDate < before!.date || (item.keyDate === before!.date && (item.keyTime < before!.time || (item.keyTime === before!.time && item.id < before!.id)))) : items;
    const page = filtered.slice(0, limit);
    const last = page.at(-1);
    return { items: page, nextCursor: filtered.length > limit && last ? Buffer.from(JSON.stringify({ date: last.keyDate, time: last.keyTime, id: last.id })).toString("base64url") : null };
  }

  /** 할 일이 이월되거나 이름을 바꿔도 최초 생성 영수증의 UUID를 사용한다. */
  async todoSource(userId: string, todoId: string) {
    validateTodoId(todoId);
    const exists = await this.prisma.dailyLog.findFirst({
      where: { userId, todos: { some: { id: todoId } } }, select: { id: true },
    });
    if (!exists) return null;
    // 구버전 배열, 현재의 직접 생성 및 나중에 배치한 항목에서 생성에 성공한 참조만 찾는다.
    const match = { $elemMatch: { todoId, status: "created" } };
    const rows = await this.prisma.thoughtRecord.aggregateRaw({
      pipeline: [
        { $match: { userId, $or: [{ result: match }, { "result.refs": match }, { "result.laterRefs": match }] } },
        { $limit: 1 }, { $project: { _id: 0, id: { $toString: "$_id" } } },
      ],
      options: { maxTimeMS: 3000 },
    });
    const [source] = z.array(z.object({ id: z.string() })).parse(rows);
    return source ? this.archiveRecord(userId, source.id) : null;
  }

  /** 다음 행동 메모는 사용자가 열 때만 읽고 일반 일지나 위젯의 공개 항목에는 넣지 않는다. */
  async resumeNote(userId: string, todoId: string) {
    validateTodoId(todoId);
    const log = await this.prisma.dailyLog.findFirst({
      where: { userId, todos: { some: { id: todoId } } }, select: { todos: { select: { id: true, resumeNote: true } } },
    });
    return log?.todos.find(todo => todo.id === todoId)?.resumeNote ?? null;
  }

  /** 메모를 열었을 때와 같은 날짜·내용일 때만 교체한다. 같은 날짜에 반영을 마친 재전송은 그대로 돌려준다. */
  async saveResumeNote(owner: ThoughtOwner, todoId: string, raw: string, expectedText: string, dateKey: string) {
    validateTodoId(todoId);
    const text = raw.trim();
    if (text.length > 160 || expectedText.length > 160) throw new Error("INVALID_RESUME_NOTE");
    if (!isDateKey(dateKey)) throw new Error("INVALID_DATE_RANGE");
    return this.transaction(async tx => {
      await assertAuthenticatedWrite(tx, owner);
      const { userId } = owner;
      const log = await tx.dailyLog.findFirst({ where: { userId, todos: { some: { id: todoId } } } });
      const todo = log?.todos.find(item => item.id === todoId);
      if (!log || !todo) throw new Error("TODO_NOT_FOUND");
      if (log.dateKey !== dateKey) throw new Error("RESUME_NOTE_CONFLICT");
      const current = todo.resumeNote ?? "";
      if (current === text) return text;
      if (current !== expectedText) throw new Error("RESUME_NOTE_CONFLICT");
      const todos = log.todos.map(item => item.id === todoId ? { ...item, resumeNote: text || null } : item);
      await new DailyLogRepository(tx).replaceTodos(userId, log.dateKey, todos, log);
      return text;
    });
  }

  /** 원문 참조와 현재 항목을 비교해 편집/삭제/취소 이후의 상태도 표시한다. */
  async linkedTodos(userId: string, id: string) {
    const record = await this.get(userId, id);
    const refs = [...readThoughtResults(record), ...laterRefs(record)];
    // 이월 후에도 생성 당시의 영수증을 바꾸지 않고 사용자 소유 UUID로 현재 위치를 찾는다.
    const ids = refs.flatMap(ref => ref.todoId && ref.status === "created" ? [ref.todoId] : []);
    const logs = ids.length ? await this.prisma.dailyLog.findMany({
      where: { userId, todos: { some: { id: { in: ids } } } },
      select: { dateKey: true, todos: true },
    }) : [];
    return refs.map(ref => {
      const log = logs.find(log => log.todos.some(todo => todo.id === ref.todoId));
      const todo = log?.todos.find(todo => todo.id === ref.todoId);
      return { ...ref, dateKey: log?.dateKey ?? ref.dateKey, pageId: todo?.pageId ?? ref.pageId, currentTitle: todo?.content ?? null, done: todo?.done ?? null,
        linkState: ref.status === "undone" ? "undone" : ref.status === "duplicate" ? "duplicate" : todo ? "active" : "deleted" };
    });
  }
}

/** 기존 변환을 복구할 때는 그 실행 취소 범위만, 원문 조회에는 이후 옮긴 할 일까지 표시한다. */
export function recordView(record: ThoughtRecord, view: "conversion" | "archive" = "conversion") {
  const review = record.state === "review" ? reviewSchema.parse(record.result) : null;
  const moved = view === "archive" ? laterRefs(record) : [];
  const later = (readLater(record.result) ?? []).map(item => ({
    ...item, status: "later", todoId: null, pageId: null,
  }));
  const expired = record.state === "processing" && !!record.leaseUntil && record.leaseUntil <= new Date();
  return {
    id: record.id, clientRecordId: record.clientRecordId, sourceText: record.sourceText,
    recordedDateKey: record.recordedDateKey, targetDateKey: record.targetDateKey, targetPageId: record.targetPageId,
    mode: record.mode, state: expired ? "failed" : record.state, errorCode: expired ? "THOUGHT_EXPIRED" : record.errorCode, createdAt: record.createdAt.toISOString(),
    historySuggestions: review && view === "conversion" ? review.historySuggestions.map(({ title, start, end, dateKey, historyDateKey }) => ({
      title, start, end, dateKey, historyDateKey, classification: "inferred", explicitDate: null, status: "proposed", todoId: null, pageId: null,
    })) : [],
    results: review ? review.proposals.map(({ title, start, end, dateKey, classification, inferred, explicitDate }) => ({
      // 기존 API가 저장된 검토 건을 다시 열 수 있게 분류 문자열은 응답에서만 확장한다.
      title, start, end, dateKey, classification: inferred ? "inferred" : classification,
      explicitDate: inferred ? null : explicitDate, status: "proposed", todoId: null, pageId: null,
    })) : [...readThoughtResults(record), ...moved, ...later].sort((a, b) => a.start - b.start),
    affectedDates: affectedDates(record),
  };
}
