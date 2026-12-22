import { getApiSessionScope } from "../../api/graphqlEndpoint";
import { captureAuthSession, isCurrentAuthSession } from "../../api/authSession";
import { useAuthStore } from "../../stores/useAuthStore";
import { formatDateKey } from "../../utils/holidays";
import type { ThoughtMode, ThoughtChoice } from "../../api/thoughtApi";

export type ThoughtDraft = {
  sourceText: string;
  clientRecordId: string;
  recordId: string | null;
  historyConsent?: string;
  choices?: (ThoughtChoice | null | "task")[];
  recordedDateKey: string;
  timezone: string;
  targetDateKey: string;
  targetPageId: string | null;
  mode: ThoughtMode | null;
};

const STORAGE_PREFIX = "daylo-thought-draft:";
const volatileDrafts = new Map<string, ThoughtDraft>();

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

export function thoughtDraftKey(scope: string) {
  return keyPrefix(scope) + "active";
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
    const raw = window.localStorage.getItem(key);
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

/** 원문·요청 ID를 함께 보존해 전송 결과가 유실되어도 동일 요청으로 안전하게 재시도한다. */
export function persistThoughtDraft(key: string, draft: ThoughtDraft) {
  volatileDrafts.set(key, draft);
  try { window.localStorage.setItem(key, JSON.stringify(draft)); } catch { /* 메모리 초안은 계속 사용 */ }
}

export function removeThoughtDraft(key: string) {
  volatileDrafts.delete(key);
  try { window.localStorage.removeItem(key); } catch { /* 스토리지 미지원 */ }
}

function purgeThoughtScope(scope: string) {
  const prefix = keyPrefix(scope);
  for (const key of volatileDrafts.keys()) if (key.startsWith(prefix)) volatileDrafts.delete(key);
  try {
    const keys = Array.from({ length: window.localStorage.length }, (_, index) => window.localStorage.key(index));
    for (const key of keys) if (key?.startsWith(prefix)) window.localStorage.removeItem(key);
  } catch { /* 스토리지 미지원 */ }
}

// 실제 로그인 세션의 종료/교체 시 해당 계정의 민감한 로컬 초안을 남겨 두지 않는다.
useAuthStore.subscribe((next, previous) => {
  if (!previous.user?.id || !previous.token) return;
  if (next.token !== previous.token || next.user?.id !== previous.user.id || next.apiOrigin !== previous.apiOrigin) {
    purgeThoughtScope(JSON.stringify([previous.apiOrigin || getApiSessionScope(), previous.user.id]));
  }
});
