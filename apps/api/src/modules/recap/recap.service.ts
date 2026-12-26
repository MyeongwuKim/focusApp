import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { DailyRecap, Prisma, PrismaClient } from "@prisma/client";
import { assertAuthenticatedWrite } from "../../common/auth/write-fence.js";
import type { ThoughtOwner } from "../thought/thought.repository.js";
import { pastIdeas } from "./reflection.js";
import { activitySummary, serializeFacts, type RecapFacts, type summarizeDay } from "./recap-ai.js";

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const recapId = (userId: string, dateKey: string) => digest([userId, dateKey]);

/** 날짜별 활동과 동일하게 실제 완료 이벤트를 페이지별로 한 번만 센다. 진행 중인 타이머는 종료 시점이 확정된 후 합산한다. */
async function snapshot(tx: Prisma.TransactionClient, userId: string, dateKey: string, includePastIdeas: boolean) {
  const [log, thoughts, events, carries, ideas] = await Promise.all([
    tx.dailyLog.findUnique({ where: { userId_dateKey: { userId, dateKey } }, select: { todos: true, stoppedFocusSeconds: true, restAccumulatedSeconds: true } }),
    tx.thoughtRecord.findMany({
      // 빠른 저장과 집중 중 보관한 미정리 원문은 회고의 근거와 AI 입력 모두에서 제외한다.
      where: { userId, recordedDateKey: dateKey, state: { in: ["committed", "no_tasks", "undone"] } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { sourceText: true },
    }),
    tx.pageCompletionEvent.findMany({ where: { userId, occurrenceDateKey: dateKey }, select: { pageId: true } }),
    tx.todoCarry.findMany({ where: { userId, dateKey, undone: false }, select: { items: true } }),
    includePastIdeas === true ? pastIdeas(tx, userId, dateKey) : [],
  ]);
  const accepted = new Set<string>();
  const split = new Set<string>();
  let carried = 0;
  for (const { items } of carries) {
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      if (typeof item.sourceTodoId === "string") split.add(item.sourceTodoId);
      else if (typeof item.sourceThoughtId === "string") {
        accepted.add(item.sourceThoughtId);
        if (typeof item.ideaId === "string") accepted.add(item.ideaId);
      }
      else carried++;
    }
  }
  const pendingIds: string[] = [];
  const facts: RecapFacts = {
    done: [], pending: [], focusSeconds: Math.max(0, log?.stoppedFocusSeconds ?? 0),
    // 휴식이 없는 기존 회고는 같은 근거 해시를 유지한다.
    ...(log && log.restAccumulatedSeconds > 0 ? { restSeconds: log.restAccumulatedSeconds } : {}),
    pages: new Set(events.map(item => item.pageId)).size,
    carried, eligible: [],
    notes: thoughts.flatMap(row => row.sourceText.split(/(?:\r?\n|(?<=[.!?。！？])\s+)/u)).filter(text => text.trim()),
  };
  for (const todo of log?.todos ?? []) {
    if (todo.done) {
      facts.done.push(todo.content);
      facts.focusSeconds += Math.max(0, todo.actualFocusSeconds ?? 0);
    } else {
      if (!todo.startedAt && !todo.pausedAt && !split.has(todo.id)) facts.eligible.push(pendingIds.length);
      pendingIds.push(todo.id);
      facts.pending.push(todo.content);
      const end = todo.pausedAt ?? todo.completedAt;
      if (todo.startedAt && end) {
        const elapsed = Math.floor((end.getTime() - todo.startedAt.getTime()) / 1000);
        facts.focusSeconds += Math.max(0, elapsed - Math.max(0, todo.deviationSeconds ?? 0));
      }
    }
  }
  // 동일 제목의 완료 상태가 서로 바뀌어도 제안이 다른 UUID로 옮겨가지 않게 한다.
  const taskStates = log?.todos.map(({ id, done }) => [id, done]) ?? [];
  if (ideas.length) facts.ideas = ideas.map(idea => idea.sourceText);
  return { facts, pendingIds, ideas, accepted, fingerprint: digest({ facts, taskStates, ideas: ideas.length ? ideas : undefined }) };
}

const savedPlans = z.array(z.strictObject({ id: z.uuid(), todoId: z.string().min(1), title: z.string().min(2).max(80) })).max(9);

type Snapshot = Awaited<ReturnType<typeof snapshot>>;
const savedReflection = z.object({ id: z.uuid(), ideaId: z.uuid(), title: z.string().min(2).max(80) });

/** 이전 추천 배열을 계속 읽고, 과거 인용과 반복 일수는 최신 사용자 기록에서만 복원한다. */
function view(row: DailyRecap, state: Snapshot) {
  if (!row.generatedAt || !row.summary) return null;
  const stale = row.fingerprint !== state.fingerprint;
  const saved = row.suggestions;
  const payload = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : null;
  const suggestions = stale ? [] : savedPlans.parse(payload ? payload.plans : saved ?? []);
  const selected = savedReflection.safeParse(payload?.reflection).data;
  const idea = !stale && selected && !state.accepted.has(selected.id)
    ? state.ideas.find(entry => entry.ideaId === selected.ideaId && !state.accepted.has(entry.ideaId)) : null;
  const reflection = idea && selected ? { ...idea, id: selected.id, title: selected.title } : null;
  return { dateKey: row.dateKey, summary: row.summary, generatedAt: row.generatedAt.toISOString(), stale, suggestions, reflection };
}

async function currentRecap(tx: Prisma.TransactionClient, userId: string, dateKey: string) {
  const row = await tx.dailyRecap.findUnique({ where: { id: recapId(userId, dateKey) } });
  if (!row?.generatedAt) return null;
  // 구버전의 추천 배열은 당일 자료만으로 검증한다. 새 저장본은 생성 당시의 근거 범위를 다시 사용한다.
  const includesIdeas = !!row.suggestions && typeof row.suggestions === "object" && !Array.isArray(row.suggestions);
  return view(row, await snapshot(tx, userId, dateKey, includesIdeas));
}

/** 계획 반영 트랜잭션에서 같은 사용자의 최신 기록과 일치하는 제안만 다시 검증한다. */
export async function currentSuggestions(tx: Prisma.TransactionClient, userId: string, dateKey: string) {
  return (await currentRecap(tx, userId, dateKey))?.suggestions ?? [];
}

/** 같은 날짜에서 이미 추가했거나 근거가 바뀐 제안은 다시 추가하지 않는다. */
export async function currentReflection(tx: Prisma.TransactionClient, userId: string, dateKey: string) {
  return (await currentRecap(tx, userId, dateKey))?.reflection ?? null;
}

/** 날짜마다 마지막 성공본만 보존한다. AI 요청과 재시도 가능한 짧은 DB 트랜잭션의 경계를 분리한다. */
export class RecapService {
  constructor(
    private readonly db: PrismaClient,
    private readonly limit: number,
    private readonly summarize: (facts: RecapFacts) => ReturnType<typeof summarizeDay>,
  ) {}

  /** 화면 진입 시 저장본과 최신 근거의 변경 여부만 반환하고 AI를 호출하지 않는다. */
  async read(userId: string, dateKey: string) {
    return this.db.$transaction(tx => currentRecap(tx, userId, dateKey));
  }

  private async write<T>(owner: ThoughtOwner, action: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.db.$transaction(async tx => {
          await assertAuthenticatedWrite(tx, owner);
          return action(tx);
        });
      } catch (error) {
        const code = (error as { code?: string })?.code;
        if (attempt >= 3 || (code !== "P2034" && code !== "P2002")) throw error;
      }
    }
  }

  /** 같은 근거의 재요청은 저장본으로 응답한다. 다른 날짜와 Thinking Space도 동일한 사용자별 실행 한도를 공유한다. */
  async generate(owner: ThoughtOwner, dateKey: string, includePastIdeas = false) {
    const { userId } = owner;
    const id = recapId(userId, dateKey);
    const attemptId = randomUUID();
    const claim = await this.write(owner, async tx => {
      const row = await tx.dailyRecap.findUnique({ where: { id } });
      const state = await snapshot(tx, userId, dateKey, includePastIdeas);
      const { facts } = state;
      const saved = row && view(row, state);
      if (saved && !saved.stale) return { saved };
      if (!(facts.done.length || facts.pending.length || facts.notes.length || facts.pages || facts.carried)) {
        if (!(facts.focusSeconds || facts.restSeconds)) throw new Error("RECAP_EMPTY");
        // 할 일을 모두 옮긴 뒤 시간만 남았다면 모델이 고를 원문이 없으므로 수치만 저장한다.
        if (row?.leaseUntil && row.leaseUntil > new Date()) throw new Error("RECAP_BUSY");
        const data = {
          summary: activitySummary(facts), generatedAt: new Date(),
          // 조회 시에도 생성할 때와 같은 과거 생각 범위로 근거 해시를 비교한다.
          suggestions: includePastIdeas ? { plans: [], reflection: null } : [],
          fingerprint: state.fingerprint, attemptId: null, leaseUntil: null,
        };
        const updated = await tx.dailyRecap.upsert({
          where: { id }, create: { id, userId, dateKey, ...data }, update: data,
        });
        return { saved: view(updated, state)! };
      }
      serializeFacts(facts);

      const quota = await tx.thoughtQuota.findUnique({ where: { userId } });
      const now = new Date();
      if ((row?.leaseUntil && row.leaseUntil > now) || (quota?.leaseUntil && quota.leaseUntil > now)) throw new Error("RECAP_BUSY");
      const dayKey = now.toISOString().slice(0, 10);
      const count = quota?.dayKey === dayKey ? quota.count : 0;
      if (count >= this.limit) throw new Error("RECAP_LIMIT");
      const leaseUntil = new Date(now.getTime() + 60_000);
      const usage = { count: count + 1, dayKey, activeRecordId: id, activeAttemptId: attemptId, leaseUntil };
      await tx.thoughtQuota.upsert({ where: { userId }, create: { userId, ...usage }, update: usage });
      await tx.dailyRecap.upsert({
        where: { id }, create: { id, userId, dateKey, attemptId, leaseUntil }, update: { attemptId, leaseUntil },
      });
      return { ...state, saved: null };
    });
    if (claim.saved) return claim.saved;
    const release = {
      where: { userId, activeRecordId: id, activeAttemptId: attemptId },
      data: { activeRecordId: null, activeAttemptId: null, leaseUntil: null },
    };
    const clear = { attemptId: null, leaseUntil: null };
    try {
      // 이미 반영한 구절은 재생성 시 전송하지 않는다. 당일 반영·취소 자체로 기존 회고를 무효화하지 않는다.
      const available = claim.ideas.filter(idea => !claim.accepted.has(idea.ideaId));
      const input = { ...claim.facts };
      if (available.length) input.ideas = available.map(idea => idea.sourceText);
      else delete input.ideas;
      const { summary, suggestions: proposals, reflection: selected } = await this.summarize(input);
      const idea = selected && available[selected.index];
      const reflection = idea && selected && idea.sourceText === selected.source
        ? { ...idea, id: randomUUID(), title: selected.title } : null;
      const suggestions = savedPlans.parse(proposals.map(({ pendingIndex, title }) => {
        if (!claim.facts.eligible.includes(pendingIndex)) throw new Error("RECAP_AI_FAILED");
        return { id: randomUUID(), todoId: claim.pendingIds[pendingIndex], title };
      }));
      const stored = includePastIdeas === true ? {
        plans: suggestions,
        reflection: reflection ? { id: reflection.id, ideaId: reflection.ideaId, title: reflection.title } : null,
      } : suggestions;
      return await this.write(owner, async tx => {
        const latest = await snapshot(tx, userId, dateKey, includePastIdeas);
        if (latest.fingerprint !== claim.fingerprint || (reflection && latest.accepted.has(reflection.ideaId))) throw new Error("RECAP_CHANGED");
        const generatedAt = new Date();
        const updated = await tx.dailyRecap.updateMany({
          where: { id, attemptId, leaseUntil: { gt: generatedAt } },
          data: { summary, suggestions: stored, generatedAt, fingerprint: claim.fingerprint, ...clear },
        });
        if (!updated.count || !(await tx.thoughtQuota.updateMany(release)).count) throw new Error("RECAP_CHANGED");
        return { dateKey, summary, suggestions, reflection, generatedAt: generatedAt.toISOString(), stale: false };
      });
    } catch (error) {
      // 세션이 만료되어도 자신의 잠금만 해제한다. 실패한 정리는 lease 만료 후 복구할 수 있다.
      await this.db.$transaction([
        this.db.dailyRecap.updateMany({ where: { id, attemptId }, data: clear }),
        this.db.thoughtQuota.updateMany(release),
      ]).catch(() => undefined);
      throw error;
    }
  }
}
