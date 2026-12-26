import { randomUUID } from "node:crypto";
import { orderTodosByPages, type DailyPageRecord } from "../daily-log/daily-log.pages.js";
import type { TodoItemRecord } from "../daily-log/daily-log.repository.js";
import type { ExtractedThoughtItem } from "./thought-extraction.js";

export type ThoughtTarget = { targetDateKey: string; targetPageId: string | null; mode: "current" | "new" };
export type ThoughtResultRef = {
  title: string;
  start: number;
  end: number;
  dateKey: string;
  pageId: string | null;
  todoId: string | null;
  status: "created" | "duplicate" | "undone";
  createdPage: boolean;
  initialScheduledStartAt: string | null;
  commitRevision?: number;
};

const normalizedTitle = (title: string) => title.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
const scheduleKey = (date: Date | null | undefined) => date?.toISOString() ?? null;

/** 최신 날짜 데이터에서 중복을 판정하고 실제 생성 목표 페이지를 결정한다. */
export function planThoughtDate(
  state: { pages: DailyPageRecord[]; todos: TodoItemRecord[] }, items: ExtractedThoughtItem[],
  target: ThoughtTarget, dateKey: string, now: Date,
) {
  const pages = state.pages.map(page => ({ ...page }));
  const todos = state.todos.map(todo => ({ ...todo }));
  const results: ThoughtResultRef[] = [];
  const isTargetDate = dateKey === target.targetDateKey;
  let targetPage: DailyPageRecord | undefined;
  if (target.mode === "current" && isTargetDate && target.targetPageId) {
    targetPage = pages.find(page => page.id === target.targetPageId);
    if (!targetPage) throw new Error("THOUGHT_TARGET_CHANGED");
  } else if (target.mode === "current") {
    targetPage = isTargetDate ? pages[0] : pages.find(page => todos.some(todo => todo.pageId === page.id && !todo.done));
  }
  let createdPage = false;
  for (const item of items) {
    const base = { title: item.title, start: item.start, end: item.end, dateKey, initialScheduledStartAt: scheduleKey(item.scheduledStartAt) };
    const duplicate = todos.some(todo => !todo.done && normalizedTitle(todo.content) === normalizedTitle(item.title) && scheduleKey(todo.scheduledStartAt) === base.initialScheduledStartAt);
    if (duplicate) {
      results.push({ ...base, pageId: null, todoId: null, status: "duplicate", createdPage: false });
      continue;
    }
    if (!targetPage) {
      targetPage = { id: randomUUID(), order: (pages.at(-1)?.order ?? -1) + 1, createdAt: now };
      pages.push(targetPage);
      createdPage = true;
    }
    const todoId = randomUUID();
    todos.push({
      id: todoId, pageId: targetPage.id, taskId: null, titleSnapshot: null,
      suggestBreakdown: item.suggestBreakdown ?? false,
      content: item.title, done: false, order: todos.reduce((max, todo) => Math.max(max, todo.order), -1) + 1, createdAt: now,
      startedAt: null, pausedAt: null, completedAt: null, scheduledStartAt: item.scheduledStartAt,
      targetFocusMinutes: null, muteReminderDateKey: null, deviationSeconds: 0, resumeCount: 0, actualFocusSeconds: null,
    });
    results.push({ ...base, pageId: targetPage.id, todoId, status: "created", createdPage });
  }
  return { pages, todos: orderTodosByPages(pages, todos), results, changed: results.some(item => item.status === "created") };
}

/** 하위 체크를 적용했거나 이미 편집·완료·집중 시작된 할 일을 취소로 조용히 삭제하지 않는다. */
export function isUndoableTodo(todo: TodoItemRecord, ref: ThoughtResultRef) {
  return !todo.resumeNote && !todo.subtasks?.length && todo.content === ref.title && todo.pageId === ref.pageId && !todo.done &&
    !todo.startedAt && !todo.pausedAt && !todo.completedAt && !todo.actualFocusSeconds &&
    !todo.targetFocusMinutes && !todo.muteReminderDateKey && !todo.resumeCount && !todo.deviationSeconds &&
    scheduleKey(todo.scheduledStartAt) === ref.initialScheduledStartAt;
}
