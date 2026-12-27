import { DatePicker } from "../../components/DatePicker";
import { useLayoutEffect, useRef, useState } from "react";
import { FiArrowRight, FiCheck, FiChevronDown, FiCopy } from "react-icons/fi";
import type { DailyLogTodo } from "../../api/dailyLogApi";
import { useHorizontalSwipeGesture } from "../../hooks/useHorizontalSwipeGesture";
import { useDailyLogQuery } from "../../queries/daily-log/queries";
import { formatDateKey } from "../../utils/holidays";
import { parseDateKey, shiftDateKey } from "../calendar/utils/date";
import "./carry-form.css";

type CarryItem = Pick<DailyLogTodo, "id" | "done" | "content" | "startedAt" | "pausedAt">;
export type CarrySelection = { targetDateKey: string; targetPageId: string | null; todoIds: string[] };

type Props = {
  dateKey: string;
  todos: CarryItem[];
  splitIds?: ReadonlySet<string>;
  disabled: boolean;
  error?: boolean;
  onCarry: (selection: CarrySelection) => void;
};

function destinationLabel(date: string) {
  const weekday = new Intl.DateTimeFormat("ko-KR", { weekday: "long" }).format(parseDateKey(date));
  const today = formatDateKey(new Date());
  const prefix = date === shiftDateKey(today, 1) ? "내일 · " : date === today ? "오늘 · " : "";
  return prefix + date.slice(date.slice(0, 4) === today.slice(0, 4) ? 5 : 0).replaceAll("-", ".") + " " + weekday;
}

/** 본문과 시트의 선택을 공유한다. 타이머를 사용 중인 항목은 보여주되 이월 요청에는 포함하지 않는다. */
export function CarryForm({ dateKey, todos, splitIds, disabled, error, onCarry }: Props) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const remaining = todos.filter(item => !item.done);
  const eligible = remaining.filter(item => !item.startedAt && !item.pausedAt && !splitIds?.has(item.id)).map(item => item.id);
  const todoIds = eligible.filter(id => selected.includes(id));
  const all = todoIds.length === eligible.length;

  const list = <div className="daylo-carry-list">
    {remaining.map(item => <label key={item.id} className="daylo-carry-item">
      <span className="daylo-carry-check">
        <input type="checkbox" disabled={disabled || !eligible.includes(item.id)} checked={todoIds.includes(item.id)}
          onChange={event => setSelected(event.target.checked ? [...todoIds, item.id] : todoIds.filter(id => id !== item.id))} />
        <FiCheck aria-hidden="true" />
      </span>
      <span className="daylo-carry-title">{item.content}
        {splitIds?.has(item.id) && <small>세분화됨</small>}
        {(item.startedAt || item.pausedAt) && <small>{item.pausedAt ? "일시정지" : "집중 중"}</small>}
      </span>
    </label>)}
    {remaining.some(item => item.startedAt || item.pausedAt) && <p>집중 중이거나 일시정지한 할 일은 타이머 종료 후 이월할 수 있어요.</p>}
  </div>;

  return <section className="daylo-carry">
    <h3>남은 할 일 · {remaining.length}</h3>
    {list}
    {!!eligible.length && <button className="daylo-carry-open" aria-haspopup="dialog" disabled={disabled} onClick={() => setOpen(true)}>
      다음 날로 넘기기 <FiArrowRight aria-hidden="true" />
    </button>}
    {open && <CarrySheet dateKey={dateKey} todoIds={todoIds} disabled={disabled} error={error}
      onCarry={onCarry} onClose={() => setOpen(false)}>
      <header>
        <h2>남은 할 일</h2>
        <button aria-label={all ? "선택 해제" : "전체 선택"} disabled={disabled}
          onClick={() => setSelected(all ? [] : eligible)}><span aria-live="polite">{todoIds.length}개 선택</span></button>
      </header>
      {list}
    </CarrySheet>}
  </section>;
}

type SheetProps = Omit<Props, "todos"> & {
  todoIds: string[];
  children: React.ReactNode;
  onClose: () => void;
};

/** 시트를 연 뒤에만 도착일 페이지를 조회한다. 새 페이지가 기본이며 날짜를 바꾸면 이전 페이지 선택은 초기화한다. */
function CarrySheet({ dateKey, disabled, error, onCarry, todoIds, children, onClose }: SheetProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const tomorrow = shiftDateKey(dateKey, 1);
  const [targetDateKey, setTargetDateKey] = useState(tomorrow);
  const [page, setPage] = useState("");
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(targetDateKey) && targetDateKey >= tomorrow;
  const { dailyLogByDateQuery: destination } = useDailyLogQuery({ dateKey: valid ? targetDateKey : null });
  const pages = [...(destination.data?.pages ?? [])].sort((a, b) => a.order - b.order);
  const validPage = !page || pages.some(item => item.id === page);
  const ready = todoIds.length > 0 && valid && validPage && destination.isSuccess && !destination.isFetching && !disabled;
  const gesture = useHorizontalSwipeGesture({ onEnd: ({ axis, deltaY }) => {
    if (axis === "vertical" && deltaY > 48) onClose();
  } });

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  return <dialog ref={dialog} aria-label="남은 할 일" className="daylo-carry-sheet"
    onCancel={e => { e.preventDefault(); onClose(); }}
    onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="daylo-carry-content">
      <button className="daylo-sheet-grabber" aria-label="남은 할 일 닫기" onClick={onClose}
        onTouchStart={gesture.handleTouchStart} onTouchMove={gesture.handleTouchMove}
        onTouchEnd={gesture.handleTouchEnd} onTouchCancel={gesture.handleTouchCancel}><span /></button>
      {children}
      <div className="daylo-destination">
        <label>넘길 날짜
          <DatePicker className="carry-date" label="이월 날짜" min={tomorrow} value={targetDateKey} disabled={disabled}
            onApply={key => { setTargetDateKey(key); setPage(""); }}>
            {valid ? destinationLabel(targetDateKey) : "날짜 선택"}<FiChevronDown aria-hidden="true" />
          </DatePicker>
        </label>
        {!valid ? <p role="alert">다음 날 이후의 날짜를 선택해 주세요.</p>
          : destination.isError ? <p role="alert">페이지를 불러오지 못했어요. <button className="daylo-text-button" onClick={() => void destination.refetch()}>다시 시도</button></p>
          : destination.isLoading ? <p role="status">페이지를 불러오는 중…</p>
          : (pages.length > 0 || page) && <label>넘길 페이지
            <span>
              <select aria-label="추가할 페이지" value={page} onChange={e => setPage(e.target.value)} disabled={disabled}>
                {!validPage && <option value={page} disabled>다시 선택해 주세요</option>}
                <option value="">새 페이지</option>
                {pages.map((item, index) => <option key={item.id} value={item.id}>{String(index + 1).padStart(2, "0")} 페이지</option>)}
              </select>
              <FiChevronDown aria-hidden="true" />
            </span>
          </label>}
        {!page && valid && destination.isSuccess && <div className="daylo-carry-note">
          <FiCopy aria-hidden="true" /><span>선택한 할 일은<br />새로운 페이지로 만들어져요.</span>
        </div>}
      </div>
      {error && !disabled && <p role="alert">이월 결과를 확인하지 못했어요. 이월 내역을 확인해 주세요.</p>}
      <button className="daylo-primary-button" disabled={!ready}
        onClick={() => onCarry({ targetDateKey, targetPageId: page || null, todoIds })}>
        {todoIds.length}개 넘기기 <FiArrowRight aria-hidden="true" />
      </button>
    </div>
  </dialog>;
}
