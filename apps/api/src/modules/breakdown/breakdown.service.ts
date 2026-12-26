import { setTimeout as delay } from "node:timers/promises";
import { createHash, randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { assertAuthenticatedWrite } from "../../common/auth/write-fence.js";
import { DailyLogRepository, isDailyLogConflict } from "../daily-log/daily-log.repository.js";
import { isDateKey } from "../thought/thought-extraction.js";
import type { ThoughtOwner } from "../thought/thought.repository.js";

const request = z.strictObject({
  dateKey: z.string().refine(isDateKey),
  todoId: z.string().min(1).max(128),
  requestId: z.string().trim().min(1).max(128),
  expectedRevision: z.number().int().nonnegative(),
});
const titleSchema = z.string().trim().min(1).max(160);
const apply = request.extend({ titles: z.array(titleSchema).min(1).max(7) });
const check = request.extend({ subtaskId: z.uuid(), done: z.boolean() });
type Request = z.infer<typeof request>;
type Change = z.infer<typeof apply> | z.infer<typeof check>;

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const key = (title: string) => title.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

function parse<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new Error("BREAKDOWN_INVALID");
  return parsed.data;
}

// MongoDB TTL 삭제가 지연되더라도 만료된 제안을 반환하지 않는다. 현재 사용자 범위에서만 오래된 요청을 정리한다.
async function receipt(tx: Prisma.TransactionClient, userId: string, id: string, fingerprint: string) {
  const cutoff = new Date(Date.now() - 86_400_000);
  const prior = await tx.breakdownRequest.findUnique({ where: { id } });
  if (prior && (prior.userId !== userId || prior.fingerprint !== fingerprint || prior.createdAt <= cutoff)) {
    throw new Error("CONFLICT");
  }
  await tx.breakdownRequest.deleteMany({ where: { userId, createdAt: { lte: cutoff } } });
  return prior;
}

async function target(tx: Prisma.TransactionClient, userId: string, input: Request) {
  const repo = new DailyLogRepository(tx);
  const log = await repo.findByDate(userId, input.dateKey);
  const todo = log?.todos.find(item => item.id === input.todoId);
  if (!log || !todo || todo.done || (log.revision ?? 0) !== input.expectedRevision) throw new Error("CONFLICT");
  return { repo, log, todo };
}

/** 제안과 실제 저장을 분리한다. 요청 ID는 사용자 범위에서 재사용하며 다른 동작·입력으로 재사용할 수 없다. */
export class BreakdownService {
  constructor(
    private readonly db: PrismaClient,
    private readonly limit: number,
    private readonly generate: (title: string) => Promise<string[]>,
  ) {}

  private async write<T>(owner: ThoughtOwner, action: (tx: Prisma.TransactionClient) => Promise<T>) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.db.$transaction(async tx => {
          await assertAuthenticatedWrite(tx, owner);
          return action(tx);
        });
      } catch (error) {
        if (!isDailyLogConflict(error) && (error as { code?: string })?.code !== "P2002") throw error;
        if (attempt >= 5) throw new Error("CONFLICT");
        // 세션 쓰기 충돌 시 선행 요청이 끝난 뒤 저장된 결과를 다시 확인한다.
        await delay(20 * 2 ** attempt);
      }
    }
  }

  /** 기존 AI 사용량을 공유한다. 외부 요청은 트랜잭션 밖에서 실행하고 같은 세션·시도·원본일 때만 제안을 보관한다. */
  async suggest(owner: ThoughtOwner, raw: unknown) {
    const input = parse(request, raw);
    const { userId } = owner;
    const id = digest([userId, input.requestId]);
    const fingerprint = digest(["suggest", input]);
    const attemptId = randomUUID();
    const claim = await this.write(owner, async tx => {
      const { todo } = await target(tx, userId, input);
      if (todo.subtasks.length >= 7) throw new Error("BREAKDOWN_INVALID");
      const title = parse(titleSchema, todo.content);
      const prior = await receipt(tx, userId, id, fingerprint);
      if (prior?.completedAt) return { saved: prior.suggestions };
      const quota = await tx.thoughtQuota.findUnique({ where: { userId } });
      const now = new Date();
      if (quota?.leaseUntil && quota.leaseUntil > now) throw new Error("BREAKDOWN_BUSY");
      const dayKey = now.toISOString().slice(0, 10);
      const count = quota?.dayKey === dayKey ? quota.count : 0;
      if (count >= this.limit) throw new Error("BREAKDOWN_LIMIT");
      const usage = {
        count: count + 1, dayKey, activeRecordId: id, activeAttemptId: attemptId,
        leaseUntil: new Date(now.getTime() + 60_000),
      };
      await tx.thoughtQuota.upsert({ where: { userId }, create: { userId, ...usage }, update: usage });
      await tx.breakdownRequest.upsert({
        where: { id }, create: { id, userId, fingerprint, attemptId, suggestions: [] }, update: { attemptId },
      });
      return { title, saved: null };
    });
    if (claim.saved) return claim.saved;
    const release = {
      where: { userId, activeRecordId: id, activeAttemptId: attemptId },
      data: { activeRecordId: null, activeAttemptId: null, leaseUntil: null },
    };
    try {
      const proposals = await this.generate(claim.title).catch(() => { throw new Error("BREAKDOWN_AI_FAILED"); });
      return await this.write(owner, async tx => {
        const { todo } = await target(tx, userId, input);
        const existing = new Set(todo.subtasks.map(item => key(item.title)));
        const suggestions = proposals.filter(title => !existing.has(key(title))).slice(0, 7 - todo.subtasks.length);
        const completedAt = new Date();
        const saved = await tx.breakdownRequest.updateMany({
          where: { id, userId, attemptId }, data: { suggestions, completedAt, attemptId: null },
        });
        const released = await tx.thoughtQuota.updateMany({
          ...release, where: { ...release.where, leaseUntil: { gt: completedAt } },
        });
        if (!saved.count || !released.count) throw new Error("CONFLICT");
        return suggestions;
      });
    } catch (error) {
      // 세션 종료 뒤에는 새 내용을 생성하지 않고 이 시도의 잠금만 해제한다.
      await this.db.thoughtQuota.updateMany(release).catch(() => undefined);
      throw error;
    }
  }

  /** 사용자가 선택·수정한 제목만 기존 목록 뒤에 추가한다. */
  async apply(owner: ThoughtOwner, raw: unknown) {
    return this.change(owner, parse(apply, raw));
  }

  /** 토글 대신 원하는 상태를 받아 재전송이 하위 완료를 되돌리지 않게 한다. */
  async check(owner: ThoughtOwner, raw: unknown) {
    return this.change(owner, parse(check, raw));
  }

  private async change(owner: ThoughtOwner, input: Change) {
    const { userId } = owner;
    const id = digest([userId, input.requestId]);
    const fingerprint = digest(["change", input]);
    return this.write(owner, async tx => {
      const prior = await receipt(tx, userId, id, fingerprint);
      if (prior) {
        if (!prior.completedAt) throw new Error("CONFLICT");
        const latest = await new DailyLogRepository(tx).findByDate(userId, input.dateKey);
        if (!latest) throw new Error("CONFLICT");
        return latest;
      }
      const { repo, log, todo } = await target(tx, userId, input);
      const now = new Date();
      let changed = true;
      const subtasks = [...todo.subtasks];
      if ("titles" in input) {
        if (subtasks.length + input.titles.length > 7) throw new Error("BREAKDOWN_INVALID");
        const titles = new Set([key(todo.content), ...subtasks.map(item => key(item.title))]);
        for (const title of input.titles) {
          if (titles.has(key(title))) throw new Error("BREAKDOWN_INVALID");
          titles.add(key(title));
          subtasks.push({ id: randomUUID(), title, done: false, completedAt: null });
        }
      } else {
        const index = subtasks.findIndex(item => item.id === input.subtaskId);
        if (index < 0) throw new Error("CONFLICT");
        changed = subtasks[index].done !== input.done;
        if (changed) {
          subtasks[index] = { ...subtasks[index], done: input.done, completedAt: input.done ? now : null };
        }
      }
      await tx.breakdownRequest.create({ data: { id, userId, fingerprint, suggestions: [], completedAt: now } });
      if (!changed) return log;
      const todos = log.todos.map(item => item.id === todo.id ? { ...todo, suggestBreakdown: false, subtasks } : item);
      return repo.replaceTodos(userId, input.dateKey, todos, log);
    });
  }
}
