import { useSyncExternalStore } from "react";
import { useAuthStore } from "../../stores/useAuthStore";
import { readThoughtSession } from "../thinking-space/thoughtDraft";

const change = "daylo:insights-changed";
const key = (scope: string) => "daylo-insights:" + scope;
function current() {
  const session = readThoughtSession();
  try { return session ? localStorage.getItem(key(session.scope)) : null; }
  catch { return null; }
}
function subscribe(refresh: () => void) {
  const unsubscribe = useAuthStore.subscribe(refresh);
  window.addEventListener(change, refresh);
  window.addEventListener("storage", refresh);
  return () => {
    unsubscribe();
    window.removeEventListener(change, refresh);
    window.removeEventListener("storage", refresh);
  };
}

/** 과거의 생각 추천 동의를 확대 해석하지 않고 기기와 계정별로 별도 동의를 받는다. */
export function setInsights(enabled: boolean) {
  const session = readThoughtSession();
  if (!session) return false;
  try {
    if (enabled) localStorage.setItem(key(session.scope), "on-" + Date.now());
    else localStorage.removeItem(key(session.scope));
    window.dispatchEvent(new Event(change));
    return true;
  } catch { return false; }
}

export function useInsightsConsent() {
  const value = useSyncExternalStore(subscribe, current, () => null);
  return value?.startsWith("on-") ? value : null;
}
