import type { TaskItem } from "../../types";

/** 날짜가 바뀌어도 진행 중인 집중은 원래 날짜에서 종료할 수 있도록 기한 경과보다 우선한다. */
export function resolveDateTaskStatus(
  todo: { done: boolean; pausedAt: string | null }, startedAt: number | null, isPastDate: boolean,
): TaskItem["status"] {
  if (todo.done) return "done";
  if (todo.pausedAt) return "paused";
  if (startedAt !== null) return "in_progress";
  return isPastDate ? "overdue" : "todo";
}
