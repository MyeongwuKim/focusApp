import type { QueryClient } from "@tanstack/react-query";
import { isBackendAvailabilityError, subscribeBackendConnectivity } from "../../api/backendConnectivity";
import { createThought, type CreateThoughtInput } from "../../api/thoughtApi";
import { toast } from "../../stores/useToastStore";
import { isThoughtSessionCurrent, thoughtDraftKey, type ThoughtSession } from "./thoughtDraft";
import { isPlanDate } from "./thoughtPlanning";

const changed = "daylo:offline-thoughts";
const sync = "daylo:sync-thoughts";

// 기존 초안과 같은 접두사를 사용해 로그아웃·계정 교체 시 대기열도 함께 지운다.
function key(scope: string) {
  return thoughtDraftKey(scope) + ":outbox";
}

function queue(scope: string): CreateThoughtInput[] {
  const items = JSON.parse(sessionStorage.getItem(key(scope)) ?? "[]");
  if (!Array.isArray(items) || !items.every(item =>
    item?.mode === "current" && typeof item.clientRecordId === "string" && item.clientRecordId &&
    typeof item.sourceText === "string" && item.sourceText.trim() && item.sourceText.length <= 8000 &&
    typeof item.timezone === "string" && isPlanDate(item.recordedDateKey) && isPlanDate(item.targetDateKey) &&
    (item.targetPageId === null || typeof item.targetPageId === "string"))) {
    // 손상된 대기열은 빈 배열로 덮어쓰거나 서버에 보내지 않는다.
    throw new Error("INVALID_THOUGHT_QUEUE");
  }
  return items;
}

function write(scope: string, items: CreateThoughtInput[]) {
  if (items.length) sessionStorage.setItem(key(scope), JSON.stringify(items));
  else sessionStorage.removeItem(key(scope));
  window.dispatchEvent(new Event(changed));
}

/** 서버 저장 요청의 원본을 탭에 보존한 후에만 입력창에서 새 글을 시작한다. */
export function queueThought(session: ThoughtSession, input: CreateThoughtInput) {
  if (!isThoughtSessionCurrent(session)) return false;
  try {
    const items = queue(session.scope);
    const previous = items.find(item => item.clientRecordId === input.clientRecordId);
    if (previous) return JSON.stringify(previous) === JSON.stringify(input);
    write(session.scope, [...items, input]);
    return true;
  } catch {
    return false;
  }
}

export function pendingThoughtCount(scope: string) {
  try { return queue(scope).length; } catch { return 0; }
}

export function subscribePendingThoughts(update: () => void) {
  window.addEventListener(changed, update);
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  return () => {
    window.removeEventListener(changed, update);
    window.removeEventListener("online", update);
    window.removeEventListener("offline", update);
  };
}

export function retryPendingThoughts() {
  window.dispatchEvent(new Event(sync));
}

/** 원문만 저장한다. 연결 복귀 이벤트가 겹쳐도 세션당 한 요청씩 같은 ID로 재시도한다. */
export function startThoughtSync(session: ThoughtSession, client: QueryClient) {
  const { scope } = session;
  let closed = false;
  let sending = false;
  let request: AbortController | null = null;
  let retry: number | undefined;
  const current = () => !closed && isThoughtSessionCurrent(session);

  async function flush() {
    if (sending || !current() || !pendingThoughtCount(scope)) return;
    clearTimeout(retry);
    sending = true;
    let stored = 0;
    try {
      while (current() && navigator.onLine !== false) {
        const [item] = queue(scope);
        if (!item) break;
        request = new AbortController();
        const timeout = window.setTimeout(() => request?.abort(), 20000);
        try {
          const receipt = await createThought(item, request.signal);
          if (!current()) return;
          if (!receipt.id || receipt.clientRecordId !== item.clientRecordId) throw new Error("INVALID_THOUGHT_RECEIPT");
          // 전송 중 추가된 메모를 보존하고 서버가 확인한 요청만 비운다.
          write(scope, queue(scope).filter(entry => entry.clientRecordId !== item.clientRecordId));
          stored++;
        } finally {
          clearTimeout(timeout);
          request = null;
        }
      }
    } catch (error) {
      if (!current()) return;
      if (isBackendAvailabilityError(error)) retry = window.setTimeout(flush, 30000);
      else if (error instanceof Error && "graphQLCode" in error && error.graphQLCode === "THOUGHT_RECORD_LIMIT") {
        retry = window.setTimeout(flush, 61000);
      }
      toast.error("생각 입력창에서 다시 시도할 수 있어요.", "원문 저장 대기 중");
    } finally {
      sending = false;
      if (current() && stored) {
        void client.invalidateQueries({ queryKey: ["daylo-thought", scope] });
        void client.invalidateQueries({ queryKey: ["daylo-activity", scope] });
        if (!pendingThoughtCount(scope)) toast.positive("미정리 생각에 원문을 저장했어요.", "동기화 완료");
      }
    }
  }

  function resume() {
    if (!document.hidden) void flush();
  }
  const unsubscribe = subscribeBackendConnectivity(next => { if (next === "online") void flush(); });
  window.addEventListener("online", flush);
  window.addEventListener(sync, flush);
  document.addEventListener("visibilitychange", resume);
  void flush();
  return () => {
    closed = true;
    request?.abort();
    clearTimeout(retry);
    unsubscribe();
    window.removeEventListener("online", flush);
    window.removeEventListener(sync, flush);
    document.removeEventListener("visibilitychange", resume);
  };
}
