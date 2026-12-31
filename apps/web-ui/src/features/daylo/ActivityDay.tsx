import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { FiArrowRight, FiCheck, FiChevronRight } from "react-icons/fi";
import { ThoughtSuggestion } from "./ThoughtSuggestion";
import { PlanPage } from "./PlanPage";
import { pageTurnStyle } from "./useDayloFlip";
import { resolvePageTurnDurationMs } from "../todo/date-todos/utils/pageTurnMotion";
import { requestDayloHaptic } from "../../utils/nativeBridge";
import { useDailyLogQuery } from "../../queries/daily-log/queries";
import { useAppNavigation } from "../../providers/AppNavigationProvider";
import { formatDateKey } from "../../utils/holidays";
import { formatDateLabel, parseDateKey } from "../calendar/utils/date";
import { dailyFocusSeconds } from "../stats/useStatsMetrics";
import { CarryForm } from "./CarryForm";
import { useActivityDetail } from "./useActivityDetail";

type Props = { dateKey: string; openMonth: () => void };
const weekday = new Intl.DateTimeFormat("ko-KR", { weekday: "long" });

type Plan = Pick<ComponentProps<typeof PlanPage>, "todos" | "suggestions"> & { revision: number };

/** 저장 성공 후에만 미리보기의 종이를 홈 Flip과 같은 축으로 넘긴다. */
async function finishPlan(page: HTMLElement | null) {
  requestDayloHaptic("selection");
  if (!page?.isConnected || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const duration = resolvePageTurnDurationMs(1);
  page.classList.add("daylo-current-page");
  page.getBoundingClientRect();
  for (const [key, value] of Object.entries(pageTurnStyle(1, -1, duration))) {
    page.style.setProperty(key, String(value));
  }
  await new Promise(resolve => window.setTimeout(resolve, duration + 20));
}

function ActivityRail({ done, total }: { done: number; total: number }) {
  const ratio = total ? done / total : 0;
  const slots = total ? Math.ceil(Math.min(10, total) * (total - done) / total) : 0;
  return <div className="activity-rail" aria-hidden="true">
    <strong style={{ width: ratio * 100 + "%" }}>
      {ratio >= .3 && <><FiCheck />{done}/{total}</>}
    </strong>
    <div style={{ left: ratio * 100 + "%" }}>
      {Array.from({ length: slots }, (_, i) => <i key={i} />)}
    </div>
  </div>;
}

/** 선택일의 현재 완료율은 날짜 로그로 계산하고, 월별 활동의 실제 완료 이벤트와 구분한다. */
export function ActivityDay({ dateKey, openMonth }: Props) {
  const { goPage } = useAppNavigation();
  const { dailyLogByDateQuery: log } = useDailyLogQuery({ dateKey, activeView: true });
  const { scope, thoughtActionId, recap, history, generate, carry, undo, pending, processing, success, addedPlan, error } = useActivityDetail(
    dateKey, log.isPending ? null : log.data?.revision ?? 0,
  );
  const [plan, setPlan] = useState<Plan | null>(null);
  const [flipping, setFlipping] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  // 아래 스택에 남아 있는 행에서 상세 날짜까지 실제 위치 차이만큼 이동한다.
  useLayoutEffect(() => {
    const source = document.querySelector(`[data-log-date="${dateKey}"] time`);
    const target = root.current?.querySelector<HTMLElement>(".activity-date time");
    if (!source || !target?.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const from = source.getBoundingClientRect();
    const to = target.getBoundingClientRect();
    if (!to.height || !from.height) return;
    const transition = target.animate([
      { transform: `translate(${from.left - to.left}px,${from.top - to.top}px) scale(${from.height / to.height})` },
      { transform: "none" },
    ], { duration: 340, easing: "cubic-bezier(.2,.8,.2,1)" });
    return () => transition.cancel();
  }, [dateKey]);
  const [now] = useState(() => Date.now());
  const today = dateKey === formatDateKey(new Date(now));
  const date = parseDateKey(dateKey);
  const todos = log.data?.todos ?? [];
  const done = todos.filter(todo => todo.done).length;
  const pages = log.data?.pages ?? [];
  const completed = pages.filter(p => p.todoCount > 0 && p.doneCount === p.todoCount).length;
  const focus = Math.floor(dailyFocusSeconds(todos, date, today, now, log.data?.stoppedFocusSeconds) / 60);
  const rest = Math.max(0, log.data?.restAccumulatedSeconds ?? 0);
  const canGenerate = recap.isSuccess && (!recap.data || recap.data.stale);

  const reflection = recap.data?.stale ? null : recap.data?.reflection;
  const alreadyAdded = history.data?.some(row => !row.undone && row.thoughtSuggestionId === reflection?.id);
  const split = new Set(history.data?.flatMap(row => row.undone ? [] : row.sourceTodoIds ?? []));
  const remaining = todos.filter(todo => !split.has(todo.id));
  const eligible = remaining.filter(todo => !todo.done && !todo.startedAt && !todo.pausedAt);
  const suggestions = recap.data?.stale ? [] : (recap.data?.suggestions ?? [])
    .filter(item => eligible.some(todo => todo.id === item.todoId));
  const sources = eligible.filter(todo => suggestions.some(item => item.todoId === todo.id));
  const closePlan = () => { if (!pending && !flipping) setPlan(null); };
  return <div ref={root}>
    <button className="activity-date" aria-label={formatDateLabel(dateKey) + " 날짜별 활동 보기"} onClick={openMonth}>
      <time dateTime={dateKey}>{dateKey.slice(5).replace("-", ".")}</time>
      <span>{weekday.format(date)}{today && " · 오늘"}</span>
    </button>
    <dl className="activity-metrics" data-rest={rest > 0 || undefined}>
      <div><dt>완료</dt><dd>{log.isSuccess ? done + "/" + todos.length : "—"}</dd></div>
      <div><dt>집중</dt><dd>{log.isSuccess ? focus + "분" : "—"}</dd></div>
      <div><dt>페이지</dt><dd>{log.isSuccess ? completed + "/" + pages.length : "—"}</dd></div>
      {rest > 0 && <div><dt>휴식</dt><dd>{rest < 60 ? "1분 미만" : Math.floor(rest / 60) + "분"}</dd></div>}
    </dl>
    <ActivityRail done={done} total={todos.length} />
    <section className="activity-recap">
      <div className="recap-heading"><svg width="30" height="30" viewBox="0 0 22 22" fill="currentColor" aria-hidden="true">
        {[0,90,180,270].map(angle => <path key={angle} transform={`rotate(${angle} 11 11)`} d="M10 10H6a4.5 4.5 0 1 1 4-4Z" />)}
      </svg>
      <h2>하루 회고</h2></div>
      {recap.isLoading && <p role="status">회고를 불러오는 중…</p>}
      {recap.isError && <p role="alert">회고를 불러오지 못했어요. <button className="daylo-text-button" onClick={() => void recap.refetch()}>다시 시도</button></p>}
      {recap.data && <p className="daylo-summary" aria-live="polite">{recap.data.summary}</p>}
      {recap.data?.stale && <p className="daylo-recap-stale">회고를 만든 뒤 기록이 바뀌었어요.</p>}
      {sources.length > 0 && <section className="next-suggestion">
        <h3>{today ? "내일의 제안" : "다음 날의 제안"}</h3>
        <p>{sources.length > 1
          ? `남은 할 일 ${sources.length}개를 작은 단계로 나눠 보세요.`
          : `‘${sources[0].content}’ 작업은 ‘${suggestions[0].title}’부터 시작해 보세요.`}</p>
        <button className="daylo-text-button" disabled={pending || !history.isSuccess || log.isFetching}
          onClick={() => setPlan({todos:eligible, suggestions, revision:log.data?.revision ?? 0})}>
          추천 할 일 보기 <FiArrowRight aria-hidden="true" />
        </button>
      </section>}
      {scope && reflection && !alreadyAdded && <ThoughtSuggestion key={reflection.id}
        scope={scope} reflection={reflection} dateKey={dateKey} today={today}
        disabled={pending || !recap.isSuccess || recap.isFetching || !history.isSuccess || history.isFetching || !log.isSuccess || log.isFetching}
        onAdd={selection => carry(selection, log.data?.revision ?? 0, () => {
          root.current?.querySelector<HTMLElement>(".carry-receipts")?.scrollIntoView({ block: "nearest" });
        })} />}
      {thoughtActionId && processing === "carry" && <p role="status">할 일에 추가하는 중…</p>}
      {thoughtActionId && error === "carry" && <p role="alert">추가 결과를 확인하지 못했어요. 추가·이월 내역과 다음 날 할 일을 확인해 주세요.</p>}
      {canGenerate && <>
        <details>
          <summary>AI에 보내는 기록 확인</summary>
          <p>선택한 날의 정리한 생각 원문, 할 일 제목과 완료 여부, 확정된 집중 시간, 완료 페이지 수와 이월 건수를 OpenAI에 보내요. 미정리 생각과 다음 행동 메모는 제외해요. 첫 행동을 제안할 때는 이전 30일 동안 하고 싶다고 쓴 문구도 일부 보내요.</p>
        </details>
        <button className="daylo-primary-button" disabled={pending || recap.isFetching} onClick={generate}>
          {processing === "generate" ? "생성 중…" : recap.data ? "다시 생성" : "회고 만들기"}
        </button>
      </>}
      {error === "generate" && <p role="alert">회고를 만들지 못했어요. 기록이 있는지 확인하고 다시 시도해 주세요.</p>}
    </section>
    <button className="activity-thought-link" onClick={() => goPage("/memo", { query: { date: dateKey } })}>
      이날 쓴 생각 보기 <FiChevronRight aria-hidden="true" size={18} />
    </button>
    {log.isLoading && <p role="status">할 일을 불러오는 중…</p>}
    {log.isError && <p role="alert">할 일을 불러오지 못했어요. <button className="daylo-text-button" onClick={() => void log.refetch()}>다시 시도</button></p>}
    {log.isSuccess && <CarryForm error={!thoughtActionId && error === "carry"} key={log.data?.revision} dateKey={dateKey} todos={todos} splitIds={split}
      disabled={pending || log.isFetching || !history.isSuccess} onCarry={selection => carry(selection, log.data?.revision ?? 0)} />}
    {!thoughtActionId && processing === "carry" && <p role="status">이월하는 중…</p>}
    {success === "carry" && <p role="status">{thoughtActionId || addedPlan ? "선택한 할 일을 다음 날에 추가했어요." : "선택한 할 일을 이월했어요."}</p>}
    {!thoughtActionId && error === "carry" && <p role="alert">이월 결과를 확인하지 못했어요. 이월 내역과 할 일을 확인해 주세요.</p>}
    {history.isError && <p role="alert">이월 내역을 불러오지 못했어요. <button className="daylo-text-button" onClick={() => void history.refetch()}>다시 시도</button></p>}
    {!!history.data?.length && <section className="carry-receipts">
      <h3>추가·이월 내역</h3>
      {history.data.map(receipt => <div className="daylo-carry-history" key={receipt.id}>
        <div className="daylo-detail-row">
          <button className="daylo-text-button" disabled={receipt.undone}
            onClick={() => goPage("/date-tasks", { query: { date: receipt.targetDateKey, page: receipt.targetPageId }, replace: true })}>
            {receipt.targetDateKey} · {receipt.thoughtSuggestionId
              ? (receipt.undone ? "추가 취소됨" : "지난 생각에서 추가")
              : receipt.undone ? "이월 취소됨" : receipt.sourceTodoIds?.length ? "계획 추가" : "이월"}
          </button>
          {receipt.canUndo && !receipt.undone &&
            <button className="daylo-text-button" disabled={pending || history.isFetching}
              onClick={() => undo(receipt)}>실행 취소</button>}
        </div>
        <p>{receipt.titles.join(" · ")}</p>
        {!receipt.undone && todos.filter(todo => receipt.sourceTodoIds?.includes(todo.id)).map(todo =>
          <small key={todo.id}>{todo.content} · 세분화됨</small>)}
        {!receipt.undone && !receipt.canUndo && <small>기록이 변경되어 되돌릴 수 없어요.</small>}
      </div>)}
    </section>}
    {processing === "undo" && <p role="status">되돌리는 중…</p>}
    {success === "undo" && <p role="status">{thoughtActionId ? "추가한 할 일을 취소했어요." : "이월을 취소했어요."}</p>}
    {error === "undo" && <p role="alert">취소 결과를 확인하지 못했어요. 추가·이월 내역을 확인해 주세요.</p>}
    <button className="daylo-text-button activity-home-link" onClick={() => goPage("/date-tasks", {query:{date:dateKey}, replace:true})}>할 일 페이지 열기</button>
    {plan && <PlanPage {...plan} dateKey={dateKey} disabled={pending || flipping} error={!thoughtActionId && error === "carry"}
      onClose={closePlan} onCarry={selection => carry(selection, plan.revision, async () => {
        setFlipping(true);
        await finishPlan(root.current?.querySelector<HTMLElement>("[data-plan-preview]") ?? null);
        setFlipping(false);
        setPlan(null);
        root.current?.querySelector<HTMLElement>(".carry-receipts")?.scrollIntoView({block:"nearest"});
      })} />}
  </div>;
}
