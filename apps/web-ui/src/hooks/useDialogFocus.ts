import { useEffect, useEffectEvent, useRef } from "react";

/** 열려 있는 모달의 키보드 포커스를 내부에 유지하고 닫을 때 진입 요소로 돌려준다. */
export function useDialogFocus(requestId: string | undefined, allowEscape: boolean, close: (value: null) => void) {
  const dismiss = useEffectEvent(() => close(null));
  const panelRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const panel = panelRef.current;
    if (!requestId || !panel) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const controls = () => Array.from(panel.querySelectorAll<HTMLElement>(
      "button:not(:disabled),a[href]:not([aria-disabled=true]),input:not(:disabled),[tabindex]:not([tabindex='-1'])"
    )).filter(control => control.getClientRects().length > 0);
    (controls()[0] ?? panel).focus({ preventScroll: true });
    const handleKey = (event: KeyboardEvent) => {
      const modals = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (modals[modals.length - 1] !== panel) return;
      if (event.key === "Escape" && allowEscape) {
        event.preventDefault(); dismiss(); return;
      }
      if (event.key !== "Tab") return;
      const items = controls();
      if (!items.length) { event.preventDefault(); panel.focus(); return; }
      const first = items[0], last = items[items.length - 1];
      const current = document.activeElement;
      if (event.shiftKey && (current === first || !panel.contains(current))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (current === last || !panel.contains(current))) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown",handleKey);
    return () => {
      document.removeEventListener("keydown",handleKey);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [requestId,allowEscape]);
  return panelRef;
}
