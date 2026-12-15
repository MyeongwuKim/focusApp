import { useSyncExternalStore } from "react";
import { captureAuthSession, isCurrentAuthSession } from "../../api/authSession";
import { getApiSessionScope } from "../../api/graphqlEndpoint";
import { actionSheet } from "../../stores/useActionSheetStore";
import { useAuthStore } from "../../stores/useAuthStore";
import { toast } from "../../stores/useToastStore";
import { supportsFlowLiveActivity, supportsHomeWidget } from "../../utils/nativeBridge";

// 저장 실패 시 이전 공개 값이 다시 적용되지 않도록 이 문서에서는 숨김을 우선한다.
const forceHidden = new Set<string>();
type Surface = "live" | "widget";
const changed = "daylo:activity-preference";

/** 이 기기의 API 환경과 로그인 계정별로 공개 여부만 저장한다. */
function storageKey(surface: Surface = "live") {
  const { token, user } = useAuthStore.getState();
  return token && user?.id ? `daylo-${surface}-titles:` + JSON.stringify([getApiSessionScope(), user.id]) : null;
}

/** 명시적인 공개 선택만 허용한다. 미선택과 읽기 실패는 모두 숨김으로 표시한다. */
function snapshot(surface: Surface = "live") {
  const key = storageKey(surface);
  try {
    if (key && forceHidden.has(key)) return "hide";
    const value = key && localStorage.getItem(key);
    return value === "show" || value === "hide" ? value : null;
  } catch {
    return null;
  }
}

/** 계정 삭제가 서버에서 확정됐을 때 해당 계정의 공개 설정만 제거한다. */
export function clearDeletedActivityPreference() {
  for (const surface of ["live", "widget"] as const) {
    const key = storageKey(surface);
    if (!key) continue;
    try {
      localStorage.removeItem(key);
      forceHidden.delete(key);
    } catch {
      forceHidden.add(key);
    }
  }
}

/** 기기별 선택을 저장하고 해당 화면에 변경을 알린다. */
export function setActivityTitles(visible: boolean, surface: Surface = "live") {
  const key = storageKey(surface);
  if (!key) return;
  try {
    localStorage.setItem(key, visible ? "show" : "hide");
    forceHidden.delete(key);
  } catch {
    forceHidden.add(key);
    try { localStorage.removeItem(key); } catch { /* 현재 화면의 숨김은 유지한다. */ }
    toast.error(surface === "widget" ? "위젯 설정을 저장하지 못했어요." : "잠금화면 설정을 저장하지 못했어요.");
  }
  window.dispatchEvent(new Event(changed));
}

function subscribe(refresh: () => void) {
  const unsubscribe = useAuthStore.subscribe(refresh);
  window.addEventListener(changed, refresh);
  window.addEventListener("storage", refresh);
  window.addEventListener("daylo-live-activity-ready", refresh);
  return () => {
    unsubscribe();
    window.removeEventListener(changed, refresh);
    window.removeEventListener("storage", refresh);
    window.removeEventListener("daylo-live-activity-ready", refresh);
  };
}

/** 미지원 기기의 설정은 숨기고, 로그인 전환·Native 준비·다른 화면에서의 저장을 반영한다. */
export function useActivityPreference() {
  const available = useSyncExternalStore(subscribe, supportsFlowLiveActivity, () => false);
  const showTitles = useSyncExternalStore(subscribe, snapshot, () => null) === "show";
  return { available, showTitles };
}

/** 홈 화면은 잠금화면 공개 동의와 별개로 사용자가 직접 켰을 때만 제목을 허용한다. */
export function useHomeWidgetPreference() {
  const available = useSyncExternalStore(subscribe, supportsHomeWidget, () => false);
  const showTitles = useSyncExternalStore(subscribe, () => snapshot("widget"), () => null) === "show";
  return { available, showTitles };
}

/** 첫 페이지 실행 전에만 물어본다. 취소하거나 로그인 계정이 바뀌면 실행도 중단한다. */
export async function requestActivityPreference() {
  if (!supportsFlowLiveActivity() || snapshot() !== null) return true;
  const session = captureAuthSession();
  const key = storageKey();
  if (!key) return false;
  const choice = await actionSheet({
    title: "잠금화면에 할 일 제목을 표시할까요?",
    message: "페이지 실행과 집중에 적용돼요. 설정에서 바꿀 수 있어요.",
    items: [
      { label: "숨기기", value: "hide", tone: "primary" },
      { label: "표시하기", value: "show" },
      { label: "취소", value: "cancel", tone: "muted" },
    ],
  });
  if (!isCurrentAuthSession(session) || storageKey() !== key || (choice !== "show" && choice !== "hide")) return false;
  setActivityTitles(choice === "show");
  return true;
}
