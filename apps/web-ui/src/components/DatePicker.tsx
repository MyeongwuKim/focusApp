import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { FiChevronLeft, FiChevronRight, FiX } from "react-icons/fi";
import { formatDateKey } from "../utils/holidays";
import { shiftDateKey } from "../features/calendar/utils/date";
import "./datePicker.css";

type Props = {
  label: string;
  value?: string;
  min?: string;
  disabled?: boolean;
  selected?: boolean;
  className?: string;
  children: ReactNode;
  onApply: (key: string) => void;
};

export function DatePicker({ children, className, disabled, selected, ...props }: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" aria-label={props.label} aria-haspopup="dialog" className={className}
      value={props.value} data-selected={selected} disabled={disabled} onClick={() => setOpen(true)}>
      {children}
    </button>
    {open && !disabled && createPortal(<Calendar {...props} close={() => setOpen(false)} />, document.body)}
  </>;
}

// 날짜 문자열은 현지 시각 기준으로 유지하고 달력의 요일 계산에만 UTC를 쓴다.
function Calendar({ value, min = "0001-01-01", close, onApply }: Pick<Props,"value"|"min"|"onApply"> & {close: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [today] = useState(() => formatDateKey(new Date()));
  const [draft, setDraft] = useState(value || (today < min ? min : today));
  const [month, setMonth] = useState(draft.slice(0,7));
  const [direction, setDirection] = useState(1);
  const first = new Date(month + "-01T00:00:00Z");
  const last = new Date(first);
  last.setUTCMonth(last.getUTCMonth()+1, 0);
  const shortcuts = ["오늘","내일","모레"].map((label,i) => ({label,key:shiftDateKey(today,i)}));
  const active = shortcuts.findIndex(item => item.key === draft);

  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  function browse(next: string) {
    if (next === month) return;
    setDirection(next > month ? 1 : -1);
    setMonth(next);
  }
  function step(delta: number) {
    const next = new Date(first);
    next.setUTCMonth(next.getUTCMonth()+delta);
    browse(next.toISOString().slice(0,7));
  }
  function choose(key: string) {
    setDraft(key);
    browse(key.slice(0,7));
  }

  return <dialog ref={dialog} className="date-pop" role="dialog" aria-modal="true" aria-label="날짜 선택"
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }}
    onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) close(); }}>
    <div className="date-pop-body">
      <header>날짜 선택<button type="button" aria-label="날짜 선택 닫기" onClick={close}><FiX /></button></header>
      {shortcuts.some(item => item.key >= min) && <div className="date-quick">
        <i style={{ transform:"translateX("+Math.max(0,active)*100+"%)", opacity:active < 0 ? 0 : 1 }} />
        {shortcuts.map(({key,label}) => <button key={key} type="button" disabled={key < min}
          aria-pressed={key === draft} onClick={() => choose(key)}>{label}</button>)}
      </div>}
      <div className="date-month">
        <button type="button" aria-label="이전 달" disabled={month <= min.slice(0,7)} onClick={() => step(-1)}><FiChevronLeft /></button>
        <label><span key={month} aria-live="polite">{month.slice(0,4)}년 {Number(month.slice(5))}월</span>
          <input type="month" aria-label="연월 이동" value={month} min={min.slice(0,7)} max="9999-12"
            onChange={e => { if (e.target.value && e.target.validity.valid) browse(e.target.value); }} />
        </label>
        <button type="button" aria-label="다음 달" disabled={month >= "9999-12"} onClick={() => step(1)}><FiChevronRight /></button>
      </div>
      <div className="date-week" aria-hidden>{Array.from("일월화수목금토", day => <span key={day}>{day}</span>)}</div>
      <div key={month} className="date-days" data-forward={direction > 0}>
        {Array.from({ length:last.getUTCDate() }, (_,i) => {
          const key = month + "-" + String(i+1).padStart(2,"0");
          return <button type="button" key={key} aria-label={key} disabled={key < min}
            style={{ gridColumnStart:i === 0 ? first.getUTCDay()+1 : undefined }}
            aria-current={key === today ? "date" : undefined} aria-pressed={key === draft}
            onClick={() => choose(key)}><span>{i+1}</span></button>;
        })}
      </div>
      <button type="button" className="date-apply" disabled={draft < min}
        onClick={() => { close(); onApply(draft); }}>
        {Number(draft.slice(5,7))}월 {Number(draft.slice(8))}일 적용
      </button>
    </div>
  </dialog>;
}
