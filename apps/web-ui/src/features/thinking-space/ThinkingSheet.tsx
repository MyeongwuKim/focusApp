import { useSheetViewport } from "../../hooks/useSheetViewport";
import { useLayoutEffect, useRef, type ReactNode, type PointerEvent } from "react";
import { FiX } from "react-icons/fi";
import { useAppNavigation } from "../../providers/AppNavigationProvider";

/** 홈의 크기는 고정하고 키보드가 가리지 않는 범위에서 시트만 움직인다. */
export function ThinkingSheet({ children, action }: { children: ReactNode; action?: ReactNode }) {
  const { goBack } = useAppNavigation();
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; y: number } | null>(null);
  const close = () => goBack({ animated: false });

  useSheetViewport(panel);
  useLayoutEffect(() => {
    panel.current?.focus({ preventScroll: true });
    return () => {
      requestAnimationFrame(() => {
        if (!document.querySelector(".daylo-thinking-sheet,.daylo-thought-flow-layer")) {
          document.querySelector<HTMLElement>(".daylo-pop-trigger")?.focus({ preventScroll: true });
        }
      });
    };
  }, []);

  function finishDrag(event: PointerEvent) {
    if (event.pointerId !== drag.current?.id) return;
    const distance = event.clientY - drag.current.y;
    drag.current = null;
    panel.current?.style.removeProperty("translate");
    if (event.type === "pointerup" && distance > 68) close();
  }

  return (
    <div className="daylo-capture" onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label="Thinking Space" tabIndex={-1}
        className="daylo-thinking-sheet"
        onKeyDown={event => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            close();
          }
          if (event.key !== "Tab") return;
          const controls = event.currentTarget.querySelectorAll<HTMLElement>("button:enabled, textarea:enabled");
          const first = controls[0], last = controls[controls.length - 1];
          if (event.shiftKey ? event.target === first || event.target === panel.current : event.target === last) {
            event.preventDefault();
            (event.shiftKey ? last : first)?.focus();
          }
        }}>
        <header className="daylo-capture-head"
          onPointerDown={event => {
            if (!event.isPrimary || event.button !== 0 || (event.target as Element).closest("button")) return;
            drag.current = { id: event.pointerId, y: event.clientY };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={event => {
            if (drag.current?.id !== event.pointerId) return;
            panel.current?.style.setProperty("translate", "0 " + Math.max(0, event.clientY - drag.current.y) + "px");
          }}
          onPointerUp={finishDrag} onPointerCancel={finishDrag} onLostPointerCapture={finishDrag}>
          <h1>Thinking Space</h1>
          {action}
          <button type="button" className="daylo-icon-button" aria-label="닫기" onClick={close}><FiX size={20}/></button>
        </header>
        {children}
      </div>
    </div>
  );
}
