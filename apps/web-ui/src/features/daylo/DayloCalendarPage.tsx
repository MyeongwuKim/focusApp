import { useDateListMotion } from "./useDateListMotion";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { FiChevronDown, FiChevronLeft, FiChevronRight, FiX } from "react-icons/fi";
import { useDailyLogQuery } from "../../queries";
import { useAppNavigation } from "../../providers/AppNavigationProvider";
import { formatDateKey } from "../../utils/holidays";
import { parseDateKey } from "../calendar/utils/date";
import { useHorizontalSwipeGesture } from "../../hooks/useHorizontalSwipeGesture";
import { requestDayloHaptic } from "../../utils/nativeBridge";
import "./dayIndex.css";

const weekday = new Intl.DateTimeFormat("ko-KR", { weekday: "short" });

function MiniRail({ done, total }: { done: number; total: number }) {
  const ratio = total ? done / total : 0;
  const slots = total ? Math.ceil(Math.min(8, total) * (total - done) / total) : 0;
  return <span className="daylo-rail" aria-hidden="true">
    <span className="daylo-rail-fill" style={{ width: ratio * 100 + "%" }} />
    <span className="daylo-rail-pending" style={{ left: ratio * 100 + "%" }}>
      {Array.from({ length: slots }, (_, i) => <i key={i} />)}
    </span>
  </span>;
}

/** 날짜 선택과 별개로 탐색 중인 월을 유지한다. 시트 높이 제스처는 손잡이에만 연결한다. */
export function DayloCalendarPage({ selectedDate }: { selectedDate: string }) {
  const { goPage, goBack } = useAppNavigation();
  const [monthKey, setMonthKey] = useState(selectedDate.slice(0, 7));
  const [expanded, setExpanded] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const today = formatDateKey(new Date());
  const month = parseDateKey(monthKey + "-01");
  const year = month.getFullYear(), index = month.getMonth();
  const { monthlyLogsQuery } = useDailyLogQuery({ monthKeys: [monthKey] });
  const query = monthlyLogsQuery.dailyLogQueries[0];
  const logs = useMemo(() => new Map(query.data?.map(log => [log.dateKey, log])), [query.data]);

  useLayoutEffect(() => {
    const container = list.current!;
    const fitRows = () => {
      const height = container.clientHeight;
      const rows = Math.max(1, Math.round(height / 56));
      container.style.setProperty("--index-row-height", Math.max(48, height / rows) + "px");
    };
    fitRows();
    const observer = new ResizeObserver(fitRows);
    observer.observe(container);
    const current = container.querySelector<HTMLElement>('[aria-pressed="true"]');
    container.scrollTop = current ? current.offsetTop - Math.floor(container.clientHeight / current.offsetHeight / 2) * current.offsetHeight : 0;
    return () => observer.disconnect();
  }, [monthKey, selectedDate]);

  useDateListMotion(list, monthKey);
  function selectDate(date: string) {
    requestDayloHaptic("selection");
    goPage("/date-tasks", { query: { date }, replace: true });
  }
  const dismiss = () => goBack({ animated: false });
  const shiftMonth = (delta: number) => setMonthKey(formatDateKey(new Date(year, index + delta, 1)).slice(0, 7));
  const handle = useHorizontalSwipeGesture({
    onEnd: ({ axis, deltaY }) => {
      if (axis !== "vertical" || Math.abs(deltaY) < 44) return;
      if (deltaY > 0 && !expanded) dismiss();
      else setExpanded(deltaY < 0);
    },
  });

  return <div className="daylo-calendar-wrap">
    <button className="daylo-calendar-backdrop" tabIndex={-1} onClick={dismiss} aria-label="캘린더 닫기" />
    <section role="dialog" aria-modal="true" aria-label="날짜 선택" className="daylo-calendar-sheet day-index"
      data-expanded={expanded} onKeyDown={e => { if (e.key === "Escape") dismiss(); }}>
      <button className="daylo-sheet-grabber" aria-label={expanded ? "날짜 목록 접기" : "날짜 목록 펼치기"}
        aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
        onTouchStart={handle.handleTouchStart} onTouchMove={handle.handleTouchMove}
        onTouchEnd={handle.handleTouchEnd} onTouchCancel={handle.handleTouchCancel}><span /></button>
      <div className="day-index-toolbar">
        <button className="daylo-icon-button" aria-label="이전 달" disabled={monthKey <= "1000-01"} onClick={() => shiftMonth(-1)}><FiChevronLeft /></button>
        <label>{year}년 {index + 1}월 <FiChevronDown />
          <input type="month" aria-label="연월 선택" min="1000-01" max="9999-12" value={monthKey}
            onChange={e => { if (e.target.value && e.target.validity.valid) setMonthKey(e.target.value); }} />
        </label>
        <button className="daylo-icon-button" aria-label="다음 달" disabled={monthKey >= "9999-12"} onClick={() => shiftMonth(1)}><FiChevronRight /></button>
        <button className="day-index-today" aria-label="오늘로 이동" onClick={() => selectDate(today)}>오늘</button>
        <button className="daylo-icon-button" aria-label="닫기" onClick={dismiss}><FiX /></button>
      </div>
      {query.isError && <p role="alert" className="daylo-error">진행률을 불러오지 못했어요. <button onClick={() => void query.refetch()}>다시 시도</button></p>}
      <div className="day-index-list" ref={list} aria-busy={query.isLoading}>
        {Array.from({ length: new Date(year, index + 1, 0).getDate() }, (_, i) => {
          const date = new Date(year, index, i + 1);
          const key = formatDateKey(date);
          const log = logs.get(key);
          const done = log?.doneCount ?? 0, total = log?.todoCount ?? 0;
          const pages = log?.pages?.length || (total ? 1 : 0);
          const day = weekday.format(date);
          const status = query.data ? `할 일 ${done}/${total} 완료, ${pages}페이지` : "진행률 미확인";
          return <button key={key} className="day-index-row" autoFocus={selectedDate === key}
            aria-pressed={selectedDate === key} aria-current={today === key ? "date" : undefined}
            aria-label={`${index + 1}월 ${i + 1}일 ${day}요일${key === today ? ", 오늘" : ""}, ${status}`}
            onClick={() => selectDate(key)}>
            <time dateTime={key}>{key.slice(-2)}</time>
            <span>{day}</span>
            <MiniRail done={done} total={total} />
            <strong>{query.data ? `${done}/${total}` : "—"}</strong>
            <span>{query.data ? `${pages}페이지` : "—"}</span>
          </button>;
        })}
      </div>
    </section>
  </div>;
}
