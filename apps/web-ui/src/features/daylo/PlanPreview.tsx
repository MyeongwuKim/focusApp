import { useLayoutEffect, useRef, useState } from "react";
import { FiArrowRight, FiChevronDown } from "react-icons/fi";
import type { DailyLogTodo } from "../../api/dailyLogApi";
import { useHorizontalSwipeGesture } from "../../hooks/useHorizontalSwipeGesture";
import { useDailyLogQuery } from "../../queries/daily-log/queries";
import { parseDateKey } from "../calendar/utils/date";
import type { CarrySelection } from "./CarryForm";

export type PlanSnapshot = {
  targetDateKey: string;
  todos: Pick<DailyLogTodo, "id" | "content" | "scheduledStartAt">[];
  suggestions: { id: string; title: string }[];
};

type Props = {
  snapshot: PlanSnapshot;
  disabled: boolean;
  error: boolean;
  onClose: () => void;
  onCarry: (selection: CarrySelection & Pick<PlanSnapshot, "suggestions">) => void;
};

/** 계획과 미리보기의 날짜 숫자와 요일은 실제 도착일 기준으로 표시한다. */
export function PlanDate({ date }: { date: string }) {
  return <div className="plan-date">
    <time dateTime={date}>{date.slice(5).replace("-", ".")}</time>
    <span>{new Intl.DateTimeFormat("ko-KR", { weekday: "long" }).format(parseDateKey(date))}</span>
  </div>;
}

function normalize(title: string) {
  return title.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

/** 추천에는 예약 시간이 없다. 예약된 원본과의 중복은 이월 날짜 및 시간대를 적용한 서버 검증에 맡긴다. */
function duplicateTitle(snapshot: PlanSnapshot, existing: DailyLogTodo[]) {
  const occupied = new Set(existing.filter(todo => !todo.done && !todo.scheduledStartAt).map(todo => normalize(todo.content)));
  const titles = [...snapshot.suggestions.map(item => item.title),
    ...snapshot.todos.filter(todo => !todo.scheduledStartAt).map(todo => todo.content)];
  for (const title of titles) {
    const key = normalize(title);
    if (occupied.has(key)) return title;
    occupied.add(key);
  }
}

/** 실제 저장 성공 전까지는 선택한 제목만 보여준다. 캐시 갱신 중에도 표시한 목록과 요청의 항목을 동일하게 유지한다. */
export function PlanPreview({ snapshot, disabled, error, onClose, onCarry }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { targetDateKey, todos, suggestions } = snapshot;
  const [page, setPage] = useState("");
  const { dailyLogByDateQuery: target } = useDailyLogQuery({ dateKey: targetDateKey });
  const pages = [...(target.data?.pages ?? [])].sort((a, b) => a.order - b.order);
  const index = page ? pages.findIndex(item => item.id === page) : pages.length;
  const duplicate = duplicateTitle(snapshot, target.data?.todos ?? []);
  const ready = target.isSuccess && !target.isFetching && index >= 0 && !duplicate && !disabled;
  const gesture = useHorizontalSwipeGesture({ onEnd: ({ axis, deltaY }) => {
    if (!disabled && axis === "vertical" && deltaY > 48) onClose();
  } });

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  return <dialog className="daylo-plan-preview" ref={dialog} aria-label="추가할 할 일 미리보기"
    onCancel={e => { e.preventDefault(); if (!disabled) onClose(); }}
    onClick={e => { if (!disabled && e.target === e.currentTarget) onClose(); }}>
    <div className="plan-preview-content">
      <button className="daylo-sheet-grabber" aria-label="미리보기 닫기" disabled={disabled} onClick={onClose}
        onTouchStart={gesture.handleTouchStart} onTouchMove={gesture.handleTouchMove}
        onTouchEnd={gesture.handleTouchEnd} onTouchCancel={gesture.handleTouchCancel}><span /></button>
      <PlanDate date={targetDateKey} />
      <div className="plan-stack">
        <div data-plan-preview="">
          <strong>{index >= 0 && target.isSuccess ? String(index + 1).padStart(2, "0") : "—"}</strong>
          <ul>
            {suggestions.map(item => <li key={"suggestion-" + item.id}><span>{item.title}</span></li>)}
            {todos.map(item => <li key={item.id}><span>{item.content}</span></li>)}
          </ul>
        </div>
      </div>
      {target.isLoading ? <p role="status">페이지를 불러오는 중…</p>
        : target.isError ? <p role="alert">페이지를 불러오지 못했어요. <button className="daylo-text-button" onClick={() => void target.refetch()}>다시 시도</button></p>
        : (pages.length > 0 || page) ? <label className="plan-target">
          <select aria-label="추가할 페이지" value={page} onChange={e => setPage(e.target.value)} disabled={disabled}>
            {index < 0 && <option value={page} disabled>다시 선택해 주세요</option>}
            <option value="">새 페이지에 추가</option>
            {pages.map((item, i) => <option value={item.id} key={item.id}>{String(i + 1).padStart(2, "0")} 페이지에 추가</option>)}
          </select><FiChevronDown aria-hidden="true" />
        </label> : <p className="plan-target">새 페이지에 추가</p>}
      {!disabled && duplicate && <p role="alert">‘{duplicate}’ 항목이 겹쳐요. 계획으로 돌아가 제목이나 선택을 바꿔 주세요.</p>}
      {error && !disabled && !duplicate && <p role="alert">추가 결과를 확인하지 못했어요. 내일의 할 일을 확인해 주세요.</p>}
      <button className="daylo-primary-button" disabled={!ready} onClick={() => onCarry({
        targetDateKey, targetPageId: page || null, todoIds: todos.map(item => item.id), suggestions,
      })}>추가하기 <FiArrowRight aria-hidden="true" /></button>
    </div>
  </dialog>;
}
