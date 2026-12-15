import { useLayoutEffect, type RefObject } from "react";

/** 홈 높이는 유지하고 WebView·브라우저가 보고한 키보드 영역을 제외한 시트 위치와 높이만 갱신한다. */
export function useSheetViewport(panel: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const sheet = panel.current!;
    const viewport = window.visualViewport;
    let nativeInset = 0;
    let fallback = false;
    let timer: number | undefined;
    const initialHeight = innerHeight;
    const update = () => {
      const bounds = sheet.parentElement!.getBoundingClientRect();
      const top = viewport?.offsetTop ?? 0;
      // iOS에서 두 경로로 같은 키보드가 감지돼도 가시 영역을 한 번만 줄인다.
      const visibleHeight = Math.min(viewport?.height ?? innerHeight, innerHeight - nativeInset);
      // 일부 휴대폰 WebView는 한글 키보드가 떠도 높이가 그대로거나 일부만 줄어든다.
      // 입력 전 높이 기준으로 가시 영역에 상한을 두고, 실제로 더 줄어든 영역은 그대로 사용한다.
      const reserve = fallback && innerWidth <= 560 && innerWidth < initialHeight
        ? Math.min(420, Math.max(320, initialHeight * 0.45)) : 0;
      const bottom = top + (reserve ? Math.min(visibleHeight, Math.max(240, initialHeight - reserve)) : visibleHeight);
      const inset = Math.max(0, bounds.bottom - bottom);
      const available = bounds.height - inset - Math.max(0, top - bounds.top);
      sheet.style.setProperty("--keyboard-inset", inset + "px");
      sheet.style.setProperty("--sheet-limit", Math.max(0, available - (available > 320 ? 48 : 12)) + "px");
      sheet.toggleAttribute("data-keyboard", inset > 80);
      sheet.toggleAttribute("data-compact-input", available <= 320);
    };
    const onKeyboardInset = (event: Event) => {
      const inset = (event as CustomEvent<unknown>).detail;
      if (typeof inset !== "number" || !Number.isFinite(inset) || inset < 0 || inset >= innerHeight) return;
      nativeInset = inset;
      update();
    };
    const onFocus = (event: FocusEvent) => {
      if (!(event.target instanceof HTMLTextAreaElement) ||
          !event.target.hasAttribute("data-daylo-thought-input") || !navigator.maxTouchPoints) return;
      window.clearTimeout(timer);
      const entering = event.type === "focusin";
      // 키보드 애니메이션과 버튼 탭이 끝나기 전에 시트를 다시 옮기지 않는다.
      timer = window.setTimeout(() => {
        fallback = entering;
        update();
      }, entering ? 350 : 150);
    };
    sheet.addEventListener("focusin", onFocus);
    sheet.addEventListener("focusout", onFocus);
    window.addEventListener("daylo:keyboard-inset", onKeyboardInset);
    update();
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      window.clearTimeout(timer);
      sheet.removeEventListener("focusin", onFocus);
      sheet.removeEventListener("focusout", onFocus);
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("daylo:keyboard-inset", onKeyboardInset);
    };
  }, [panel]);
}
