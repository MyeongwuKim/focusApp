import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { assertAuthenticatedWrite } from "../../common/auth/write-fence.js";
import { normalizeDatePages, orderTodosByPages } from "../daily-log/daily-log.pages.js";
import { DailyLogRepository, isDailyLogConflict } from "../daily-log/daily-log.repository.js";
import { isDateKey } from "../thought/thought-extraction.js";
import type { ThoughtOwner } from "../thought/thought.repository.js";
import { destination, interpret, previewInput, selectItems, type Options } from "./planning.intent.js";

const timeInput = z.strictObject({
  dateKey: z.string().refine(isDateKey), expectedRevision: z.number().int().nonnegative(),
  todoId: z.string().min(1).max(200), scheduledStartAt: z.iso.datetime(),
});

const editable = (todo: { done: boolean; startedAt: Date | null; pausedAt: Date | null }) =>
  !todo.done && !todo.startedAt && !todo.pausedAt;

/** 날짜를 옮길 때는 기존 이월 계약을 사용하고, 같은 날짜에서 시각만 바꿀 때는 원본 버전을 검증한다. */
export class PlanningService {
  constructor(private db: PrismaClient, private timezone: string, private options: Options) {}

  /** 원문 정리와 AI 사용량을 공유한다. 전송 도중 세션이 바뀌거나 예약이 만료되면 결과를 버린다. */
  private async analyze(owner: ThoughtOwner, input: z.infer<typeof previewInput>) {
    if (!this.options.apiKey) return undefined;
    const { userId } = owner;
    const activeAttemptId = randomUUID();
    const activeRecordId = "schedule:" + activeAttemptId;
    const where = { userId, activeRecordId, activeAttemptId };
    await this.db.$transaction(async tx => {
      await assertAuthenticatedWrite(tx, owner);
      const quota = await tx.thoughtQuota.findUnique({ where: { userId } });
      const now = new Date();
      if (quota?.leaseUntil && quota.leaseUntil > now) throw new Error("PLAN_BUSY");
      const dayKey = now.toISOString().slice(0,10);
      const count = quota?.dayKey === dayKey ? quota.count : 0;
      if (count >= this.options.limit) throw new Error("PLAN_LIMIT");
      const data = { ...where, dayKey, count: count + 1, leaseUntil: new Date(+now + 60_000) };
      await tx.thoughtQuota.upsert({ where: { userId }, create: data, update: data });
    });
    const data = { activeAttemptId: null, activeRecordId: null, leaseUntil: null };
    try {
      const result = await interpret(input, this.options);
      await this.db.$transaction(async tx => {
        await assertAuthenticatedWrite(tx, owner);
        const released = await tx.thoughtQuota.updateMany({ where: { ...where, leaseUntil: { gt: new Date() } }, data });
        if (!released.count) throw new Error("PLAN_CONFLICT");
      });
      return result;
    } catch (error) {
      await this.db.thoughtQuota.updateMany({ where, data }).catch(() => undefined);
      throw error;
    }
  }

  async preview(owner: ThoughtOwner, raw: unknown) {
    const parsed = previewInput.safeParse(raw);
    if (!parsed.success) throw new Error("PLAN_INVALID");
    const input = parsed.data;
    const route = destination(input, this.timezone, new Date());
    const log = await new DailyLogRepository(this.db).findByDate(owner.userId, route.dateKey);
    if (!log) throw new Error("PLAN_NOT_FOUND");
    const { pages, todos } = normalizeDatePages(log);
    const candidates = orderTodosByPages(pages, todos).filter(editable);
    if (!candidates.length) throw new Error("PLAN_NOT_FOUND");
    const ai = await this.analyze(owner, input);
    const { items, reason } = selectItems(input, candidates, ai);
    if (route.scheduledStartAt && items.length !== 1) throw new Error("PLAN_AMBIGUOUS");
    return {
      ...route, expectedRevision: log.revision ?? 0, reason,
      items: items.map(({ id, content, scheduledStartAt, targetFocusMinutes }) =>
        ({ id, content, scheduledStartAt: scheduledStartAt?.toISOString() ?? null, targetFocusMinutes })),
    };
  }

  /** 승인 시점에만 변경한다. 같은 요청을 다시 보내면 동일한 적용 결과만 성공으로 반환한다. */
  async confirmTime(owner: ThoughtOwner, raw: unknown) {
    const parsed = timeInput.safeParse(raw);
    if (!parsed.success) throw new Error("PLAN_INVALID");
    const { dateKey, todoId, expectedRevision, scheduledStartAt } = parsed.data;
    const instant = new Date(scheduledStartAt);
    const local = new Intl.DateTimeFormat("sv-SE", { timeZone: this.timezone }).format(instant);
    if (local !== dateKey || +instant <= Date.now()) throw new Error("PLAN_CLOCK");
    try {
      return await this.db.$transaction(async tx => {
        await assertAuthenticatedWrite(tx, owner);
        const repo = new DailyLogRepository(tx);
        const log = await repo.findByDate(owner.userId, dateKey);
        const matches = log?.todos.filter(item => item.id === todoId);
        if (!log || !matches || matches.length !== 1 || !editable(matches[0])) throw new Error("PLAN_CONFLICT");
        const revision = log.revision ?? 0;
        if (matches[0].scheduledStartAt?.getTime() === +instant &&
            (revision === expectedRevision || revision === expectedRevision + 1)) return true;
        if (revision !== expectedRevision) throw new Error("PLAN_CONFLICT");
        const todos = log.todos.map(item => item.id === todoId ? { ...item, scheduledStartAt: instant } : item);
        await repo.replaceTodos(owner.userId, dateKey, todos, log);
        return true;
      });
    } catch (error) {
      if (isDailyLogConflict(error)) throw new Error("PLAN_CONFLICT");
      throw error;
    }
  }
}
