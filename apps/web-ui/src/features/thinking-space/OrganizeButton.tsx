import { useRef, useState, type PointerEvent } from "react";
import { FiArrowLeft, FiArrowRight } from "react-icons/fi";
import type { ThoughtMode } from "../../api/thoughtApi";
import { DayloPetals } from "../daylo/DayloPetals";

type Props = {
  enabled: boolean;
  busy: boolean;
  retryMode?: ThoughtMode | null;
  submit: (mode: ThoughtMode) => void;
};

const threshold = 48;
type Drag = { id: number; x: number; y: number; moved: boolean };

/** 미리보기와 제출 시점에 같은 방향·거리 기준을 적용한다. */
function distance(start: Drag, event: PointerEvent<HTMLButtonElement>) {
  const dx = start.x - event.clientX;
  const dy = Math.abs(start.y - event.clientY);
  if (Math.abs(dx) > 12 || dy > 12) start.moved = true;
  return dx > 10 && dx > dy * 1.4 ? dx : 0;
}

/** 취소한 드래그 뒤에 브라우저가 생성하는 클릭은 무시하고 다음 탭은 즉시 허용한다. */
export function OrganizeButton({ enabled, busy, retryMode, submit }: Props) {
  const gesture = useRef<Drag | null>(null);
  const skipClick = useRef(false);
  const [offset, setOffset] = useState(0);
  const ready = offset > threshold;
  const label = busy ? "정리 중" : retryMode ? "다시 시도" : ready ? "새 페이지" : "정리하기";

  function finish(event: PointerEvent<HTMLButtonElement>) {
    const start = gesture.current;
    if (!start || start.id !== event.pointerId) return;
    gesture.current = null;
    setOffset(0);
    const create = distance(start, event) > threshold && !retryMode;
    skipClick.current = start.moved || event.type !== "pointerup";
    if (create && event.type === "pointerup") submit("new");
  }

  return (
    <button type="button" className="daylo-thought-submit" data-daylo-thought-submit
      disabled={!enabled} aria-busy={busy} aria-label={label}
      aria-keyshortcuts={retryMode ? undefined : "Shift+Enter"}
      aria-description={retryMode || busy ? undefined : "왼쪽으로 밀거나 Shift와 Enter를 함께 누르면 새 페이지에 정리합니다."}
      data-drag={offset > 0 || undefined}
      onKeyDown={event => {
        if (!retryMode && event.shiftKey && event.key === "Enter") {
          event.preventDefault();
          if (!event.repeat && !event.nativeEvent.isComposing) submit("new");
        }
      }}
      onPointerDown={event => {
        if (!enabled || !event.isPrimary || event.button !== 0) return;
        skipClick.current = false;
        gesture.current = {id:event.pointerId, x:event.clientX, y:event.clientY, moved:false};
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }}
      onPointerMove={event => {
        const start = gesture.current;
        if (start?.id !== event.pointerId) return;
        const next = distance(start, event);
        if (!retryMode) setOffset(next);
      }}
      onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
      onClick={event => {
        if (!skipClick.current || event.detail === 0) submit(retryMode ?? "current");
      }}
    >
      <span className="daylo-submit-track" style={{ transform: offset ? `translateX(-${Math.min(offset * .35, 32)}px)` : undefined }}>
        <span className="daylo-submit-label" key={label} aria-hidden="true">
          {ready && <FiArrowLeft size={20} />}
          {label}
          {busy ? <svg className="daylo-submit-flower" viewBox="0 0 36 36" width="20" height="20" fill="currentColor"><DayloPetals /></svg>
            : !ready && <FiArrowRight className="daylo-submit-arrow" size={20} />}
        </span>
      </span>
    </button>
  );
}
