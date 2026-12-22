import { useSyncExternalStore } from "react";
import { useAuthStore } from "../../stores/useAuthStore";
import { readThoughtSession } from "./thoughtDraft";

const changed = "daylo:history-preference";
const key = (scope: string) => "daylo-thought-history:" + scope;

/** 설정은 이 기기의 계정·환경별로 분리한다. 재동의해도 이전에 골랐던 추천을 자동 선택하지 않는다. */
export function historyConsent(scope: string) {
  try {
    const value = localStorage.getItem(key(scope));
    return value && /^on-\d+$/.test(value) ? value : null;
  } catch { return null; }
}

function snapshot() {
  const session = readThoughtSession();
  return session ? historyConsent(session.scope) : null;
}

function subscribe(refresh: () => void) {
  const unsubscribe = useAuthStore.subscribe(refresh);
  window.addEventListener(changed, refresh);
  window.addEventListener("storage", refresh);
  return () => {
    unsubscribe();
    window.removeEventListener(changed, refresh);
    window.removeEventListener("storage", refresh);
  };
}

export function setHistoryEnabled(enabled: boolean) {
  const session = readThoughtSession();
  if (!session) return false;
  try {
    if (enabled) localStorage.setItem(key(session.scope), "on-" + Date.now());
    else localStorage.removeItem(key(session.scope));
    window.dispatchEvent(new Event(changed));
    return true;
  } catch { return false; }
}

export function useHistoryPreference() {
  const consent = useSyncExternalStore(subscribe, snapshot, () => null);
  return { enabled: !!consent, consent, setEnabled: setHistoryEnabled };
}
