import { useLayoutEffect, useRef } from "react";
import { FiCheck, FiPlus, FiX } from "react-icons/fi";
import type { TaskItem } from "../todo/types";
import { DayloPageHeading } from "./DayloPageChrome";
import "./daylo-move.css";

type MoveTargetsProps = {
  count: number;
  total: number;
  index: number;
  hover: number | null;
  onMove: (index: number) => void;
  onCancel: () => void;
  disabled: boolean;
  dragging: boolean;
};

/** 선택 중 인디케이터를 대체한다. 출발 페이지를 표시하고 새 페이지는 번호 목록 밖에 고정한다. */
export function DayloMoveTargets({ count, total, index, hover, onMove, onCancel, disabled, dragging }: MoveTargetsProps) {
  const pagesRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const pages = pagesRef.current;
    const current = pages?.children[index];
    if (!pages || !current) return;
    const offset = current.getBoundingClientRect().left - pages.getBoundingClientRect().left;
    pages.scrollLeft += offset + (current.clientWidth - pages.clientWidth) / 2;
  }, [index, total]);

  return (
    <nav className="daylo-move-targets" aria-label="선택한 할 일 옮기기">
      <div className="daylo-move-destinations">
        <div className="daylo-move-pages" ref={pagesRef}>
          {Array.from({ length: total }, (_, i) => (
            <button key={i} type="button" data-move-index={i} data-hover={hover === i}
              aria-current={index === i ? "page" : undefined}
              aria-label={index === i ? `현재 ${i + 1}페이지` : `${i + 1}페이지로 옮기기`}
              disabled={disabled || index === i} onClick={() => onMove(i)}>
              {String(i + 1).padStart(2, "0")}
            </button>
          ))}
        </div>
        <button type="button" data-move-index={total} data-hover={hover === total}
          aria-label="새 페이지로 옮기기" disabled={disabled} onClick={() => onMove(total)}>
          <FiPlus size={22} aria-hidden="true" />
        </button>
      </div>
      <div className="daylo-move-selection">
        <span role="status">{count}개 선택</span>
        <button type="button" aria-label="선택 취소" disabled={disabled || dragging} onClick={onCancel}>
          <FiX size={20} aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}

/** 드래그를 시작한 행의 제목과 실시간 선택 개수만 보여주는 비대화형 복제본이다. */
export function DayloMoveStack({ label, count }: { label: string; count: number }) {
  return (
    <div className="daylo-move-stack" aria-hidden="true">
      {count > 2 && <span className="daylo-move-layer is-back" />}
      {count > 1 && <span className="daylo-move-layer" />}
      <span className="daylo-move-front">
        <span className="daylo-task-title">{label}</span>
        <span key={count} className="daylo-move-badge">{count}</span>
      </span>
    </div>
  );
}

type MovePreviewProps = {
  number: number;
  items: TaskItem[];
  beforeId: string | null;
  direction: 1 | -1;
};

/** 가장자리에서 넘긴 목적지를 표시한다. 표시선은 행 배치와 드롭 좌표에 영향을 주지 않는다. */
export function DayloMovePreview({ number, items, beforeId, direction }: MovePreviewProps) {
  const done = items.filter(item => item.status === "done").length;
  return (
    <div key={number} className="daylo-page daylo-move-preview" data-direction={direction} aria-hidden="true" inert>
      <DayloPageHeading number={number} done={done} total={items.length} />
      <div className="daylo-task-list">
        {items.map(item => (
          <div key={item.id} data-move-row={item.id} data-insert={item.id === beforeId}
            className={`daylo-task-row ${item.status === "done" ? "is-done" : ""}`}>
            <span className={`daylo-check ${item.status === "done" ? "is-done" : ""}`}>
              <span>{item.status === "done" && <FiCheck />}</span>
            </span>
            <span className="daylo-task-title">{item.label}</span>
          </div>
        ))}
        {beforeId === null && <div className="daylo-move-end" />}
        {!items.length && <p className="daylo-state">여기에 놓으세요</p>}
      </div>
    </div>
  );
}
