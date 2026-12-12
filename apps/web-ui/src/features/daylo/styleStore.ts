import { useSyncExternalStore } from "react";
import { postNativeBridgeMessage } from "../../utils/nativeBridge";

type Style = {
  preset: "original" | "studio" | "soft" | "folio";
  mode: "light" | "dark" | "system";
};
const key = "daylo.style.v1";
const subscribers = new Set<() => void>();
let media: MediaQueryList | undefined;
let current: Style & { resolved: "light" | "dark" } = { preset:"original", mode:"light", resolved:"light" };

/** 설치된 웹 번들의 저장소가 바뀌면 네이티브가 보관한 열거값만 복원한다. */
export function readStyle(raw: string | null, mirror?: unknown): Style {
  let value = mirror;
  if (raw) {
    try { value = JSON.parse(raw); } catch { value = mirror; }
  }
  const { preset, mode } = (value ?? {}) as Partial<Style>;
  return {
    preset: preset === "studio" || preset === "soft" || preset === "folio" ? preset : "original",
    mode: mode === "dark" || mode === "system" ? mode : "light",
  };
}

function apply({preset, mode}: Style) {
  const resolved = mode === "system" ? (media?.matches ? "dark" : "light") : mode;
  current = {preset, mode, resolved};
  const html = document.documentElement;
  html.dataset.preset = preset;
  html.dataset.scheme = resolved;
  html.style.colorScheme = resolved;
  subscribers.forEach(notify => notify());
  try { postNativeBridgeMessage("REST_STYLE_SYNC", {payload: current}); }
  catch { /* 브리지가 준비되지 않아도 웹 스타일은 유지한다. */ }
}

/** 첫 렌더 전에 포털을 포함한 문서 전체에 적용하고 OS 변경을 구독한다. */
export function startDayloStyle() {
  media = window.matchMedia?.("(prefers-color-scheme: dark)");
  let raw = null;
  try { raw = localStorage.getItem(key); } catch { /* 저장소 차단 시 미러 사용 */ }
  apply(readStyle(raw, (window as Window & {__DAYLO_STYLE__?: unknown}).__DAYLO_STYLE__));
  const refresh = () => { if (current.mode === "system") apply(current); };
  media?.addEventListener("change", refresh);
  return () => media?.removeEventListener("change", refresh);
}

export function setDayloStyle(patch: Partial<Style>) {
  const { preset, mode } = {...current, ...patch};
  apply({preset, mode});
  try {
    localStorage.setItem(key, JSON.stringify({preset, mode}));
    return true;
  } catch { return false; }
}

function subscribe(notify: () => void) {
  subscribers.add(notify);
  return () => { subscribers.delete(notify); };
}
export function useDayloStyle() {
  return useSyncExternalStore(subscribe, () => current);
}
