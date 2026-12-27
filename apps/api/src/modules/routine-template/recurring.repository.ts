import { setTimeout as wait } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import type { Prisma, PrismaClient, RecurringTodo } from "@prisma/client";
import { z } from "zod";
import { assertAuthenticatedWrite } from "../../common/auth/write-fence.js";
import { DailyLogRepository, isDailyLogConflict, type TodoItemRecord } from "../daily-log/daily-log.repository.js";
import { normalizeDatePages, orderTodosByPages } from "../daily-log/daily-log.pages.js";
import { isDateKey, isTimezone, localTimeToUtc } from "../thought/thought-extraction.js";
import type { ThoughtOwner } from "../thought/thought.repository.js";

const date = z.string().refine(isDateKey);
const ruleSchema = z.object({
  clientRequestId: z.uuid(),
  content: z.string().trim().min(1).max(160).regex(/^[^\p{Cc}]+$/u),
  weekdays: z.array(z.int().min(0).max(6)).min(1).max(7)
    .refine(days => new Set(days).size === days.length).transform(days => days.sort()),
  startDateKey: date,
  endDateKey: date.nullish().transform(value => value ?? null),
  scheduledTimeHHmm: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullish().transform(value => value ?? null),
  timeZone: z.string().regex(/^[A-Za-z][A-Za-z0-9_+./-]{0,63}$/).refine(isTimezone),
  sourceTodoId: z.string().min(1).max(200).nullish().transform(value => value ?? null),
}).refine(rule => !rule.endDateKey || rule.startDateKey <= rule.endDateKey);

type Rule = Omit<z.infer<typeof ruleSchema>, "clientRequestId">;
const normalize = (title: string) => title.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
const conflict = () => new Error("RECURRENCE_CONFLICT");

/** 날짜는 규칙 생성 당시의 달력 기준이다. 시작일의 원본에서 반복을 설정했으면 그날은 추가하지 않는다. */
export function occurs(rule: Rule, dateKey: string) {
  return dateKey >= rule.startDateKey && (!rule.sourceTodoId || dateKey !== rule.startDateKey) &&
    (!rule.endDateKey || dateKey <= rule.endDateKey) &&
    rule.weekdays.includes(new Date(dateKey + "T00:00:00Z").getUTCDay());
}

function overlaps(a: Rule, b: Rule) {
  if (normalize(a.content) !== normalize(b.content) || a.scheduledTimeHHmm !== b.scheduledTimeHHmm) return false;
  const start = new Date(Math.max(Date.parse(a.startDateKey), Date.parse(b.startDateKey)));
  // 시작일 자체가 원본이면 다음 주 같은 요일까지 비교해야 한다.
  for (let i = 0; i <= 7; i++) {
    if (start.getUTCFullYear() > 9999) break;
    const key = start.toISOString().slice(0, 10);
    if (occurs(a, key) && occurs(b, key)) return true;
    start.setUTCDate(start.getUTCDate() + 1);
  }
  return false;
}

/** 각 요일에 여러 할 일을 둘 수 있도록 기존의 단일 루틴 템플릿 연결과 분리한다. */
export class RecurringRepository {
  constructor(private readonly db: PrismaClient) {}

  private async write<T>(owner: ThoughtOwner, action: (tx: Prisma.TransactionClient) => Promise<T>) {
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        return await this.db.$transaction(async tx => {
          // 계정 삭제·로그아웃뿐 아니라 같은 사용자의 규칙 종료와 날짜 생성도 직렬화한다.
          await assertAuthenticatedWrite(tx, owner);
          return action(tx);
        }, { timeout: 12_000 });
      } catch (error) {
        if (!isDailyLogConflict(error) && (error as { code?: string })?.code !== "P2002") throw error;
        // MongoDB가 경쟁 쓰기를 즉시 거부하므로 먼저 시작한 트랜잭션의 커밋을 기다린다.
        if (attempt < 3) await wait(20 * 2 ** attempt);
      }
    }
    throw conflict();
  }

  list(userId: string) {
    return this.db.recurringTodo.findMany({ where: { userId, stopped: false }, orderBy: { createdAt: "asc" } });
  }

  /** 동일 요청의 재전송은 이전 규칙을 반환하고 서로 다른 입력으로 같은 ID를 쓰면 거부한다. */
  async create(owner: ThoughtOwner, raw: unknown) {
    const parsed = ruleSchema.safeParse(raw);
    if (!parsed.success) throw new Error("INVALID_RECURRENCE");
    const { clientRequestId, ...rule } = parsed.data;
    if (!overlaps(rule, rule)) throw new Error("INVALID_RECURRENCE");
    const { userId } = owner;
    const id = createHash("sha256").update(JSON.stringify([userId, clientRequestId])).digest("hex");
    return this.write(owner, async tx => {
      const existing = await tx.recurringTodo.findUnique({ where: { id } });
      if (existing) {
        if (existing.userId !== userId || existing.stopped ||
            (Object.keys(rule) as (keyof Rule)[]).some(key => !isDeepStrictEqual(existing[key], rule[key]))) {
          throw conflict();
        }
        return existing;
      }
      if (rule.sourceTodoId) {
        const log = await new DailyLogRepository(tx).findByDate(userId, rule.startDateKey);
        if (!log?.todos.some(todo => todo.id === rule.sourceTodoId)) throw conflict();
      }
      const rules = await tx.recurringTodo.findMany({ where: { userId, stopped: false } });
      if (rules.length >= 100) throw new Error("RECURRENCE_LIMIT");
      if (rules.some(other => overlaps(rule, other))) throw new Error("RECURRENCE_DUPLICATE");
      return tx.recurringTodo.create({ data: { ...rule, userId, id } });
    });
  }

  /** 생성된 날짜의 활동 기록을 바꾸지 않고 이후 생성만 중단한다. */
  async stop(owner: ThoughtOwner, id: string) {
    if (!/^[a-f0-9]{64}$/.test(id)) throw new Error("INVALID_RECURRENCE");
    return this.write(owner, async tx => {
      const result = await tx.recurringTodo.updateMany({ where: { id, userId: owner.userId }, data: { stopped: true } });
      if (!result.count) throw conflict();
      return true;
    });
  }

  /** 날짜를 열 때 빠진 규칙만 첫 페이지에 추가한다. 생성 이력과 날짜 저장은 함께 커밋한다. */
  async materialize(owner: ThoughtOwner, dateKey: string) {
    if (!isDateKey(dateKey)) throw new Error("INVALID_RECURRENCE");
    const { userId } = owner;
    return this.write(owner, async tx => {
      const rules = await tx.recurringTodo.findMany({ where: { userId, stopped: false }, orderBy: { createdAt: "asc" } });
      const due = rules.filter(rule => occurs(rule, dateKey));
      if (!due.length) return 0;
      const receipt = (rule: RecurringTodo) => rule.id + ":" + dateKey;
      const previous = await tx.recurringOccurrence.findMany({ where: { userId, id: { in: due.map(receipt) } } });
      const applied = new Set(previous.map(item => item.id));
      const missing = due.filter(rule => !applied.has(receipt(rule)));
      if (!missing.length) return 0;

      const repository = new DailyLogRepository(tx);
      const log = await repository.upsertDailyLog({ userId, dateKey, monthKey: dateKey.slice(0, 7) });
      const { pages, todos } = normalizeDatePages(log);
      const createdAt = new Date();
      if (!pages.length) pages.push({ id: randomUUID(), order: 0, createdAt });
      const added: TodoItemRecord[] = [];
      const duplicateKey = (content: string, at: Date | null) =>
        JSON.stringify([normalize(content), at?.toISOString().slice(0, 16) ?? null]);
      const existing = new Set(todos.map(todo => duplicateKey(todo.content, todo.scheduledStartAt)));
      let order = todos.reduce((max, todo) => Math.max(max, todo.order + 1), 0);
      for (const rule of missing) {
        // 서머타임으로 존재하지 않는 시각은 임의로 옮기지 않고 그날만 시간 없이 추가한다.
        const scheduledStartAt = rule.scheduledTimeHHmm ? localTimeToUtc(dateKey, rule.scheduledTimeHHmm, rule.timeZone) : null;
        const key = duplicateKey(rule.content, scheduledStartAt);
        if (existing.has(key)) continue;
        existing.add(key);
        added.push({
          id: randomUUID(), pageId: pages[0].id, content: rule.content, order: order++, createdAt,
          done: false, scheduledStartAt, startedAt: null, pausedAt: null, completedAt: null,
          deviationSeconds: 0, resumeCount: 0, actualFocusSeconds: null, subtasks: [],
        });
      }
      if (added.length) {
        const ordered = orderTodosByPages(pages, [...todos, ...added]);
        await repository.replaceTodos(userId, dateKey, ordered, log, pages);
      }
      // 이미 같은 할 일이 있었어도 사용자가 삭제한 뒤 반복 항목으로 다시 생기지 않도록 기록한다.
      await tx.recurringOccurrence.createMany({ data: missing.map(rule => ({ userId, id: receipt(rule) })) });
      return added.length;
    });
  }
}
