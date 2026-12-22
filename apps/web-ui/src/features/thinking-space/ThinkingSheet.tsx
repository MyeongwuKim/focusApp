import { useSheetViewport } from "../../hooks/useSheetViewport";
import { useLayoutEffect, useRef, type ReactNode, type PointerEvent } from "react";
import { FiX } from "react-icons/fi";
import { useAppNavigation } from "../../providers/AppNavigationProvider";

const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** 키보드에 맞춰진 화면 안에서 시트의 높이와 닫기 동작만 처리한다. */
export function ThinkingSheet({ children, action, animateExit = false }: {
  children: ReactNode;
  action?: ReactNode;
  animateExit?: boolean;
}) {
  const { goBack } = useAppNavigation();
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; y: number } | null>(null);
  const previousHeight = useRef<number | null>(null);
  const resize = useRef<Animation | null>(null);
  const exit = useRef<Animation | null>(null);

  function close() {
    const sheet = panel.current;
    if (!sheet || exit.current) return;
    // 저장·변환 요청의 수명이 퇴장 시간만큼 늘어나지 않도록 처리 중에는 즉시 닫는다.
    if (!animateExit || reduceMotion() || !sheet.animate) {
      goBack({ animated: false });
      return;
    }
    // 드래그한 위치에서 출발하고, 키보드도 같은 시점에 내려가게 한다.
    const start = getComputedStyle(sheet).translate;
    // 키보드가 내려가며 가용 높이가 늘어도 닫히는 시트가 다시 커지지 않게 한다.
    const height = sheet.getBoundingClientRect().height + "px";
    const route = window.location.href;
    sheet.inert = true;
    const animation = sheet.animate([{ translate: start, height, minHeight: height }, { translate: "0 100%", height, minHeight: height }],
      { duration: 180, easing: "ease-in", fill: "forwards" });
    exit.current = animation;
    const fade = sheet.parentElement?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: "forwards" });
    animation.onfinish = animation.oncancel = () => {
      animation.onfinish = animation.oncancel = null;
      if (!sheet.isConnected) return;
      if (window.location.href === route) {
        goBack({ animated: false });
        return;
      }
      // 닫는 도중 다른 날짜의 같은 시트가 열리면 새 화면을 닫거나 가리지 않는다.
      animation.cancel();
      fade?.cancel();
      exit.current = null;
      sheet.inert = false;
      delete sheet.dataset.dragging;
      sheet.style.removeProperty("translate");
    };
  }

  useSheetViewport(panel);
  // 지우기·실행 취소 직전의 높이에서만 전환한다. 글자 입력과 키보드 리사이즈는 지연하지 않는다.
  useLayoutEffect(() => {
    const sheet = panel.current;
    const from = previousHeight.current;
    previousHeight.current = null;
    if (!sheet || from === null || exit.current) return;
    const to = sheet.getBoundingClientRect().height;
    if (Math.abs(from - to) < 1) return;
    resize.current = sheet.animate([{ height: from + "px" }, { height: to + "px" }], {
      duration: 180, easing: getComputedStyle(sheet).getPropertyValue("--daylo-ease").trim() || "ease-out",
    });
  });
  useLayoutEffect(() => {
    panel.current?.focus({ preventScroll: true });
    return () => {
      resize.current?.cancel();
      exit.current?.cancel();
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
    const sheet = panel.current!;
    if (event.type === "pointerup" && distance > 68) {
      close();
      return;
    }
    delete sheet.dataset.dragging;
    sheet.style.removeProperty("translate");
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
          onClickCapture={event => {
            const sheet = panel.current;
            if (!sheet?.animate || reduceMotion() || !(event.target as Element).closest(".daylo-draft-action")) return;
            previousHeight.current = sheet.getBoundingClientRect().height;
            resize.current?.cancel();
          }}
          onPointerDown={event => {
            if (!event.isPrimary || event.button !== 0 || (event.target as Element).closest("button")) return;
            panel.current!.dataset.dragging = "";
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
