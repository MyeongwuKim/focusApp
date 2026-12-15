import { useSortableItem } from "../../hooks/useSortableItem";
import { useEffect, useId, useState } from "react";
import { FiCheck, FiChevronDown, FiChevronUp, FiGitBranch, FiPause, FiPlay } from "react-icons/fi";
import type { DailyLogTodo } from "../../api/dailyLogApi";
import { DayloPageComplete, DayloPageHeading } from "./DayloPageChrome";
import "./breakdown.css";
import type { TaskItem } from "../todo/types";

function formatSeconds(seconds: number) {
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function timeLabel(item: TaskItem, todo?: DailyLogTodo) {
  if (item.startedAt && (item.status === "in_progress" || item.status === "paused")) {
    const endMs = todo?.pausedAt ? Date.parse(todo.pausedAt) : Date.now();
    const seconds = Math.max(0, Math.floor((endMs - item.startedAt) / 1000) - (item.deviationSeconds ?? 0));
    return formatSeconds(seconds);
  }
  if (item.status === "done" && item.completedDurationMs) return `집중 ${Math.round(item.completedDurationMs / 60000)}분`;
  if (item.scheduledStartAt !== null) return new Intl.DateTimeFormat("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false }).format(item.scheduledStartAt);
  return null;
}

type Props = {
  item: TaskItem;
  todo?: DailyLogTodo;
  focusPreview?: { isPaused: boolean; receivedAtMs: number; timerStartedAtMs: number; pausedElapsedSeconds: number } | null;
  disabled: boolean;
  sortable: boolean;
  selected?: boolean;
  onSelect: () => void;
  canFocus: boolean;
  onCheck: () => void;
  onSkip?: () => void;
  onFocus: () => void;
  onMenu: () => void;
  expanded: boolean;
  onExpand: () => void;
  onBreakdown: () => void;
  onSubtask: (id: string, done: boolean) => void;
};

/** 실제 할 일 행을 표시하며 Flow의 도착 위치와 접근성 포커스가 참조할 안정적인 ID를 제공한다. */
export function DayloTaskRow({ item, todo, focusPreview, disabled, sortable, selected, onSelect, canFocus, onCheck, onSkip, onFocus, onMenu, expanded, onExpand, onBreakdown, onSubtask }: Props) {
  const canDrag = sortable && !disabled;
  const { setNodeRef, setActivatorNodeRef, style, isDragging, attributes, listeners } = useSortableItem({
    id: item.id, disabled: !canDrag, stylePreset: "elevateOnDrag",
  });
  const done = item.status === "done";
  const active = item.status === "in_progress" || item.status === "paused";
  const running = active && (focusPreview ? !focusPreview.isPaused : item.status === "in_progress");
  // 서버가 일시정지 상태인 동안에는 기존 Provider의 초 단위 갱신이 멈춰 있다.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!focusPreview || focusPreview.isPaused) return;
    const timer = window.setInterval(() => setTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [focusPreview]);
  const showFocus = active && canFocus && selected === undefined;
  const subtasks = todo?.subtasks ?? [];
  const hasChildren = selected === undefined && subtasks.length > 0;
  const progress = `${subtasks.filter(step => step.done).length}/${subtasks.length}`;
  const current = !!onSkip && selected === undefined && !showFocus && !done;
  const timeId = useId();
  const time = focusPreview && active
    ? formatSeconds(focusPreview.isPaused ? focusPreview.pausedElapsedSeconds
      : Math.max(0, Math.floor((Math.max(tick, focusPreview.receivedAtMs) - focusPreview.timerStartedAtMs) / 1000)))
    : timeLabel(item, todo);
  return (
    <div ref={setNodeRef} style={style} data-selected={selected} data-dragging={isDragging} tabIndex={-1} data-daylo-todo-id={item.id} data-subtasks={hasChildren || undefined} data-flow-current={current || undefined} className={`daylo-task-row ${done ? "is-done" : ""}`}>
      {selected !== undefined ? (
        <button className="daylo-check daylo-select" aria-label={`${item.label} 선택`} aria-pressed={selected} disabled={disabled} onClick={onSelect}>
          <span>{selected && <FiCheck />}</span>
        </button>
      ) : <button className={`daylo-check ${done ? "is-done" : ""}`} role="checkbox" aria-checked={done} aria-label={`${item.label} ${done ? "완료 취소" : "완료"}`} disabled={disabled} onClick={onCheck}>
        <span>{done && <FiCheck />}</span>
      </button>}
      <button ref={setActivatorNodeRef} className="daylo-task-detail" aria-label={selected === undefined ? `${item.label} 메뉴` : item.label} aria-haspopup={selected === undefined ? "dialog" : undefined} aria-pressed={selected}
        aria-describedby={[(time || current) && timeId, canDrag && attributes["aria-describedby"]].filter(Boolean).join(" ") || undefined}
        disabled={disabled} onClick={selected === undefined ? onMenu : onSelect} {...listeners}
        onKeyDown={event => { if (selected === undefined && event.code === "Space") listeners?.onKeyDown?.(event); }}>
        {current && <span className="daylo-current-label" id={timeId}>현재</span>}
        <span className="daylo-task-title" data-daylo-todo-title>{item.label}</span>
        {time && <span className="daylo-task-time" id={current ? undefined : timeId}>{running ? "집중 중 · " : active ? "일시정지 · " : ""}{time}</span>}
      </button>
      {current && <button className="daylo-text-button daylo-skip" disabled={disabled} onClick={onSkip}>건너뛰기</button>}
      {selected === undefined && !current && !done && !showFocus && !hasChildren && todo?.suggestBreakdown && (
        <button className="daylo-breakdown-trigger" aria-haspopup="dialog"
          aria-label={`${item.label} 작게 나누기`} disabled={disabled} onClick={onBreakdown}>
          <FiGitBranch aria-hidden />
        </button>
      )}
      {hasChildren && (
        <button className="daylo-subtask-progress" aria-expanded={expanded} disabled={disabled}
          aria-label={`${item.label} 하위 할 일 ${progress} ${expanded ? "접기" : "펼치기"}`} onClick={onExpand}>
          {progress}{expanded ? <FiChevronUp aria-hidden /> : <FiChevronDown aria-hidden />}
        </button>
      )}
      {showFocus && (
        <button className={`daylo-icon-button ${running ? "daylo-active-control" : ""}`} aria-label={`${item.label} ${running ? "집중 일시정지" : "집중 재개"}`} disabled={!!focusPreview} onClick={onFocus}>
          {running ? <FiPause /> : <FiPlay />}
        </button>
      )}
      {hasChildren && expanded && (
        <div className="daylo-subtask-list" role="group" aria-label={`${item.label} 하위 할 일`} data-disable-date-sheet-swipe="true">
          {subtasks.map(step => (
            <button key={step.id} role="checkbox" aria-checked={step.done} disabled={disabled || done}
              aria-label={`${step.title} ${step.done ? "완료 취소" : "완료"}`} onClick={() => onSubtask(step.id, !step.done)}>
              <span className={`daylo-check ${step.done ? "is-done" : ""}`}><span>{step.done && <FiCheck />}</span></span>
              <span>{step.title}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 전환 중에만 렌더링되는 이웃 페이지 미리보기. 조작 버튼과 Flow 포커스 대상은 포함하지 않는다. */
export function DayloPagePreview({ number, items }: { number: number; items: TaskItem[] }) {
  const done = items.filter(item => item.status === "done").length;
  return (
    <div className="daylo-page daylo-page-preview" aria-hidden="true" inert>
      <DayloPageHeading number={number} done={done} total={items.length} />
      <div className="daylo-task-list">
        {items.map(item => (
          <div key={item.id} className={`daylo-task-row ${item.status === "done" ? "is-done" : ""}`}>
            <span className={`daylo-check ${item.status === "done" ? "is-done" : ""}`}>
              <span>{item.status === "done" && <FiCheck />}</span>
            </span>
            <span className="daylo-task-title">{item.label}</span>
          </div>
        ))}
      </div>
      {done > 0 && done === items.length && <DayloPageComplete />}
    </div>
  );
}
