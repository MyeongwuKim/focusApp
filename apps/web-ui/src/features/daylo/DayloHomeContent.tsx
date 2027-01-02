import { requestActivityPreference } from "../settings/activityPreference";
import { useNativeFocusPreview } from "./nativeFocusPreview";
import { readTimerDefaults } from "../settings/timerDefaults";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { FiGitBranch, FiCornerUpLeft, FiPlus, FiChevronRight, FiClock, FiEdit2, FiLayers, FiPause, FiPlay, FiSquare, FiTrash2 } from "react-icons/fi";
import { captureAuthSession, isCurrentAuthSession } from "../../api/authSession";
import { setTodoSubtaskDone, movePageTodos, createTodoPage, deleteTodoPage, reorderPageTodos, reorderTodoPages, updateTodoContent, type DailyLogPayload } from "../../api/dailyLogApi";
import { shiftDateKey, parseDateKey } from "../calendar/utils/date";
import { useHorizontalSwipeGesture } from "../../hooks/useHorizontalSwipeGesture";
import { useAppNavigation } from "../../providers/AppNavigationProvider";
import { dailyLogByDateQueryKey, syncExternalDailyLogPayload, useDailyLogQuery } from "../../queries";
import { actionSheet, confirm, toast } from "../../stores";
import { formatDateKey } from "../../utils/holidays";
import { requestDayloHaptic } from "../../utils/nativeBridge";
import { syncNativeFocusLiveActivityFromLog } from "../todo/date-todos/hooks/useDateTodosTaskActions";
import { useDateTodosRouteContext } from "../todo/date-todos/DateTodosRouteProvider";
import { shouldCompletePageTurn } from "../todo/date-todos/utils/pageTurnMotion";
import type { TaskItem } from "../todo/types";
import { BreakdownSheet } from "./BreakdownSheet";
import { Briefing } from "../planning/Briefing";
import { useRecurringDate } from "../planning/useRecurringDate";
import { RepeatPanel } from "../planning/RepeatPanel";
import type { RepeatDraft } from "../planning/repeat";
import { FiFileText, FiEdit3, FiRepeat } from "react-icons/fi";
import { FocusTools } from "../next-action/FocusTools";
import { SuggestNow } from "../next-action/SuggestNow";
import { requestId } from "./requestId";
import { PageManager } from "./PageManager";
import { DayloPageComplete, DayloPageHeading, DayloPageIndicator } from "./DayloPageChrome";
import { DayloMovePreview, DayloMoveTargets } from "./DayloMoveUI";
import { useDayloExecution } from "./useDayloExecution";
import { useTaskMove } from "./useTaskMove";
import { DayloTaskOrder } from "./DayloTaskOrder";
import { DayloTaskRow, DayloPagePreview } from "./DayloTaskRow";
import { isDayloGestureSurface, useDayloFlip } from "./useDayloFlip";
import { nextIncompletePage, projectDayloPages, resolveDayloPage, VIRTUAL_PAGE_ID } from "./pageModel";
import { ElasticRail, SlidingNumber } from "./ElasticRail";

/** 날짜별 전체 집중 상태는 기존 Provider에 유지하고 화면만 현재 페이지의 할 일로 투영한다. */
export function DayloHomeContent({ dateKey, search, isActive }: { dateKey: string; search: string; isActive: boolean }) {
  const context = useDateTodosRouteContext();
  const { items, isItemsHydrating, session } = context;
  const { dailyLogByDateQuery: query } = useDailyLogQuery({ dateKey, activeView: isActive });
  const log = query.data;
  const queryClient = useQueryClient();
  const { goPage } = useAppNavigation();
  const { pages, index, page } = useMemo(() => resolveDayloPage(log, search), [log, search]);
  const pageId = page.id;
  const execution = useDayloExecution(isActive);
  const { flow, timer } = execution;
  const pendingFocus = useNativeFocusPreview(log);
  const focusPreview = timer?.rest || session.active === "rest" ? null : pendingFocus;
  const onFlowPage = flow?.dateKey === dateKey && flow.pageId === pageId;
  const linkedTodoId = new URLSearchParams(search).get("todoId");
  const linkedTodo = linkedTodoId ? log?.todos.find(todo => todo.id === linkedTodoId) : undefined;
  const linkHandledRef = useRef<string | null>(null);
  /** 기존 알림/보관함 링크에서 실제 행을 화면에 드러낸다. 삭제된 ID에 대해 임의의 항목을 선택하지 않는다. */
  useEffect(() => {
    if (!isActive || !linkedTodoId || !linkedTodo || isItemsHydrating || !query.isSuccess) return;
    const key = `${dateKey}:${search}:${linkedTodoId}`;
    if (linkHandledRef.current === key) return;
    let timeout: number | undefined;
    const frame = requestAnimationFrame(() => {
      const row = [...document.querySelectorAll<HTMLElement>("[data-daylo-todo-id]")].find(el => el.dataset.dayloTodoId === linkedTodoId);
      if (!row) return;
      linkHandledRef.current = key;
      row.scrollIntoView({ block: "nearest", behavior: "auto" });
      if (!document.querySelector('[role="dialog"][aria-modal="true"]')) row.focus({ preventScroll: true });
      row.dataset.dayloDeepLinked = "true";
      timeout = window.setTimeout(() => row.removeAttribute("data-daylo-deep-linked"), 1400);
    });
    return () => { cancelAnimationFrame(frame); if (timeout !== undefined) window.clearTimeout(timeout); document.querySelectorAll("[data-daylo-deep-linked]").forEach(row => row.removeAttribute("data-daylo-deep-linked")); };
  }, [dateKey, search, isActive, linkedTodoId, linkedTodo, isItemsHydrating, query.isSuccess]);

  const today = formatDateKey(new Date());
  // 자정 이후에는 오늘이 아닌 실제 집중 날짜의 일지로 잠금화면 조작을 대조한다.
  const timerDate = timer?.dateKey ?? today;
  const { dailyLogByDateQuery: otherDateQuery } = useDailyLogQuery({ dateKey: dateKey !== timerDate ? timerDate : null });
  const otherPreview = useNativeFocusPreview(otherDateQuery.data);
  const todayFocus = otherDateQuery.data?.todos.find(todo => todo.startedAt && !todo.done);
  const otherDateActive = timer ? (timer.dateKey !== dateKey ? timer : null)
    : todayFocus && { dateKey: today, todoId: todayFocus.id, paused: !!todayFocus.pausedAt, title: todayFocus.content, rest: false };
  const otherPaused = otherPreview && otherDateActive?.todoId === otherPreview.todoId ? otherPreview.isPaused : otherDateActive?.paused;
  const selectionRef = useRef({ dateKey, pageId, isActive, search, session: captureAuthSession() });
  useLayoutEffect(() => { selectionRef.current = { dateKey, pageId, isActive, search, session: captureAuthSession() }; }, [dateKey, pageId, isActive, search]);
  function isOriginalRoute(snapshot: typeof selectionRef.current) {
    const current = selectionRef.current;
    return isCurrentAuthSession(snapshot.session) && current.isActive && current.dateKey === snapshot.dateKey && current.search === snapshot.search;
  }
  function navigatePage(nextId: string, todoId?: string) {
    goPage("/date-tasks", { query: { date: dateKey, ...(todoId ? { todoId } : {}), ...(nextId === VIRTUAL_PAGE_ID ? {} : { page: nextId }) }, replace: true });
  }
  const itemMap = useMemo(() => new Map(items.map(item => [item.id, item])), [items]);
  const visibleItems = page.todoIds.flatMap(id => itemMap.get(id) ? [itemMap.get(id)!] : []);
  const completeCount = visibleItems.filter(item => item.status === "done").length;
  const hasData = query.isSuccess || log != null;
  const total = log?.todos.length ?? 0;
  const totalDone = log?.todos.filter(todo => todo.done).length ?? 0;
  const [input, setInput] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [checking, setChecking] = useState<string | null>(null);
  const [error, setError] = useState("");
  const fieldRef = useRef<HTMLInputElement>(null);
  const selectedDate = parseDateKey(dateKey);
  const weekday = selectedDate.toLocaleDateString("ko-KR", { weekday: "long" });
  const dateDescription = selectedDate.toLocaleDateString("ko-KR", { dateStyle: "full" });
  const dateNumber = dateKey.slice(5).replace("-", ".");
  const workingRef = useRef(false);
  const compositionRef = useRef(false);
  function closeComposer() {
    setInput("");
    setEditing(null);
    compositionRef.current = false;
  }
  useEffect(() => { closeComposer(); setError(""); }, [dateKey, pageId]);
  useEffect(() => {
    if (editing && isActive) fieldRef.current?.focus();
  }, [editing, isActive]);

  const dateGesture = useHorizontalSwipeGesture({
    canStart: event => isActive && (isDayloGestureSurface(event) ||
      (event.target instanceof Element && Boolean(event.target.closest(".daylo-date-heading")))),
    onEnd: ({ axis, deltaX, deltaY, velocityX }) => {
      if (axis === "horizontal" && shouldCompletePageTurn(deltaX, velocityX)) shiftDate(deltaX < 0 ? 1 : -1);
      else if (axis === "vertical" && deltaY > 55) openCalendar();
    },
  });
  function shiftDate(days: number) {
    flip.reset();
    goPage("/date-tasks", { query: { date: shiftDateKey(dateKey, days) }, replace: true });
    requestDayloHaptic("selection");
  }
  function openCalendar() { goPage("/calendar", { query: { date: dateKey } }); }
  /** 페이지 mutation 응답은 기존 날짜·월 캐시에 반영한다. 다른 날짜로 이동한 뒤의 응답은 이전 날짜의 캐시만 갱신한다. */
  async function persist(operation: () => Promise<DailyLogPayload>) {
    if (workingRef.current || !query.isSuccess) return null;
    workingRef.current = true;
    setWorking(true);
    setError("");
    const requestSession = captureAuthSession();
    const origin = selectionRef.current;
    try {
      const result = await operation();
      if (!isCurrentAuthSession(requestSession)) return null;
      await syncExternalDailyLogPayload(queryClient, result);
      return isCurrentAuthSession(requestSession) ? result : null;
    } catch {
      if (isCurrentAuthSession(requestSession) && isOriginalRoute(origin)) setError("변경을 저장하지 못했어요. 다시 시도해 주세요.");
      return null;
    } finally {
      workingRef.current = false;
      setWorking(false);
    }
  }
  const [undo, setUndo] = useState<Parameters<typeof movePageTodos>[0] | null>(null);
  useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => setUndo(null), 7000);
    return () => clearTimeout(timer);
  }, [undo]);

  // 새 페이지와 소속 변경은 동일한 revision에서 한 번에 저장한다. 역이동은 원래의 비연속 순서도 복구한다.
  async function transfer(todoIds: string[], target: number, beforeTodoId: string | null) {
    const origin = selectionRef.current;
    if (!log || target < 0 || target > pages.length || !isOriginalRoute(origin)) return false;
    const targetPageId = pages[target]?.id ?? null;
    const result = await persist(() => movePageTodos({
      dateKey, sourcePageId: pageId, targetPageId, todoIds, beforeTodoId, expectedRevision: log.revision ?? 0,
    }));
    if (!isOriginalRoute(origin)) return false;
    if (!result) { void query.refetch(); return false; }
    const destination = result.todos.find(t => t.id === todoIds[0])?.pageId;
    if (!destination) return false;
    setUndo({ dateKey, sourcePageId: destination, targetPageId: pageId, todoIds, expectedRevision: result.revision!,
      targetOrderIds: page.todoIds, removeEmptySource: targetPageId === null });
    navigatePage(destination, todoIds[0]);
    requestDayloHaptic("selection");
    return true;
  }
  async function undoMove() {
    const origin = selectionRef.current;
    if (!undo?.targetPageId || undo.dateKey !== dateKey || undo.sourcePageId !== pageId) return;
    const result = await persist(() => movePageTodos(undo));
    if (!isOriginalRoute(origin)) return;
    if (!result) { void query.refetch(); return; }
    setUndo(null);
    navigatePage(undo.targetPageId, undo.todoIds[0]);
  }
  useRecurringDate(dateKey, isActive);
  const [briefing,setBriefing] = useState(false);
  const [repeating,setRepeating] = useState<RepeatDraft>();
  const [managing, setManaging] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [memoId, setMemoId] = useState<string | null>(null);
  useEffect(() => {
    setManaging(false);
    setSuggesting(false);
    setMemoId(null);
  }, [dateKey, isActive]);
  const canManage = isActive && !execution.pending && query.isSuccess && !isItemsHydrating && !working && !checking && !editing && !managing;
  const flip = useDayloFlip({
    pageIds: pages.map(p => p.id), index, dateKey, active: isActive, onNavigate: navigatePage,
    onPastEnd: canManage ? openManager : undefined,
  });
  const move = useTaskMove({
    stage: flip.stageRef, ids: page.todoIds, index, total: pages.length, onMove: transfer,
    scope: JSON.stringify([dateKey, pageId, isActive, log?.revision, page.todoIds, pages.map(p => p.id)]),
  });
  const selecting = move.group.length > 0;
  const destination = move.drag && move.drag.page !== index ? move.drag : null;
  async function submit(event: FormEvent) {
    event.preventDefault();
    const content = input.trim();
    if (!editing || !content || working || compositionRef.current) return;
    const origin = selectionRef.current;
    const result = await persist(() => updateTodoContent({ dateKey, todoId: editing, content }));
    if (!result) return;
    if (result.todos.some(todo => todo.id === editing && todo.startedAt && !todo.done)) {
      syncNativeFocusLiveActivityFromLog(dateKey, result, editing);
    }
    if (isOriginalRoute(origin)) closeComposer();
  }
  async function createPage() {
    const origin = selectionRef.current;
    const result = await persist(() => createTodoPage({ dateKey }));
    if (!result || !isOriginalRoute(origin)) return;
    const last = projectDayloPages(result).at(-1);
    if (last) navigatePage(last.id);
    requestDayloHaptic("selection");
  }
  const activeFocus = items.find(item => item.status === "in_progress" || item.status === "paused");
  const activePaused = focusPreview && focusPreview.todoId === activeFocus?.id ? focusPreview.isPaused : activeFocus?.status === "paused";
  const occupied = Boolean(timer || activeFocus || otherDateActive || session.active === "rest");
  const canSuggest = dateKey === today && !occupied && !flow && items.some(item => item.status === "todo");
  const currentId = onFlowPage && !flow.paused && !occupied ? flow.currentTodoId : null;

  // 현재 행이 바뀌면 실행 중인 페이지에서만 드러낸다. 다른 페이지 탐색과 이동 모션은 유지한다.
  useEffect(() => {
    if (!isActive || !currentId || isItemsHydrating) return;
    const stage = flip.stageRef.current;
    const frame = requestAnimationFrame(() => {
      stage?.querySelector<HTMLElement>("[data-flow-current]")?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [currentId, isActive, isItemsHydrating, flip.stageRef]);

  /** 사용자가 복귀를 눌렀을 때만 원래 실행 날짜와 페이지를 연다. */
  function returnToFlow() {
    if (!flow) return;
    goPage("/date-tasks", { query: { date: flow.dateKey, page: flow.pageId, todoId: flow.currentTodoId }, replace: true });
  }

  /** 선택 시트가 열려 있는 동안 다른 날짜나 페이지로 이동했으면 이전 페이지를 실행하지 않는다. */
  async function startPageFlow() {
    const origin = selectionRef.current;
    if (!(await requestActivityPreference()) || !isOriginalRoute(origin) || selectionRef.current.pageId !== pageId) return;
    await execution.start(dateKey, pageId, log?.revision ?? 0);
  }

  async function resumeFlow() {
    const origin = selectionRef.current;
    if (await execution.control("RESUME") && !onFlowPage && isOriginalRoute(origin)) returnToFlow();
  }

  async function handleCheck(item: TaskItem) {
    if (checking || working || execution.pending) return;
    flip.cancelAutoFlip();
    setChecking(item.id);
    const before = selectionRef.current;
    try {
      const completeCurrent = currentId === item.id && item.status !== "done";
      if (!(await (completeCurrent ? execution.control("COMPLETE") : context.toggleDayloTaskDone(item.id)))) return;
      requestDayloHaptic("check");
      if (item.status === "done") return;
      const latest = queryClient.getQueryData<DailyLogPayload | null>(dailyLogByDateQueryKey(dateKey));
      if (!latest) return;
      const target = nextIncompletePage(latest, pageId);
      if (!target || selectionRef.current.pageId !== before.pageId || !isOriginalRoute(before)) return;
      flip.scheduleAutoFlip(target);
    } finally {
      setChecking(null);
    }
  }
  const [expanded, setExpanded] = useState<string[]>([]);
  const [breakdownId, setBreakdownId] = useState<string | null>(null);
  const savedBreakdown = useRef<string | null>(null);
  const breakdown = log?.todos.find(todo => todo.id === breakdownId && !todo.done && page.todoIds.includes(todo.id));
  useEffect(() => {
    savedBreakdown.current = null;
    setBreakdownId(null);
    setExpanded([]);
  }, [dateKey, pageId, isActive]);

  // 시트가 닫히고 저장된 하위 항목이 실제 행에 표시된 뒤에만 포커스를 복귀한다.
  useEffect(() => {
    const id = savedBreakdown.current;
    if (!id || breakdownId || isItemsHydrating) return;
    if (!log?.todos.find(todo => todo.id === id)?.subtasks?.length) return;
    savedBreakdown.current = null;
    if (!isActive || document.activeElement !== document.body) return;
    const rows = flip.stageRef.current?.querySelectorAll<HTMLElement>("[data-daylo-todo-id]");
    const row = Array.from(rows ?? []).find(el => el.dataset.dayloTodoId === id);
    row?.querySelector<HTMLElement>(".daylo-subtask-progress")?.focus({ preventScroll: true });
  }, [breakdownId, log, isItemsHydrating, isActive, flip.stageRef]);

  /** 하위 체크는 상위 완료·자동 넘김을 호출하지 않고 원래 날짜와 revision에만 저장한다. */
  async function checkSubtask(todoId: string, subtaskId: string, done: boolean) {
    if (!log || checking || workingRef.current) return;
    const origin = selectionRef.current;
    const result = await persist(() => setTodoSubtaskDone({
      dateKey, todoId, expectedRevision: log.revision ?? 0, subtaskId, done, requestId: requestId(),
    }));
    if (!result && isOriginalRoute(origin)) void query.refetch();
  }
  /** 제목 수정, 세분화, 집중 및 알림, 삭제를 현재 페이지의 실제 할 일로 처리한다. */
  async function rowMenu(item: TaskItem) {
    const origin = selectionRef.current;
    const todo = log?.todos.find(t => t.id === item.id);
    const choice = await actionSheet({
      title: item.label,
      items: [
        ...(item.status === "paused" || item.status === "in_progress"
          ? [{ label: "집중 종료", value: "stopFocus", icon: <FiSquare /> }] : []),
        ...(dateKey <= today && item.status === "todo" ? [{ label: "집중 시작", value: "start", icon: <FiPlay /> }] : []),
        ...(todo && !todo.done && (todo.subtasks?.length ?? 0) < 7
          ? [{ label: "작게 나누기", value: "breakdown", icon: <FiGitBranch /> }] : []),
        ...(!todo?.done ? [{ label: "다음 행동 메모", value: "note", icon: <FiEdit3 /> }] : []),
        { label: "할 일 선택", value: "select", icon: <FiLayers />, startsGroup: true },
        { label: "제목 수정", value: "edit", icon: <FiEdit2 /> },
        { label: "반복 할 일", value: "repeat", icon: <FiRepeat /> },
        { label: "집중·알림 설정", value: "focus", icon: <FiClock /> },
        { label: "원문 보기", value: "source", icon: <FiFileText /> },
        { label: "삭제", value: "delete", icon: <FiTrash2 />, tone: "danger" },
      ],
    });
    if (!isOriginalRoute(origin)) return;
    if (choice === "source") goPage("/memo", { query: { todoId: item.id } });
    else if (choice === "repeat" && todo) setRepeating({
      sourceTodoId:todo.id, content:todo.content, weekdays:[parseDateKey(dateKey).getDay()],
      time:todo.scheduledStartAt ? new Date(todo.scheduledStartAt).toTimeString().slice(0,5) : "",
    });
    else if (choice === "note") setMemoId(item.id);
    else if (choice === "breakdown") setBreakdownId(item.id);
    else if (choice === "select") move.toggle(item.id);
    else if (choice === "edit") {
      setEditing(item.id);
      setInput(item.label);
    } else if (choice === "stopFocus") {
      await execution.stopFocus(dateKey, item.id, log?.revision ?? 0);
    } else if (choice === "start") {
      context.handleDateTaskAction(item.id, "start");
    } else if (choice === "focus") {
      context.handleDateTaskMenuAction(item.id);
    } else if (choice === "delete") {
      const result = await confirm({ title: "이 할 일을 삭제할까요?", buttons: [{ label: "취소", value: "cancel" }, { label: "삭제", value: "delete", tone: "danger" }] });
      if (result === "delete" && isOriginalRoute(origin)) await context.handleDateTaskGestureDelete(item.id);
    }
  }
  /** 대기 중에는 페이지 메뉴에서만 휴식 시간을 고르며 진행 중에는 홈에 종료 동작을 표시한다. */
  async function startRest() {
    const origin = selectionRef.current;
    const preferred = readTimerDefaults().rest;
    const options = [0, 5, 10, 15, 25];
    const durations = preferred ? [preferred, ...options.filter(n => n !== preferred)] : options;
    const value = await actionSheet({
      title: "휴식 시작",
      items: durations.map(minutes => ({
        label: minutes ? `${minutes}분` : "시간 제한 없이",
        description: minutes === preferred ? "기본 시간" : undefined,
        value: String(minutes),
      })),
    });
    if (value !== null && isOriginalRoute(origin)) context.toggleRestSession(Number(value) || null);
  }
  function openManager() {
    if (!canManage || selecting || move.drag || move.busy || flip.settling) return;
    flip.cancelAutoFlip();
    setManaging(true);
  }
  async function reorderPages(pageIds: string[]) {
    const origin = selectionRef.current;
    const result = await persist(() => reorderTodoPages({ dateKey, pageIds }));
    if (!isOriginalRoute(origin)) return;
    if (!result) { setManaging(false); return; }
    // URL에 페이지가 없던 첫 장도 순서를 바꾼 뒤 같은 내용을 가리켜야 한다.
    if (resolveDayloPage(result, search).page.id !== pageId) navigatePage(pageId);
    requestDayloHaptic("selection");
  }
  async function deletePage() {
    setManaging(false);
    const origin = selectionRef.current;
    if (visibleItems.some(item => item.status === "in_progress" || item.status === "paused")) {
      toast.error("집중 중인 할 일을 먼저 종료해 주세요.");
      return;
    }
    const accepted = await confirm({
      title: "페이지를 삭제할까요?",
      message: `${String(index + 1).padStart(2, "0")} 페이지 안의 할 일도 삭제돼요.`,
      buttons: [{ label: "취소", value: "cancel" }, { label: "삭제", value: "delete", tone: "danger" }],
    });
    if (accepted !== "delete" || !isOriginalRoute(origin) || selectionRef.current.pageId !== pageId) return;
    const result = await persist(() => deleteTodoPage({ dateKey, pageId }));
    if (result && isOriginalRoute(origin)) navigatePage(projectDayloPages(result)[Math.max(0, index - 1)]?.id ?? VIRTUAL_PAGE_ID);
  }
  const preview = flip.targetIndex === null ? null : pages[flip.targetIndex];
  return <div className="daylo-home" aria-label="할 일" onPointerDownCapture={flip.cancelAutoFlip} data-daylo-date={dateKey}>
    <header className="daylo-date-header" onTouchStart={dateGesture.handleTouchStart} onTouchMove={dateGesture.handleTouchMove} onTouchEnd={dateGesture.handleTouchEnd} onTouchCancel={dateGesture.handleTouchCancel}>
      <div className="daylo-date-meta">
        <h1><button className="daylo-date-heading" aria-haspopup="dialog" onClick={openCalendar} aria-label={`${dateDescription}${dateKey === today ? ", 오늘" : ""}`}
          aria-keyshortcuts="ArrowLeft ArrowRight ArrowDown"
          onKeyDown={event => {
            if (event.key === "ArrowDown") { event.preventDefault(); openCalendar(); }
            else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              shiftDate(event.key === "ArrowLeft" ? -1 : 1);
            }
          }}>
          <time dateTime={dateKey}><SlidingNumber value={dateNumber} order={selectedDate.getTime()} date /></time>
          <span className="daylo-date-sub">{weekday}{dateKey === today && " · 오늘"}</span>
        </button></h1>
        {dateKey !== today && <button className="daylo-back-today" aria-label="오늘로 돌아가기"
          onClick={() => goPage("/date-tasks", { query: { date: today }, replace: true })}>
          <FiCornerUpLeft aria-hidden="true" />
        </button>}
      </div>
      <ElasticRail key={dateKey} done={totalDone} total={total} known={hasData} />
    </header>
    {linkedTodoId && query.isSuccess && !linkedTodo && <p className="daylo-link-missing" role="status">이 할 일은 삭제되었거나 날짜에 없어요.</p>}
    {activeFocus && !page.todoIds.includes(activeFocus.id) && <button className="daylo-focus-link" onClick={() => { const target = pages.findIndex(p => p.todoIds.includes(activeFocus.id)); flip.flipTo(target); }}><FiClock /> {activePaused ? "일시정지" : "집중 중"} · {activeFocus.label} <FiChevronRight /></button>}
    {otherDateActive && <button className="daylo-focus-link" onClick={() => goPage("/date-tasks", {
      query: { date: otherDateActive.dateKey, ...(otherDateActive.todoId ? {todoId:otherDateActive.todoId} : {}) }, replace: true,
    })}><FiClock /> {otherDateActive.rest ? "휴식 중" : otherPaused ? "일시정지" : "집중 중"}
      {otherDateActive.title && ` · ${otherDateActive.title}`} <FiChevronRight /></button>}
    {flow && !occupied && (flow.paused || !onFlowPage) && (
      <button className="daylo-focus-link" disabled={execution.pending}
        onClick={flow.paused ? resumeFlow : returnToFlow}>
        <FiPlay aria-hidden />{flow.paused ? "페이지 실행 이어가기" : "실행 중인 페이지로 돌아가기"}<FiChevronRight aria-hidden />
      </button>
    )}
    {session.active === "rest" && <button className="daylo-focus-link" onClick={() => context.toggleRestSession()}><FiPause /> 휴식 중 · {session.restMinutes}분 <span>종료</span></button>}
    <div className="daylo-page-stage" data-edge={move.drag && !destination && index + move.drag.edge >= 0 ? move.drag.edge : 0} data-depth={Math.min(2, pages.length - 1)} ref={flip.stageRef} style={flip.style} data-settling={flip.settling} onTouchStartCapture={selecting ? undefined : flip.gesture.handleTouchStart} onTouchMoveCapture={flip.gesture.handleTouchMove} onTouchEndCapture={flip.gesture.handleTouchEnd} onTouchCancelCapture={flip.gesture.handleTouchCancel}>
      {flip.pastEnd && <div className="daylo-page-add-hint" aria-hidden="true"><FiPlus size={22} />새 페이지</div>}
      {preview && preview.id !== pageId && <DayloPagePreview number={flip.targetIndex! + 1} items={preview.todoIds.flatMap(id => itemMap.get(id) ? [itemMap.get(id)!] : [])} />}

      {destination && <DayloMovePreview number={destination.page+1} direction={destination.direction} beforeId={destination.before}
        items={(pages[destination.page]?.todoIds ?? []).flatMap(id => itemMap.get(id) ? [itemMap.get(id)!] : [])} />}
      <section className="daylo-page daylo-current-page" data-moving={!!move.drag} data-daylo-page-id={pageId === VIRTUAL_PAGE_ID ? undefined : pageId}>
        <DayloPageHeading number={index + 1} done={completeCount} total={visibleItems.length} known={hasData && !isItemsHydrating}
          onMenu={!selecting && (canManage || managing) ? openManager : undefined} />
        <div className="daylo-task-list" data-daylo-task-list>
          {(query.isLoading || isItemsHydrating) && !visibleItems.length ? <p role="status" className="daylo-state">할 일을 불러오는 중…</p> : query.isError ? <div className="daylo-state"><p>할 일을 불러오지 못했어요.</p><button className="daylo-text-button" onClick={() => void query.refetch()}>다시 시도</button></div> : !visibleItems.length ? (
            <div className="daylo-empty">
              <h2>아직 할 일이 없어요</h2>
              <p>오른쪽 아래 메뉴에서<br />Thinking Space를 열어 보세요.</p>
            </div>
          ) : (
            <DayloTaskOrder key={JSON.stringify([dateKey,pageId,isActive])} ids={page.todoIds}
              move={move} label={itemMap.get(move.drag?.id ?? "")?.label ?? ""}
              onStart={() => { flip.gesture.reset(); flip.cancelAutoFlip(); }}
              onSave={todoIds => persist(() => reorderPageTodos({ dateKey, pageId, todoIds }))}>
              {id => {
                const item = itemMap.get(id);
                if (!item) return null;
                return <DayloTaskRow key={id} item={item} todo={log?.todos.find(todo => todo.id === id)}
                  focusPreview={focusPreview?.todoId === id ? focusPreview : null}
                  disabled={Boolean(checking) || working || execution.pending || focusPreview?.todoId === id}
                  selected={selecting ? move.group.includes(id) : undefined} onSelect={() => move.toggle(id)}
                  sortable={isActive && !editing && !flip.settling && !isItemsHydrating && visibleItems.length === page.todoIds.length}
                  canFocus={dateKey <= today && item.status !== "overdue"}
                  expanded={expanded.includes(id)}
                  onExpand={() => setExpanded(ids => ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id])}
                  onBreakdown={() => setBreakdownId(id)}
                  onSubtask={(subtaskId, done) => void checkSubtask(id, subtaskId, done)}
                  onSkip={currentId === id ? () => void execution.control("SKIP") : undefined}
                  onCheck={() => void handleCheck(item)}
                  onFocus={() => context.handleDateTaskAction(id, item.status === "in_progress" ? "pause" : item.status === "paused" ? "resume" : "start")}
                  onMenu={() => void rowMenu(item)} />;
              }}
            </DayloTaskOrder>
          )}

        </div>
        {!editing && visibleItems.length > 0 && completeCount === visibleItems.length && <DayloPageComplete />}
        {!editing && !selecting && <FocusTools dateKey={dateKey}
          activeId={activeFocus?.id} repeatId={memoId} closeRepeat={() => setMemoId(null)} />}
        {editing && (
          <form className="daylo-composer" onSubmit={submit}>
            <FiEdit2 aria-hidden="true" />
            <input
              ref={fieldRef}
              placeholder="할 일 제목 수정"
              aria-label="할 일 제목 수정"
              value={input}
              disabled={!query.isSuccess}
              readOnly={working}
              onChange={event => setInput(event.target.value)}
              onCompositionStart={() => { compositionRef.current = true; }}
              onCompositionEnd={() => { compositionRef.current = false; }}
              onKeyDown={event => {
                if (event.key === "Escape" && !working && !event.nativeEvent.isComposing) closeComposer();
                if (event.key === "Enter" && (compositionRef.current || event.nativeEvent.isComposing)) event.preventDefault();
              }}
              maxLength={160}
            />
            {input.trim() && <button className="daylo-text-button" disabled={working || !query.isSuccess} type="submit">저장</button>}
            <button type="button" className="daylo-text-button" disabled={working} onClick={closeComposer}>취소</button>
          </form>
        )}
        {error && <p role="alert" className="daylo-error">{error}</p>}
      </section>
    </div>
    {selecting ? <DayloMoveTargets count={move.group.length} total={pages.length} index={index}
      hover={move.drag?.button ?? destination?.page ?? null} dragging={!!move.drag} disabled={working || move.busy}
      onMove={target => void move.send(move.selected,target,null)} onCancel={move.clear} /> :
    <DayloPageIndicator target={flip.targetIndex} progress={flip.progress} ids={pages.map(p => p.id)} index={index} disabled={flip.settling} onSelect={flip.flipTo} />}
    {breakdown && isActive && <BreakdownSheet key={JSON.stringify([dateKey, breakdown.id, breakdown.content])}
      dateKey={dateKey} revision={log?.revision ?? 0} todo={breakdown}
      onClose={() => setBreakdownId(null)}
      onSaved={() => {
        savedBreakdown.current = breakdown.id;
        setExpanded(ids => ids.includes(breakdown.id) ? ids : [...ids, breakdown.id]);
        setBreakdownId(null);
      }}
    />}
    {suggesting && canSuggest && log && isActive && <SuggestNow today={today}
      todos={log.todos.filter(todo => itemMap.get(todo.id)?.status === "todo")}
      close={() => setSuggesting(false)}
      start={id => {
        const target = pages.find(p => p.todoIds.includes(id));
        if (!target || itemMap.get(id)?.status !== "todo" || !isOriginalRoute(selectionRef.current)) return;
        setSuggesting(false);
        if (target.id !== pageId) navigatePage(target.id, id);
        context.handleDateTaskAction(id, "start");
      }} />}
    {repeating && isActive && <RepeatPanel initial={repeating} date={dateKey} close={()=>setRepeating(undefined)} />}
    {briefing && isActive && dateKey === today && <Briefing today={today} todos={log?.todos ?? []} close={()=>setBriefing(false)} />}
    {managing && isActive && <PageManager
      pages={pages.map(p => ({ id: p.id, todos: p.todoIds.flatMap(id => {
        const item = itemMap.get(id);
        return item ? [{ id, label: item.label, done: item.status === "done" }] : [];
      }) }))}
      currentId={pageId} busy={working || execution.pending} restMinutes={session.restMinutes ?? 0}
      flow={{
        active: !!flow,
        canStart: !occupied && pageId !== VIRTUAL_PAGE_ID && completeCount < visibleItems.length,
        onOpen: () => {
          setManaging(false);
          if (flow) returnToFlow();
          else void startPageFlow();
        },
        onStop: () => { setManaging(false); void execution.control("STOP"); },
      }}
      onClose={() => setManaging(false)}
      onSelect={id => { setManaging(false); flip.flipTo(pages.findIndex(p => p.id === id)); }}
      onCreate={() => { setManaging(false); void createPage(); }}
      onReorder={ids => void reorderPages(ids)}
      onDelete={pageId !== VIRTUAL_PAGE_ID ? deletePage : undefined}
      onBrief={dateKey === today ? ()=>{setManaging(false);setBriefing(true);} : undefined}
      onSuggest={canSuggest ? () => { setManaging(false); setSuggesting(true); } : undefined}
      onRest={session.active === null && dateKey === today ? () => { setManaging(false); void startRest(); } : undefined}
    />}
    {!selecting && undo && undo.dateKey === dateKey && undo.sourcePageId === pageId && undo.expectedRevision === log?.revision &&
      <div className="daylo-move-undo" role="status">{undo.todoIds.length}개 옮겼어요
        <button disabled={working || !!checking} onClick={() => void undoMove()}>실행 취소</button>
      </div>}
  </div>;
}
