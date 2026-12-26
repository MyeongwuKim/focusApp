import { getApiSessionScope } from "../../api/graphqlEndpoint";
import { captureAuthSession, isCurrentAuthSession } from "../../api/authSession";
import { useAuthStore } from "../../stores/useAuthStore";
import { formatDateKey } from "../../utils/holidays";
import type { ThoughtMode, ThoughtChoice } from "../../api/thoughtApi";

export type ThoughtDraft = {
  sourceText: string;
  clientRecordId: string;
  recordId: string | null;
  /** 원문만 저장하다가 응답을 잃은 경우, 동일한 대상과 요청 ID로 재시도한다. */
  saveOnly?: boolean;
  historyConsent?: string;
  choices?: (ThoughtChoice | null | "task")[];
  /** 같은 검토를 다시 열어도 직접 고쳐 쓴 항목은 일괄 선택 취소에서 제외한다. */
  bulk?: { choice: ThoughtChoice; indices: number[] };
  recordedDateKey: string;
  timezone: string;
  targetDateKey: string;
  targetPageId: string | null;
  mode: ThoughtMode | null;
};

const STORAGE_PREFIX = "daylo-thought-draft:";
const volatileDrafts = new Map<string, ThoughtDraft>();

// 이전 버전에서 작성 중이던 초안도 현재 탭으로 옮겨 영구 보관을 끝낸다.
try {
  for (let index = localStorage.length - 1; index >= 0; index--) {
    const key = localStorage.key(index);
    if (!key?.startsWith(STORAGE_PREFIX)) continue;
    const raw = localStorage.getItem(key);
    if (raw && !sessionStorage.getItem(key)) sessionStorage.setItem(key, raw);
    localStorage.removeItem(key);
  }
} catch { /* 저장소 접근이 차단된 기기는 메모리 초안만 사용 */ }

/** 사용자와 API 환경이 모두 같을 때만 원문 초안을 복구한다. */
export function readThoughtSession() {
  const state = useAuthStore.getState();
  return state.token && state.user?.id ? {
    auth: captureAuthSession(),
    scope: JSON.stringify([getApiSessionScope(), state.user.id]),
  } : null;
}
export type ThoughtSession = NonNullable<ReturnType<typeof readThoughtSession>>;

export function isThoughtSessionCurrent(session: ThoughtSession) {
  const current = readThoughtSession();
  return !!current && current.scope === session.scope && isCurrentAuthSession(session.auth);
}

function keyPrefix(scope: string) {
  return STORAGE_PREFIX + encodeURIComponent(scope) + ":";
}

export function thoughtDraftKey(scope: string, archiveId?: string | null) {
  return keyPrefix(scope) + (archiveId ? "archive:" + archiveId : "active");
}

export function newThoughtDraft(targetDateKey: string, targetPageId: string | null): ThoughtDraft {
  const clientRecordId = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
      const r = Math.floor(Math.random() * 16);
      return (c === "x" ? r : (r & 3) | 8).toString(16);
    });
  let timezone = "UTC";
  try { timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { /* 기존 브라우저 */ }
  return { sourceText: "", clientRecordId, recordId: null, recordedDateKey: formatDateKey(new Date()), timezone, targetDateKey, targetPageId, mode: null };
}

export function restoreThoughtDraft(key: string, initial: ThoughtDraft) {
  const cached = volatileDrafts.get(key);
  if (cached?.sourceText) return cached;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return initial;
    const draft = JSON.parse(raw) as ThoughtDraft;
    if (typeof draft.sourceText !== "string" || !draft.sourceText || typeof draft.clientRecordId !== "string" ||
        typeof draft.targetDateKey !== "string" ||
        (draft.targetPageId !== null && typeof draft.targetPageId !== "string") ||
        typeof draft.recordedDateKey !== "string" || typeof draft.timezone !== "string" ||
        ![null, "current", "new"].includes(draft.mode) ||
        (draft.recordId !== null && typeof draft.recordId !== "string")) return initial;
    return draft;
  } catch {
    return initial;
  }
}

/** 현재 탭에서만 원문·요청 ID를 함께 보존해 전송 결과가 유실되어도 동일 요청으로 안전하게 재시도한다. */
export function persistThoughtDraft(key: string, draft: ThoughtDraft) {
  volatileDrafts.set(key, draft);
  try { window.sessionStorage.setItem(key, JSON.stringify(draft)); } catch { /* 메모리 초안은 계속 사용 */ }
}

export function removeThoughtDraft(key: string) {
  volatileDrafts.delete(key);
  try { window.sessionStorage.removeItem(key); } catch { /* 스토리지 미지원 */ }
}

function purgeThoughtScope(scope: string | null) {
  const prefix = scope ? keyPrefix(scope) : STORAGE_PREFIX;
  for (const key of volatileDrafts.keys()) if (key.startsWith(prefix)) volatileDrafts.delete(key);
  try {
    const keys = Array.from({ length: window.sessionStorage.length }, (_, index) => window.sessionStorage.key(index));
    for (const key of keys) if (key?.startsWith(prefix)) window.sessionStorage.removeItem(key);
  } catch { /* 스토리지 미지원 */ }
}

// 실제 로그인 세션의 종료/교체 시 해당 계정의 민감한 로컬 초안을 남겨 두지 않는다.
useAuthStore.subscribe((next, previous) => {
  if (!previous.token) return;
  const userId = previous.user?.id;
  if (next.token !== previous.token || (userId && next.user?.id !== userId) || next.apiOrigin !== previous.apiOrigin) {
    // Me 검증 전에 세션 만료가 확인되면 이전 사용자 ID가 없으므로 탭의 모든 초안을 정리한다.
    purgeThoughtScope(userId ? JSON.stringify([previous.apiOrigin || getApiSessionScope(), userId]) : null);
  }
});
