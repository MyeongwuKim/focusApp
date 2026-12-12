import { useSyncExternalStore } from "react";
import { getApiSessionScope } from "../../api/graphqlEndpoint";
import { useAuthStore } from "../../stores/useAuthStore";

export type TimerDefaults = { focus: number | null; rest: number | null };
export const MAX_MINUTES = 180;
const changed = "daylo:timer-defaults";

function storageKey() {
  const { token, user } = useAuthStore.getState();
  return token && user?.id ? "daylo-timers:" + JSON.stringify([getApiSessionScope(), user.id]) : null;
}

/** 서버의 계정 삭제가 확정된 뒤, 인증 상태를 비우기 전에 해당 계정만 정리한다. */
export function clearDeletedAccountTimers() {
  try {
    const key = storageKey();
    if (key) localStorage.removeItem(key);
  } catch {
    // 저장소가 차단돼도 삭제된 세션의 로그아웃을 계속한다.
  }
}

function snapshot() {
  const key = storageKey();
  try {
    return key ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function validMinutes(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= MAX_MINUTES ? value : null;
}

/** 계정별 제안 시간만 읽고 기존 설정이 없거나 깨진 경우 제안을 생략한다. */
export function readTimerDefaults(raw = snapshot()): TimerDefaults {
  try {
    const data = raw && JSON.parse(raw);
    return { focus: validMinutes(data?.focus), rest: validMinutes(data?.rest) };
  } catch {
    return { focus: null, rest: null };
  }
}

/** 사용자가 바꾼 항목만 이 기기에 저장하며 실행 중인 타이머에는 적용하지 않는다. */
export function setTimerDefault(kind: keyof TimerDefaults, value: number | null) {
  const key = storageKey();
  if (!key) return false;
  try {
    const next = { ...readTimerDefaults(localStorage.getItem(key)), [kind]: value };
    if (next.focus === null && next.rest === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(next));
    window.dispatchEvent(new Event(changed));
    return true;
  } catch {
    return false;
  }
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

/** 메뉴와 상세 화면에 같은 계정의 최신 제안 시간을 표시한다. */
export function useTimerPreferences() {
  return readTimerDefaults(useSyncExternalStore(subscribe, snapshot, () => null));
}
