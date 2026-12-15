import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { ActiveFlow, Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { assertAuthenticatedWrite } from "../../common/auth/write-fence.js";
import { DailyLogRepository, isDailyLogConflict } from "../daily-log/daily-log.repository.js";
import { normalizeDatePages, orderTodosByPages } from "../daily-log/daily-log.pages.js";
import { DailyLogService } from "../daily-log/daily-log.service.js";
import { isDateKey } from "../thought/thought-extraction.js";
import type { ThoughtOwner } from "../thought/thought.repository.js";
import { activeTimers, flowView } from "./execution.state.js";

type Tx = Prisma.TransactionClient;
const id = z.string().trim().min(1).max(200);
const request = z.strictObject({ requestId: id, expectedRevision: z.number().int().nonnegative() });
const date = z.string().refine(isDateKey);
const start = request.extend({ dateKey: date, pageId: id });
const stop = request.extend({ dateKey: date, todoId: id });
const control = request.extend({
  sessionId: z.uuid(), version: z.number().int().positive(), currentTodoId: id,
  action: z.enum(["COMPLETE", "SKIP", "STOP", "RESUME"]),
});
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

async function readLog(tx: Tx, userId: string, dateKey: string, revision?: number) {
  const log = await new DailyLogRepository(tx).findByDate(userId, dateKey);
  if (!log || (revision !== undefined && revision !== (log.revision ?? 0))) throw new Error("CONFLICT");
  return log;
}

/** 원래 날짜의 실행 세션을 읽는다. 클라이언트에서 선택한 페이지와 날짜는 참조하지 않는다. */
export async function readActiveFlow(tx: Tx, userId: string) {
  const flow = await tx.activeFlow.findUnique({ where: { userId } });
  if (!flow) return null;
  return flowView(flow, await readLog(tx, userId, flow.dateKey));
}

/** 건너뛰기와 종료는 날짜 기록을 바꾸지 않는다. 완료는 외부 체크와 같은 날짜 writer에서 다음 대상으로 넘어간다. */
async function transition(tx: Tx, flow: ActiveFlow, input: z.infer<typeof control>, timezone: string) {
  const { userId, dateKey, sessionId, version, remainingIds } = flow;
  const where = { userId, sessionId, version };
  if (input.version !== version || input.currentTodoId !== remainingIds[0]) throw new Error("CONFLICT");
  const log = await readLog(tx, userId, dateKey, input.expectedRevision);
  const view = flowView(flow, log);
  if (!view || view.currentTodoId !== input.currentTodoId) throw new Error("CONFLICT");
  let skippedCount = view.skippedCount;
  switch (input.action) {
    case "STOP":
      await tx.activeFlow.delete({ where });
      break;
    case "RESUME":
      if (!flow.paused) throw new Error("CONFLICT");
      if ((await activeTimers(tx, userId)).length) throw new Error("FLOW_BUSY");
      await tx.activeFlow.update({ where, data: { paused: false, version: version + 1 } });
      break;
    case "SKIP":
      if (flow.paused) throw new Error("FLOW_BUSY");
      skippedCount++;
      if (remainingIds.length === 1) await tx.activeFlow.delete({ where });
      else await tx.activeFlow.update({ where, data: {
        remainingIds: remainingIds.slice(1), skippedIds: [...flow.skippedIds, input.currentTodoId], version: version + 1,
      } });
      break;
    case "COMPLETE":
      if (flow.paused) throw new Error("FLOW_BUSY");
      await new DailyLogService(new DailyLogRepository(tx), timezone, false)
        .completeTodo({ userId, dateKey, todoId: input.currentTodoId });
      break;
  }
  return { dateKey, sessionId, skippedCount };
}

/** 종료 시점의 실제 초만 원래 날짜에 누적하고, 상위와 하위 체크 상태·목표 시간은 유지한다. */
async function stopFocus(tx: Tx, userId: string, input: z.infer<typeof stop>) {
  const log = await readLog(tx, userId, input.dateKey, input.expectedRevision);
  const todo = log.todos.find(item => item.id === input.todoId);
  if (!todo?.startedAt || todo.done) throw new Error("CONFLICT");
  const end = todo.pausedAt?.getTime() ?? Date.now();
  const seconds = Math.max(0, Math.floor((end - todo.startedAt.getTime()) / 1000) - todo.deviationSeconds);
  const todos = log.todos.map(item => item.id === todo.id ? {
    ...todo, startedAt: null, pausedAt: null, completedAt: null, actualFocusSeconds: null,
    deviationSeconds: 0, resumeCount: 0,
  } : item);
  await new DailyLogRepository(tx).replaceTodos(userId, input.dateKey, todos, log, undefined, undefined, seconds);
  return { dateKey: input.dateKey, sessionId: null, skippedCount: 0 };
}

/** 첫 요청에서만 당시 미완료 순서를 고정한다. 페이지가 비었거나 다른 실행이 있으면 생성하지 않는다. */
async function startFlow(tx: Tx, userId: string, input: z.infer<typeof start>) {
  const { dateKey, pageId } = input;
  const log = await readLog(tx, userId, dateKey, input.expectedRevision);
  const state = normalizeDatePages(log);
  const remainingIds = orderTodosByPages(state.pages, state.todos)
    .filter(todo => todo.pageId === pageId && !todo.done).map(todo => todo.id);
  if (!remainingIds.length) throw new Error("CONFLICT");
  if (await tx.activeFlow.findUnique({ where: { userId } }) || (await activeTimers(tx, userId)).length) {
    throw new Error("FLOW_BUSY");
  }
  const sessionId = randomUUID();
  await tx.activeFlow.create({ data: {
    userId, sessionId, pageId, dateKey, remainingIds, skippedIds: [], paused: false, version: 1,
  } });
  return { dateKey, sessionId, skippedCount: 0 };
}

/** 동일 계정의 날짜 쓰기와 직렬화한다. 재전송은 저장된 대상 식별자로 최신 상태만 읽어 다음 항목의 중복 완료를 막는다. */
export async function execute(
  db: PrismaClient, owner: ThoughtOwner, action: "startFlow" | "controlFlow" | "stopTodoFocus",
  raw: unknown, timezone: string,
) {
  const { userId } = owner;
  const parsed = (action === "startFlow" ? start : action === "controlFlow" ? control : stop).safeParse(raw);
  if (!parsed.success) throw new Error("INVALID_EXECUTION");
  const input = parsed.data;
  const requestId = digest([userId, input.requestId]);
  const fingerprint = digest([action, input]);
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(async tx => {
        await assertAuthenticatedWrite(tx, owner);
        let receipt = await tx.executionRequest.findUnique({ where: { id: requestId } });
        if (receipt && (receipt.userId !== userId || receipt.fingerprint !== fingerprint)) throw new Error("CONFLICT");
        let refresh = false;
        if (!receipt) {
          let result;
          if ("pageId" in input) {
            result = await startFlow(tx, userId, input);
          } else if ("action" in input) {
            const flow = await tx.activeFlow.findUnique({ where: { userId } });
            if (!flow || flow.sessionId !== input.sessionId) throw new Error("CONFLICT");
            result = await transition(tx, flow, input, timezone);
            refresh = input.action === "COMPLETE";
          } else {
            result = await stopFocus(tx, userId, input);
            refresh = true;
          }
          receipt = await tx.executionRequest.create({ data: { id: requestId, userId, fingerprint, ...result } });
        }
        const dailyLog = await readLog(tx, userId, receipt.dateKey);
        const current = receipt.sessionId && await tx.activeFlow.findUnique({ where: { userId } });
        const flow = current && current.sessionId === receipt.sessionId ? flowView(current, dailyLog) : null;
        if (action === "startFlow" && !flow) throw new Error("CONFLICT");
        return { flow, dailyLog, skippedCount: receipt.skippedCount, refresh };
      });
    } catch (error) {
      if (!isDailyLogConflict(error) && (error as { code?: string })?.code !== "P2002") throw error;
      if (attempt >= 3) throw new Error("CONFLICT");
      // 먼저 처리 중인 요청이 완료 기록을 커밋할 수 있도록 트랜잭션 밖에서 10·20·40ms 대기한다.
      await delay(10 * 2 ** attempt);
    }
  }
}
