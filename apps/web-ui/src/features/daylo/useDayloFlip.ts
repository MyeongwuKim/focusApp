import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type TouchEvent } from "react";
import { useHorizontalSwipeGesture } from "../../hooks/useHorizontalSwipeGesture";
import { resolvePageTurnDurationMs, shouldCompletePageTurn } from "../todo/date-todos/utils/pageTurnMotion";

export function isDayloGestureSurface(event: TouchEvent<HTMLElement>) {
  return !(event.target instanceof Element && event.target.closest("button:not(.daylo-task-detail),input,textarea,select,[contenteditable=true],[data-disable-date-sheet-swipe=true]"));
}

function reducedMotion() { return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false; }

type Motion = { target: number; phase: "dragging" | "committing" | "canceling"; distance: number; duration: number };

/** 현재 페이지 ID와 별개로 임시 넘김 자세만 관리하고, 확정되면 부모의 실제 탐색을 호출한다. */
export function useDayloFlip({ pageIds, index, dateKey, active, onNavigate, onPastEnd }: { pageIds: string[]; index: number; dateKey: string; active: boolean; onNavigate: (id: string) => void; onPastEnd?: () => void }) {
  const [motion, setMotion] = useState<Motion | null>(null);
  const [stageWidth, setStageWidth] = useState(340);
  const stageRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<number | null>(null);
  const autoFlipTimerRef = useRef<number | null>(null);
  const currentId = pageIds[index];
  const interactionKey = `${dateKey}:${currentId}:${active}`;
  const [previousInteractionKey, setPreviousInteractionKey] = useState(interactionKey);
  if (previousInteractionKey !== interactionKey) { setPreviousInteractionKey(interactionKey); setMotion(null); }
  const settledState = useRef({ dateKey, currentId, active });
  useLayoutEffect(() => { settledState.current = { dateKey, currentId, active }; }, [dateKey, currentId, active]);

  const cancelAutoFlip = useCallback(() => {
    if (autoFlipTimerRef.current !== null) window.clearTimeout(autoFlipTimerRef.current);
    autoFlipTimerRef.current = null;
  }, []);
  const clearTimers = useCallback(() => {
    cancelAutoFlip();
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
  }, [cancelAutoFlip]);
  const reset = useCallback(() => {
    clearTimers();
    setMotion(null);
  }, [clearTimers]);
  // 페이지 및 보조 화면이 바뀔 때 이전 모션의 예약 탐색이 실행되지 않도록 정리한다.
  useLayoutEffect(() => clearTimers, [interactionKey, clearTimers]);
  useEffect(() => {
    const interrupted = () => reset();
    window.addEventListener("resize", interrupted);
    document.addEventListener("visibilitychange", interrupted);
    return () => {
      window.removeEventListener("resize", interrupted);
      document.removeEventListener("visibilitychange", interrupted);
    };
  }, [reset]);

  function flipTo(target: number, velocityX = 0) {
    cancelAutoFlip();
    if (!active || target < 0 || target >= pageIds.length || target === index || motion?.phase === "committing") return;
    const id = pageIds[target];
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    if (reducedMotion()) { onNavigate(id); reset(); return; }
    const duration = resolvePageTurnDurationMs(velocityX);
    setMotion({ target, phase: "committing", duration, distance: 0 });
    timerRef.current = window.setTimeout(() => { onNavigate(id); reset(); }, duration + 25);
  }
  function cancelDrag() {
    if (!motion || reducedMotion()) { reset(); return; }
    setMotion({ ...motion, phase: "canceling", distance: 0, duration: 220 });
    timerRef.current = window.setTimeout(reset, 235);
  }
  const gesture = useHorizontalSwipeGesture({
    canStart: event => {
      if (event.touches.length !== 1) {
        if (motion?.phase === "dragging") cancelDrag();
        return false;
      }
      return active && motion?.phase !== "committing" && (pageIds.length > 1 || !!onPastEnd) && isDayloGestureSurface(event);
    },
    onStart: () => { cancelAutoFlip(); if (timerRef.current !== null) window.clearTimeout(timerRef.current); timerRef.current = null; setMotion(null); setStageWidth(stageRef.current?.offsetWidth ?? 340); },
    onHorizontalMove: ({ deltaX }) => {
      const target = index + (deltaX < 0 ? 1 : -1);
      if (target >= 0 && (target < pageIds.length || (target === pageIds.length && onPastEnd))) {
        setMotion({ target, phase: "dragging", distance: deltaX, duration: 0 });
      } else setMotion(null);
    },
    onEnd: ({ axis, deltaX, velocityX }, event) => {
      if (event.touches.length) { cancelDrag(); return; }
      const target = index + (deltaX < 0 ? 1 : -1);
      // 마지막 장은 실제 페이지가 아니므로 짧은 플릭은 무시하고 저장 없이 관리 시트만 연다.
      if (axis === "horizontal" && target === pageIds.length && deltaX <= -56 && onPastEnd) {
        cancelDrag();
        onPastEnd();
        return;
      }
      if (axis === "horizontal" && shouldCompletePageTurn(deltaX, velocityX) && target >= 0 && target < pageIds.length) flipTo(target, velocityX);
      else cancelDrag();
    },
    onCancel: cancelDrag,
  });

  /** 마지막 체크 이후 사용자가 화면을 조작하지 않은 경우에만 자동 전환한다. */
  function scheduleAutoFlip(targetId: string) {
    cancelAutoFlip();
    const expected = { dateKey, currentId };
    const target = pageIds.indexOf(targetId);
    if (target < 0) return;
    autoFlipTimerRef.current = window.setTimeout(() => {
      if (settledState.current.dateKey !== expected.dateKey || settledState.current.currentId !== expected.currentId || !settledState.current.active) return;
      flipTo(target);
    }, 200);
  }

  const progress = motion?.phase === "committing" ? 1 : motion?.phase === "dragging" ? Math.min(1, Math.abs(motion.distance) / Math.max(stageWidth * .8, 1)) : 0;
  const direction = motion && motion.target < index ? 1 : -1;
  const pastEnd = motion?.target === pageIds.length;
  const style = pageTurnStyle(pastEnd ? Math.min(progress * 1.5, .37) : progress, direction, motion?.duration ?? 0);
  return { stageRef, style, gesture, pastEnd, progress: pastEnd ? 0 : progress, targetIndex: motion?.target ?? null, settling: motion?.phase === "committing" || motion?.phase === "canceling", flipTo, scheduleAutoFlip, cancelAutoFlip, reset };
}

/** 홈과 계획 추가 미리보기가 같은 회전축과 원근 변형을 사용한다. */
export function pageTurnStyle(progress: number, direction: 1 | -1, duration: number) {
  return {
    "--daylo-turn": progress,
    "--daylo-turn-shadow": direction < 0 ? "to left" : "to right",
    // 넘기는 면을 좁히면서 다음 장의 제목을 열린 가장자리 안으로 가져온다.
    "--daylo-turn-tilt": `${direction * progress * 1.8}deg`,
    "--daylo-turn-skew": `${direction * progress * 4.5}deg`,
    "--daylo-turn-width": 1 - progress * .6,
    "--daylo-preview-offset": `${direction < 0 ? (1 - progress) * 85 : 0}%`,
    "--daylo-turn-angle": `${direction * progress * 92}deg`,
    "--daylo-turn-origin": direction < 0 ? "left center" : "right center",
    "--daylo-turn-duration": `${duration}ms`,
  } as CSSProperties;
}
