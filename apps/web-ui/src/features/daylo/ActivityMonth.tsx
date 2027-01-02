import { MonthReview } from "../planning/MonthReview";
import { editions } from "./replay/story";
import { Replay } from "./replay/Replay";
import { useDateListMotion } from "./useDateListMotion";
import { useQuery } from "@tanstack/react-query";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { FiChevronLeft, FiChevronRight } from "react-icons/fi";
import { fetchActivityDates, fetchRecapDates } from "../../api/activityApi";
import { useThoughtScope } from "../../queries/thought/queries";
import { formatDateKey } from "../../utils/holidays";
import { parseDateKey } from "../calendar/utils/date";
import { useDailyLogQuery } from "../../queries/daily-log/queries";
import { dailyFocusSeconds } from "../stats/useStatsMetrics";
import { SlidingNumber } from "./ElasticRail";
import { WeekReview } from "../next-action/WeekReview";

const weekday = new Intl.DateTimeFormat("ko-KR", { weekday: "short" });
const fullDate = new Intl.DateTimeFormat("ko-KR", { dateStyle: "full" });

function LogRail({ done, total }: { done: number; total: number }) {
  const ratio = total ? done / total : 0;
  const slots = total ? Math.ceil(Math.min(8, total) * (total - done) / total) : 0;
  return <span className="daylo-rail" aria-hidden="true">
    <span className="daylo-rail-fill" style={{ width: ratio * 100 + "%" }} />
    <span className="daylo-rail-pending" style={{ left: ratio * 100 + "%" }}>
      {Array.from({ length: slots }, (_, i) => <i key={i} />)}
    </span>
  </span>;
}

/** 그래프는 한 달 전체를 유지하고 합계와 목록은 오늘까지의 기록만 사용한다. */
export function ActivityMonth({ date, today, initialTop, select }: {
  date: string; today: string; initialTop: number; select: (date: string, top: number) => void;
}) {
  const scope = useThoughtScope();
  const [params] = useSearchParams();
  const detail = params.get("detail");
  const list = useRef<HTMLDivElement>(null);
  const topOnMount = useRef(initialTop);
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = topOnMount.current;
  }, []);
  const selected = useRef<HTMLButtonElement | null>(null);
  const [replay, setReplay] = useState(false);
  const [monthly,setMonthly] = useState(false);
  const [weekly, setWeekly] = useState(false);
  const [month, setMonth] = useState(() => parseDateKey(date));
  const year = month.getFullYear(), m = month.getMonth();
  const start = useMemo(() => new Date(year, m, 1), [year, m]);
  const end = useMemo(() => new Date(year, m + 1, 0), [year, m]);
  const monthKey = formatDateKey(start).slice(0, 7);
  useDateListMotion(list, monthKey);
  const [now] = useState(() => Date.now());
  const { monthlyLogsQuery } = useDailyLogQuery({ monthKeys: [monthKey] });
  const metrics = monthlyLogsQuery.dailyLogQueries[0];
  const activity = useQuery({
    queryKey: ["daylo-activity", scope, "dates", monthKey],
    queryFn: ({ signal }) => fetchActivityDates(monthKey, signal),
    enabled: !!scope, staleTime: 0, meta: { skipGlobalErrorToast: true },
  });
  const recap = useQuery({
    queryKey: ["daylo-activity", scope, "recaps", monthKey],
    queryFn: ({ signal }) => fetchRecapDates(monthKey, signal),
    enabled: !!scope && !detail, staleTime: 0, meta: { skipGlobalErrorToast: true },
  });
  useLayoutEffect(() => {
    if (!detail && selected.current) {
      selected.current.focus({ preventScroll: true });
      selected.current = null;
    }
  }, [detail]);

  // 현지 달력의 날짜를 생성해 일광절약시간 전환일에도 행이 중복되지 않게 한다.
  const logs = new Map(metrics.data?.map(log => [log.dateKey, log]));
  const days = Array.from({ length: end.getDate() }, (_, index) => {
    const day = new Date(year, m, index + 1);
    const key = formatDateKey(day);
    const log = logs.get(key);
    const todos = log?.todos ?? [];
    const done = todos.filter(todo => todo.done).length;
    const seconds = dailyFocusSeconds(todos, day, key === today, now, log?.stoppedFocusSeconds);
    return { key, done, incomplete: todos.length - done, seconds, focusMin: Math.floor(seconds / 60),
      rested: !!(log?.restAccumulatedSeconds || log?.restStartedAt) };
  });
  const rows = days.filter(day => day.key <= today).reverse();
  const done = rows.reduce((sum, day) => sum + day.done, 0);
  const total = rows.reduce((sum, day) => sum + day.done + day.incomplete, 0);
  const focus = Math.floor(rows.reduce((sum, day) => sum + day.seconds, 0) / 60);
  const known = metrics.isSuccess;
  const dates = new Set(activity.data);
  const recaps = new Set(recap.data);
  const order = start.getTime();
  return <>
    <div className="log-heading">
      <h2 aria-label={year + "년 " + (m + 1) + "월"} aria-live="polite">
        <small>{year}</small>
        <SlidingNumber date value={String(m + 1)} order={order} />월
      </h2>
      {rows.length > 0 && <button type="button" className="replay-open" aria-label="Daylo Replay"
        aria-haspopup="dialog" data-theme-name={editions.month}
        onClick={() => setReplay(true)}>
        <span className="replay-badge" key={monthKey}>
          <span className="replay-play" aria-hidden="true" />
          <span><span className="replay-brand">Daylo </span>Replay</span>
        </span>
      </button>}
      <button aria-label="이전 달" disabled={year === 1000 && m === 0} onClick={() => setMonth(new Date(year, m - 1, 1))}><FiChevronLeft /></button>
      <button aria-label="다음 달" disabled={year === 9999 && m === 11} onClick={() => setMonth(new Date(year, m + 1, 1))}><FiChevronRight /></button>
    </div>
    {replay && rows.length > 0 && <Replay anchor={rows[0].key} today={today} close={() => setReplay(false)} />}
    <dl className="log-totals" aria-busy={metrics.isFetching}>
      <div><dt>완료한 할 일</dt><dd><SlidingNumber value={known ? String(done) : "—"} order={order} />/{known ? total : "—"}</dd></div>
      <div><dt>집중 시간</dt><dd><SlidingNumber value={known ? String(focus) : "—"} order={order} />분</dd></div>
    </dl>
    <div className="log-chart" aria-hidden="true">
      {days.map(day => <span key={day.key}>
        <i style={{height: known && day.key <= today && day.done ? 100 * day.done / (day.done + day.incomplete) + "%" : 0}} />
      </span>)}
    </div>
    <div className="log-scale" aria-hidden="true"><span>01</span><span>10</span><span>20</span><span>{end.getDate()}</span></div>
    <div className="log-label"><h3>일별 기록</h3>
      {monthKey === today.slice(0,7) && <button className="daylo-text-button" aria-haspopup="dialog" onClick={() => setWeekly(true)}>주간 회고</button>}
      {rows.length>0 && <button className="daylo-text-button" aria-haspopup="dialog" disabled={!known} onClick={()=>setMonthly(true)}>월간 회고</button>}
    </div>
    {monthly && rows.length>0 && metrics.data && <MonthReview month={monthKey} rows={rows} logs={metrics.data} dates={activity.data} close={()=>setMonthly(false)} />}
    {weekly && <WeekReview today={today} close={() => setWeekly(false)} />}
    {(metrics.isError || activity.isError || recap.isError) && <p className="log-error" role="alert">일부 기록을 불러오지 못했어요.</p>}
    <div className="log-rows" key={monthKey} ref={list} data-month-scroll>
      {!rows.length && <p className="daylo-state">아직 기록이 없어요.</p>}
      {rows.map(day => {
        const when = parseDateKey(day.key);
        const count = day.done + day.incomplete;
        const hasRecap = recaps.has(day.key);
        const active = count || day.seconds || day.rested || hasRecap || dates.has(day.key);
        return <button key={day.key} data-log-date={day.key} data-empty={!active}
          onClick={event => { selected.current = event.currentTarget; select(day.key, list.current?.scrollTop ?? 0); }}>
          <span className="log-date"><time dateTime={day.key} aria-label={fullDate.format(when)}>{day.key.slice(-2)}</time>
            <span aria-hidden="true">{weekday.format(when)}</span></span>
          <span className="log-measure">
            <LogRail done={known ? day.done : 0} total={known ? count : 0} />
            <span>{known && active ? "집중 " + day.focusMin + "분" : "—"}</span>
          </span>
          <span className="log-count">{known && active ? day.done + "/" + count : "—"}</span>
          <span>{hasRecap && <span role="img" aria-label="하루 회고" data-recap>✦</span>}</span>
          <FiChevronRight aria-hidden="true" />
        </button>;
      })}
    </div>
  </>;
}
