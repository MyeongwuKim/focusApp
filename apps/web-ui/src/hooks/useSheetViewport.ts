import { useLayoutEffect, type RefObject } from "react";

/** iOS 앱이 WebView를 줄이면 시트는 그 안에 맞춘다. 구 앱과 브라우저에서는 겹친 영역을 직접 제외한다. */
export function useSheetViewport(panel: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const sheet = panel.current!;
    const root = document.documentElement;
    const nativeHost = root.dataset.nativeResizeHost === "ios";
    const viewport = nativeHost ? null : window.visualViewport;
    let fullHeight = sheet.parentElement!.getBoundingClientRect().height + (Number(root.dataset.keyboardResized) || 0);
    let travel = 0;
    let nativeInset = 0;
    let fallback = false;
    let timer: number | undefined;
    const initialHeight = innerHeight;
    const update = () => {
      const resized = root.hasAttribute("data-keyboard-resized");
      // 기존 iOS 호스트가 닫힘 직전의 픽셀 높이를 남겨도 이후 홈은 컨테이너를 따른다.
      if (resized && !nativeHost) root.setAttribute("data-native-resize-host", "");
      const bounds = sheet.parentElement!.getBoundingClientRect();
      // 새 iOS 앱은 첫 프레임부터 WebView 높이를 직접 바꾼다. 열림·닫힘 신호가 먼저 와도
      // 버튼 여백과 시트 크기는 실제로 줄어든 높이에 맞춰 같은 비율로 움직인다.
      if (nativeHost) {
        const target = Number(root.dataset.keyboardResized);
        if (target > 0) {
          fullHeight = Number(root.dataset.keyboardContainerHeight) || fullHeight;
          travel = Math.min(travel || target, target);
        } else if (!travel || bounds.height >= fullHeight - 1) {
          fullHeight = bounds.height;
          travel = 0;
        }
        const progress = travel ? Math.max(0, Math.min(1, (fullHeight - bounds.height) / travel)) : Number(resized);
        sheet.style.setProperty("--keyboard-progress", String(progress));
      }
      const managed = nativeHost || resized;
      const top = managed ? bounds.top : viewport?.offsetTop ?? 0;
      // iOS에서 두 경로로 같은 키보드가 감지돼도 가시 영역을 한 번만 줄인다.
      const visibleHeight = managed ? bounds.height : Math.min(viewport?.height ?? innerHeight, innerHeight - nativeInset);
      // 일부 휴대폰 WebView는 한글 키보드가 떠도 높이가 그대로거나 일부만 줄어든다.
      // 입력 전 높이 기준으로 가시 영역에 상한을 두고, 실제로 더 줄어든 영역은 그대로 사용한다.
      const reserve = !managed && fallback && innerWidth <= 560 && innerWidth < initialHeight
        ? Math.min(420, Math.max(320, initialHeight * 0.45)) : 0;
      const bottom = top + (reserve ? Math.min(visibleHeight, Math.max(240, initialHeight - reserve)) : visibleHeight);
      const inset = Math.max(0, bounds.bottom - bottom);
      const available = bounds.height - inset - Math.max(0, top - bounds.top);
      sheet.style.setProperty("--keyboard-inset", inset + "px");
      sheet.style.setProperty("--sheet-limit", Math.max(0, available - (available > 320 ? 48 : 12)) + "px");
      sheet.toggleAttribute("data-keyboard", resized || inset > 80);
      sheet.toggleAttribute("data-compact-input", available <= 320);
    };
    const onKeyboardInset = (event: Event) => {
      const inset = (event as CustomEvent<unknown>).detail;
      if (typeof inset !== "number" || !Number.isFinite(inset) || inset < 0 || inset >= innerHeight) return;
      nativeInset = inset;
      update();
    };
    const onFocus = (event: FocusEvent) => {
      if (nativeHost) return;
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
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(sheet.parentElement!);
    window.addEventListener("daylo:keyboard-inset", onKeyboardInset);
    update();
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      window.clearTimeout(timer);
      observer?.disconnect();
      sheet.removeEventListener("focusin", onFocus);
      sheet.removeEventListener("focusout", onFocus);
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("daylo:keyboard-inset", onKeyboardInset);
    };
  }, [panel]);
}
