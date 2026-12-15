import { create } from "zustand";
import type { DailyLogPayload } from "../../api/dailyLogApi";
import { useAuthStore } from "../../stores/useAuthStore";

type Preview = {
  operationId: string;
  receivedAtMs: number;
  dateKey: string;
  todoId: string;
  revision: number;
  startedAtMs: number;
  timerStartedAtMs: number;
  pausedElapsedSeconds: number;
  isPaused: boolean;
};

// 네이티브 요청 중에만 표시할 타이머다. 일지·실행 캐시와 알림의 원본은 바꾸지 않는다.
const usePreview = create<Preview | null>(() => null);
let latestAction = 0;
let expiry: number | undefined;

/** 이전 요청의 실패·ACK가 나중에 시작한 요청을 취소하지 않도록 ID를 대조한다. */
export function clearFocusPreview(operationId: string) {
  if (usePreview.getState()?.operationId !== operationId) return;
  window.clearTimeout(expiry);
  usePreview.setState(null, true);
}

useAuthStore.subscribe((next, previous) => {
  if (next.token === previous.token && next.apiOrigin === previous.apiOrigin && next.user?.id === previous.user?.id) return;
  window.clearTimeout(expiry);
  latestAction = 0;
  usePreview.setState(null, true);
});

/** 임시 스냅샷은 다시 조회하거나 ACK하지 않는다. 확정·실패와 기존 스냅샷만 서버 대조를 계속한다. */
export function shouldReconcileFocusSnapshot(payload: Record<string, unknown>, onUncertain: (operationId: string) => void) {
  const { token, user } = useAuthStore.getState();
  const { ownerId, phase, operationId, occurredAtMs, dateKey, todoId, revision,
    startedAtMs, timerStartedAtMs, pausedElapsedSeconds, isPaused } = payload;
  if (!token || (ownerId !== undefined && ownerId !== user?.id)) return false;
  if (phase === undefined) return true;
  if (!ownerId || typeof operationId !== "string" || !operationId.trim() ||
      typeof occurredAtMs !== "number" || !Number.isFinite(occurredAtMs)) return false;
  if (phase === "failed" || phase === "confirmed") {
    // 서버 응답 뒤 늦게 도착한 같은 요청의 pending을 무시한다.
    if (occurredAtMs <= Date.now()) latestAction = Math.max(latestAction, occurredAtMs);
    if (phase === "failed") {
      clearFocusPreview(operationId);
      // 응답만 유실됐을 수 있다. 앱 재시작 후 pending을 못 본 경우에도 원본을 확인한다.
      onUncertain(operationId);
      return false;
    }
    return true;
  }
  const receivedAtMs = Date.now();
  const remaining = occurredAtMs + 16_000 - receivedAtMs;
  if (phase !== "pending" || remaining <= 0 || remaining > 16_000 || occurredAtMs <= latestAction ||
      typeof dateKey !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || typeof todoId !== "string" || !todoId ||
      typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0 || typeof isPaused !== "boolean" ||
      typeof startedAtMs !== "number" || !Number.isFinite(startedAtMs) ||
      typeof timerStartedAtMs !== "number" || !Number.isFinite(timerStartedAtMs) ||
      typeof pausedElapsedSeconds !== "number" || !Number.isSafeInteger(pausedElapsedSeconds) || pausedElapsedSeconds < 0) return false;
  latestAction = occurredAtMs;
  usePreview.setState({ operationId, receivedAtMs, dateKey, todoId, revision,
    startedAtMs, timerStartedAtMs, pausedElapsedSeconds, isPaused }, true);
  window.clearTimeout(expiry);
  expiry = window.setTimeout(() => {
    if (usePreview.getState()?.operationId !== operationId) return;
    clearFocusPreview(operationId);
    onUncertain(operationId);
  }, remaining);
  return false;
}

/** 같은 날짜·할 일·집중 시작 시각에서만 적용한다. 일지가 갱신되거나 휴식이 시작되면 서버 표시를 따른다. */
export function useNativeFocusPreview(log: DailyLogPayload | null | undefined) {
  const preview = usePreview();
  if (!preview || !log || log.dateKey !== preview.dateKey || log.revision !== preview.revision || log.restStartedAt) return null;
  const todo = log.todos.find(item => item.id === preview.todoId);
  if (!todo?.startedAt || todo.done || !Number.isFinite(Date.parse(todo.startedAt)) ||
      Math.abs(Date.parse(todo.startedAt) - preview.startedAtMs) > 1) return null;
  return preview;
}
