import { expect, it, vi } from "vitest";
import { readStyle, setDayloStyle, startDayloStyle } from "./styleStore";

it("손상된 선택은 기본값으로, 웹 선택이 없으면 네이티브 미러로 복원한다", () => {
  expect(readStyle("broken")).toEqual({ preset: "original", mode: "light" });
  expect(readStyle(null, {preset:"folio", mode:"dark"})).toEqual({preset:"folio",mode:"dark"});
  expect(readStyle('{"preset":"soft","mode":"invalid"}')).toEqual({preset:"soft",mode:"light"});
});

it("프리셋과 모드는 따로 저장하고 시스템 변경은 시스템 모드에서만 동기화한다", () => {
  const media = Object.assign(new EventTarget(), { matches: true });
  const postMessage = vi.fn();
  vi.stubGlobal("matchMedia", () => media);
  vi.stubGlobal("ReactNativeWebView", {postMessage});
  const stop = startDayloStyle();
  try {
    setDayloStyle({preset:"studio"});
    setDayloStyle({mode:"system"});
    const html = document.documentElement;
    expect(html.dataset.scheme).toBe("dark");
    media.matches = false;
    media.dispatchEvent(new Event("change"));
    expect(html.dataset.scheme).toBe("light");
    expect(JSON.parse(postMessage.mock.lastCall![0]).payload).toEqual({preset:"studio",mode:"system",resolved:"light"});
    expect(readStyle(localStorage.getItem("daylo.style.v1"))).toEqual({preset:"studio",mode:"system"});
    setDayloStyle({mode:"dark"});
    media.dispatchEvent(new Event("change"));
    expect(html.dataset.scheme).toBe("dark");
  } finally {
    stop();
    localStorage.clear();
    vi.unstubAllGlobals();
  }
});
