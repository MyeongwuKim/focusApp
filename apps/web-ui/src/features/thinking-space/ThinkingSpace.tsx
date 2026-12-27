import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { LuSparkles } from "react-icons/lu";
import { OfflineThoughtStatus } from "./OfflineThoughtStatus";
import { SchedulePanel } from "../planning/SchedulePanel";
import { toast } from "../../stores";
import { FiArrowLeft, FiCalendar, FiX } from "react-icons/fi";
import type { ThoughtChoice, ThoughtRecord } from "../../api/thoughtApi";
import { reconcileThoughtQueries } from "../../queries/thought/queries";
import { useAppNavigation } from "../../providers/AppNavigationProvider";
import { requestDayloHaptic } from "../../utils/nativeBridge";
import { captureSourcePoints, prepareThoughtFlow, runThoughtFlow } from "./thoughtFlow";
import { showThoughtFlowNotice } from "./thoughtFlowNotice";
import { isThoughtSessionCurrent, type ThoughtSession } from "./thoughtDraft";
import { isAiFailure, useThinkingDraft } from "./useThinkingDraft";
import { ThinkingSheet } from "./ThinkingSheet";
import { ManualTaskEditor } from "./ManualTaskEditor";
import { AnimatedExample } from "./AnimatedExample";
import { InferredSuggestions } from "./InferredSuggestions";
import { BulkPlanning, PlanningControls } from "./PlanningControls";
import { exceedsDateLimit, planLabel } from "./thoughtPlanning";
import { OrganizeButton } from "./OrganizeButton";
import { ThoughtInputTools } from "../capture/ThoughtInputTools";
import "./thinkingSpace.css";

const MAX_LENGTH = 8000;
const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

function formatTargetDate(dateKey: string) {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", weekday: "short" })
    .format(new Date(year, month - 1, day));
}

type ReviewControls = {
  choices: (ThoughtChoice | null)[];
  active: number | null;
  onOpen: (index: number, trigger: HTMLButtonElement) => void;
  isBusy: boolean;
};

/** 원문 인덱스를 변경하지 않고 AI가 실제로 반환한 범위만 강조한다. */
function SourceMirror({ record, mirrorRef, controls, editorRef }: {
  record: ThoughtRecord;
  mirrorRef: React.RefObject<HTMLDivElement | null>;
  editorRef: React.RefObject<HTMLTextAreaElement | null>;
  controls?: ReviewControls;
}) {
  const text = record.sourceText;
  const segments = record.results.map((result,index) => ({result,index}))
    .filter(({result}) => result.start >= 0 && result.end > result.start && result.end <= text.length && result.status === (record.state === "review" ? "proposed" : "created"))
    .sort((a,b) => a.result.start - b.result.start);
  let cursor = 0;
  const pieces: React.ReactNode[] = [];
  for (const [position, {result,index}] of segments.entries()) {
    if (result.start < cursor) continue;
    pieces.push(<span key={`plain-${cursor}`}>{text.slice(cursor,result.start)}</span>);
    const phrase = text.slice(result.start, result.end);
    const choice = controls?.choices[index];
    if (controls && choice !== undefined) {
      const inferred = result.classification === "inferred";
      if (inferred && choice === "exclude") {
        pieces.push(<span key={`plain-excluded-${index}`}>{phrase}</span>);
        cursor = result.end;
        continue;
      }
      const pending = inferred && choice === null;
      const label = planLabel(choice);
      const kind = pending ? "inferred" : choice === null ? "unassigned" : choice === "later" || choice === "exclude" ? choice : "date";
      // 원문 범위와 인덱스를 유지하면서 문장부호만 같은 줄에 배치한다.
      const trailing = text.slice(result.end, segments[position + 1]?.result.start).match(/^[.,!?。！？]/u)?.[0];
      pieces.push(
        <span key={`choice-${index}`} className={trailing ? "daylo-thought-phrase" : undefined}>
          <button type="button" data-choice={kind} data-label={label} data-inferred={inferred || undefined}
            data-source-index={index} disabled={controls.isBusy} aria-expanded={controls.active === index}
            aria-label={`${phrase}, 현재 ${label || (pending ? "AI 추천, 선택 안 함" : "선택 필요")}. 날짜 또는 보관 방법 선택`}
            onClick={event => controls.onOpen(index, event.currentTarget)}>
            {inferred && <span className="daylo-inferred-icon" aria-hidden="true"><LuSparkles /></span>}
            <mark>{phrase}</mark>
          </button>{trailing}
        </span>
      );
      cursor = result.end + (trailing?.length ?? 0);
    } else {
      pieces.push(<mark key={`result-${index}`} data-thought-source-index={index}>{phrase}</mark>);
      cursor = result.end;
    }
  }
  pieces.push(<span key="tail">{text.slice(cursor)}</span>);
  if (controls) {
    return (
      <div ref={mirrorRef} tabIndex={-1} role="group" aria-label={segments.length ? "강조한 구절" : "입력한 원문"} aria-describedby="daylo-thought-review"
        className="daylo-thought-mirror daylo-thought-review-source"
        onScroll={event => {
          if (editorRef.current) editorRef.current.scrollTop = event.currentTarget.scrollTop;
        }}>
        {pieces}
      </div>
    );
  }
  return <div ref={mirrorRef} className="daylo-thought-mirror" aria-hidden="true">{pieces}{"\u200b"}</div>;
}

function useFirstGestureHint(scope: string) {
  const key = `daylo-thinking-gesture:${encodeURIComponent(scope)}`;
  const [visible, setVisible] = useState(() => {
    try { return window.localStorage.getItem(key) !== "seen"; } catch { return true; }
  });
  useEffect(() => {
    try { window.localStorage.setItem(key, "seen"); } catch { /* 스토리지 미지원 */ }
  }, [key]);
  return { visible, dismiss: () => setVisible(false) };
}

/** 원문 편집, 실제 서버 정리, 현재/새 페이지 선택을 동일한 화면에서 연결한다. */
export function ThinkingSpace({scope,dateKey,pageId,archiveId}: {scope:string;dateKey:string;pageId:string|null;archiveId?:string|null}) {
  const queryClient = useQueryClient();
  const { goPage } = useAppNavigation();
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(true);
  const [flowRecord, setFlowRecord] = useState<ThoughtRecord|null>(null);
  const [planning, setPlanning] = useState(false);
  const [manual, setManual] = useState(false);
  const [editing, setEditing] = useState(false);
  // 지운 원문은 열린 시트에서만 잠시 복원할 수 있게 한다.
  const [clearedText, setClearedText] = useState("");
  useEffect(() => {
    if (!clearedText) return;
    const timer = window.setTimeout(() => setClearedText(""), 5000);
    return () => window.clearTimeout(timer);
  }, [clearedText]);
  const composing = useRef(false);
  const hint = useFirstGestureHint(scope);
  useEffect(() => { mountedRef.current=true; return ()=>{mountedRef.current=false;}; }, []);

  const navigateToDate = (date: string, page: string|null) => {
    goPage("/date-tasks", {query:{date, ...(page ? {page} : {})}, replace:true});
  };

  const onCommitted = async (record: ThoughtRecord, session: ThoughtSession, animate: boolean) => {
    const release = prepareThoughtFlow(record, animate);
    try {
      await reconcileThoughtQueries(queryClient,record.affectedDates);
      if (!mountedRef.current || !isThoughtSessionCurrent(session)) return;
      const createdToday = record.results.filter(result=>result.status==="created"&&result.dateKey===record.targetDateKey);
      const targetPage = createdToday[0]?.pageId ?? record.targetPageId;
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const shouldAnimate = animate && !reduced;
      const destination = () => navigateToDate(record.targetDateKey,targetPage);
      let points: ReturnType<typeof captureSourcePoints> = [];
      if (shouldAnimate) {
        setFlowRecord(record);
        editorRef.current?.blur();
        await nextFrame();
        await nextFrame();
        await wait(185);
        if (!mountedRef.current || !isThoughtSessionCurrent(session)) return;
        points = captureSourcePoints(mirrorRef.current,editorRef.current,record.results);
      }
      if (!isThoughtSessionCurrent(session)) return;
      requestDayloHaptic("flow");
      try {
        await runThoughtFlow({record,session,points,navigate:destination,animate:shouldAnimate});
      } catch {
        // 전환 렌더링에 실패해도 실제 페이지를 열고 저장 결과는 유지한다.
        if (isThoughtSessionCurrent(session)) destination();
      }
      showThoughtFlowNotice({record,session,queryClient,openDate:navigateToDate,newlyCommitted:animate});
    } finally {
      release();
    }
  };
  const state = useThinkingDraft({scope,dateKey,pageId,archiveId,onCommitted});

  // 원문만 저장하거나 검토를 끝낸 뒤 버튼에서 사라진 포커스를 시트로 돌려 Esc를 유지한다.
  useLayoutEffect(() => {
    if ((state.record?.state === "no_tasks" || state.feedback?.openPending) && document.activeElement === document.body) {
      editorRef.current?.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
    }
  }, [state.record?.state, state.feedback?.openPending]);
  const review = state.record?.state === "review" ? state.record : null;
  // 보관된 검토 화면을 다시 열 때는 최초 추론 모션을 재생하지 않는다.
  const [restoredRecordId] = useState(state.draft.recordId);
  // 구절별 선택과 일괄 배치는 같은 자리를 쓰므로 동시에 열지 않는다.
  const [editingPhrase, setEditingPhrase] = useState<number | "bulk" | null>(null);
  const active = review && !state.isBusy && typeof editingPhrase === "number" ? editingPhrase : null;
  const bulkOpen = editingPhrase === "bulk" && !state.isBusy;
  const pickerTrigger = useRef<HTMLButtonElement | null>(null);
  const remaining = state.choices.filter((choice, index) =>
    choice === null && review?.results[index]?.classification !== "inferred").length;
  const openPicker = (index: number, trigger: HTMLButtonElement) => {
    pickerTrigger.current = trigger;
    setEditingPhrase(index === active ? null : index);
    requestDayloHaptic("selection");
  };
  // 원문과 추천 목록이 각각 스크롤되어도 같은 제안이 보이도록 한다.
  useLayoutEffect(() => {
    if (active === null || review?.results[active]?.classification !== "inferred") return;
    const space = mirrorRef.current?.closest(".daylo-thinking-space");
    space?.querySelector(`[data-source-index="${active}"]`)?.scrollIntoView({block:"nearest"});
    space?.querySelector(`[data-suggestion-index="${active}"]`)?.scrollIntoView({block:"nearest"});
  }, [active, review]);
  const tooManyDates = exceedsDateLimit(state.choices);
  const closePicker = (choice?: ThoughtChoice) => {
    setEditingPhrase(null);
    // 제외하면 원문 버튼이 사라지므로 추천 행으로 포커스를 돌린다.
    const trigger = choice === "exclude" && active !== null && review?.results[active]?.classification === "inferred"
      ? mirrorRef.current?.closest(".daylo-thinking-space")?.querySelector<HTMLButtonElement>(`[data-suggestion-index="${active}"]`)
      : pickerTrigger.current;
    trigger?.focus();
  };
  const allExcluded = state.choices.every(choice => choice === "exclude" || choice === null) && remaining === 0;
  const mirrored = flowRecord ?? review;
  // 확인할 첫 구절로 이동한다. 확정 후 Flow는 검토하던 스크롤 위치에서 시작한다.
  useLayoutEffect(() => {
    const editor = editorRef.current;
    const mirror = mirrorRef.current;
    if (!mirrored || !editor || !mirror) return;
    if (mirrored.state === "review") {
      // 정리 버튼이 사라진 뒤에도 키보드 포커스를 시트 안에 유지한다.
      mirror.focus({ preventScroll: true });
      const first = mirror.querySelector("button");
      if (first) mirror.scrollTop = Math.max(0, first.offsetTop - mirror.clientHeight / 3);
      editor.scrollTop = mirror.scrollTop;
      return;
    }
    mirror.scrollTop = editor.scrollTop;
  }, [mirrored]);

  const tooLong = state.draft.sourceText.length > MAX_LENGTH;
  // 중간 인식 결과는 저장 가능한 초안과 분리하고 확정할 때만 appendText로 반영한다.
  const [preview, setPreview] = useState<string | null>(null);
  const dictating = preview !== null;
  const displayed = preview ? [state.draft.sourceText, preview].filter(Boolean).join("\n") : state.draft.sourceText;
  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (preview && editor) editor.scrollTop = editor.scrollHeight;
  }, [preview]);
  const canSubmit = !dictating && !review && !state.isBusy && !tooLong && !!state.draft.sourceText.trim() &&
    state.record?.state !== "no_tasks" && state.record?.state !== "undone";
  function submit(mode:"current"|"new") {
    if (!canSubmit || composing.current) return;
    requestDayloHaptic("selection");
    hint.dismiss();
    editorRef.current?.blur();
    void state.submit(mode);
  }
  const progressLabel = {
    saving:"원문 저장 중…",storing:"원문 저장 중…",processing:"생각을 정리하는 중…",checking:"이전 정리 확인 중…",cancelling:"정리 취소 확인 중…",confirming:"선택을 저장하는 중…",flow:"할 일로 옮기는 중…",idle:"",
  }[state.phase];
  const retry = !!state.draft.mode;
  const dateLabel = formatTargetDate(state.draft.targetDateKey);
  const previousTarget = state.draft.targetDateKey !== dateKey || state.draft.targetPageId !== pageId;
  const canAddManually = !state.isBusy && isAiFailure(state.record);
  const capture = (!retry || state.draft.saveOnly) && !state.draft.recordId;
  const fromArchive = !!archiveId && state.record?.state === "saved";
  if (manual && canAddManually) {
    return <ThinkingSheet><ManualTaskEditor draft={state.draft} scope={scope} previousTarget={previousTarget} dateLabel={dateLabel} onCancel={() => setManual(false)} onAdded={navigateToDate} /></ThinkingSheet>;
  }
  if (planning) return <SchedulePanel initial={state.draft.sourceText} close={()=>setPlanning(false)} saved={command=>{
    if (state.draft.sourceText === command) state.edit("");
    setPlanning(false);
    toast.positive("일정에 반영했어요.");
  }} />;
  const draftAction = !dictating && !state.isBusy && !retry && !state.record && !flowRecord &&
    (state.draft.sourceText || clearedText) ? (
      <button type="button" className="daylo-draft-action"
        onPointerDown={event => event.preventDefault()}
        onClick={() => {
          const editor = editorRef.current;
          if (!editor) return;
          const text = editor.value;
          // 조합 중인 마지막 글자까지 확정한 뒤 같은 탭 안에서 입력 포커스를 복구한다.
          if (composing.current) editor.blur();
          state.edit(clearedText);
          setClearedText(text);
          editor.focus({ preventScroll: true });
        }}>
        {clearedText ? "실행 취소" : "지우기"}
      </button>
    ) : null;
  return (
    <ThinkingSheet action={<>{draftAction}
      {capture && !retry && !dictating && !state.isBusy && !archiveId &&
        <button type="button" className="daylo-icon-button" style={{marginLeft:draftAction ? 0 : "auto"}}
          aria-label="일정 조정" onClick={()=>setPlanning(true)}><FiCalendar size={18}/></button>}
    </>} animateExit={!state.isBusy && !flowRecord}>
    <section className="daylo-thinking-space" data-restored={review?.id === restoredRecordId || undefined} onKeyDown={event => {
      if ((active !== null || bulkOpen) && event.key === "Escape" && !event.nativeEvent.isComposing) {
        event.stopPropagation();
        event.preventDefault();
        if (bulkOpen) setEditingPhrase(null);
        else closePicker();
      }
    }}>
      {previousTarget && <p className="daylo-thought-privacy">{state.draft.targetPageId
        ? dateLabel + "에 처음 선택한 페이지로 다시 시도해요."
        : dateLabel + " 첫 페이지에 정리해요."}</p>}
      <div className="daylo-thought-editor" data-text={displayed}>
        <textarea
          ref={editorRef}
          data-daylo-thought-input
          aria-label="생각 입력"
          aria-describedby={review ? undefined : "daylo-thought-privacy"}
          inert={!!review}
          aria-invalid={tooLong || undefined}
          value={displayed}
          readOnly={dictating || state.isBusy || !!review}
          className={flowRecord ? "is-flow-source" : review ? "is-review-source" : undefined}
          onPointerDown={()=>setEditing(true)}
          onFocus={()=>setEditing(true)}
          onBlur={()=>setEditing(false)}
          onChange={event => { setClearedText(""); state.edit(event.target.value); }}
          onCompositionStart={()=>{composing.current=true; setEditing(true);}}
          onCompositionEnd={()=>{composing.current=false;}}
        />
        {!dictating && !editing && !state.draft.sourceText && !state.isBusy && <AnimatedExample />}
        {mirrored && <SourceMirror record={mirrored} mirrorRef={mirrorRef} editorRef={editorRef} controls={review ? {
          choices: state.choices, isBusy: state.isBusy, active,
          onOpen: openPicker,
        } : undefined}/>}
      </div>
      {review && <InferredSuggestions results={review.results} choices={state.choices}
        active={active} disabled={state.isBusy} onOpen={openPicker} />}
      <div className="daylo-thought-footer">
        <OfflineThoughtStatus scope={scope} />
        {tooLong && <p className="daylo-thought-feedback is-error" role="alert">한 번에 {MAX_LENGTH.toLocaleString("ko-KR")}자까지 정리할 수 있어요. 작성한 내용은 그대로 유지되니 나누어 정리해 주세요.</p>}
        {state.feedback && <div className={"daylo-thought-feedback"+(state.feedback.error?" is-error":"")} role={state.feedback.error?"alert":"status"}>
          {state.feedback.message}
          {state.feedback.openPending && <button type="button" onClick={() => goPage("/memo", {query:{mode:"pending"}, replace:true})}>미정리 보기</button>}
          {state.feedback.retryRead && <button type="button" onClick={state.retryRead}>원문 다시 읽기</button>}
        </div>}
        {state.isBusy && <div className="sr-only" role="status">{progressLabel}</div>}
        {review ? <>
          {active !== null ? <>
            <span id="daylo-thought-review" className="sr-only">오늘, 날짜 지정, 나중에, 제외 중 선택하세요.</span>
            <PlanningControls key={active} choice={state.choices[active]} onSelect={choice => {
              state.selectChoice(active, choice);
              requestDayloHaptic("selection");
              closePicker(choice);
            }}/>
          </> : state.bulk || (remaining > 1 && !tooManyDates) ?
            <BulkPlanning remaining={remaining} bulk={state.bulk} disabled={state.isBusy}
              tooManyDates={tooManyDates} open={bulkOpen}
              onOpen={() => { setEditingPhrase("bulk"); requestDayloHaptic("selection"); }}
              onClose={() => setEditingPhrase(null)}
              onSelect={choice => {
                state.selectRemaining(choice);
                setEditingPhrase(null);
                mirrorRef.current?.focus({preventScroll: true});
                requestDayloHaptic("selection");
              }}/>
          : <p className="daylo-thought-privacy" id="daylo-thought-review" role="status">
            {tooManyDates ? "한 번에 최대 15개 날짜로 나눌 수 있어요."
              : remaining ? <>강조한 구절을 눌러 정해 주세요 · <strong>선택 필요 {remaining}개</strong></>
              : allExcluded && state.choices.includes(null) ? "선택하지 않은 추천은 추가되지 않아요."
              : review.results.length ? "강조한 구절을 누르면 선택을 바꿀 수 있어요."
              : "할 일을 찾지 못했어요. 원문만 남길 수 있어요."}
          </p>}
          <div className="daylo-thought-controls">
            <button className="daylo-thought-secondary" disabled={state.isBusy}
              onClick={() => { setEditingPhrase(null); void state.revise(); }}>수정하기</button>
            <button className="daylo-thought-submit" aria-describedby="daylo-thought-review"
              disabled={state.isBusy || state.missingPage || remaining > 0 || tooManyDates}
              onClick={() => { setEditingPhrase(null); void state.confirm(); }}>
              {state.phase === "confirming" ? "저장 중…" : allExcluded ? "원문만 저장" : "이대로 정리하기"}
            </button>
          </div>
        </> : <>
          <p id="daylo-thought-privacy" className="daylo-thought-privacy">원문은 활동 기록에 저장해요. 정리할 때만 AI에 보내요.</p>
          {!dictating && hint.visible && !state.isBusy && !retry && <p className="daylo-thought-gesture"><FiArrowLeft size={14}/> 왼쪽으로 밀면 새 페이지</p>}
          <div className="daylo-thought-controls">
            {capture && <>
              <ThoughtInputTools remaining={MAX_LENGTH - state.draft.sourceText.length - (state.draft.sourceText ? 1 : 0)}
                onPreview={setPreview} disabled={state.isBusy || retry} onInsert={text => {
                if (composing.current || !state.appendText(text)) return false;
                setClearedText("");
                return true;
              }}/>
              {!dictating && <button type="button" className="daylo-thought-secondary daylo-save-only"
                disabled={!canSubmit} onClick={() => {
                  if (composing.current) return;
                  editorRef.current?.blur();
                  void state.saveOnly();
                }}>{state.phase === "storing" ? "저장 중…" : "원문만 저장"}</button>}
            </>}
            {!dictating && <OrganizeButton enabled={canSubmit} busy={state.isBusy && state.phase !== "storing"} retryMode={state.draft.mode}
              savedOnly={fromArchive || state.draft.saveOnly} submit={submit} />}
            {!dictating && canAddManually && <button className="daylo-thought-secondary" onClick={() => setManual(true)}>직접 추가</button>}
            {state.isBusy && state.phase!=="flow" && state.phase!=="storing" && state.phase!=="checking" && <button className="daylo-thought-secondary" onClick={state.cancel} disabled={state.phase==="cancelling"}><FiX size={17} aria-hidden="true"/> 정리 취소</button>}
            {!archiveId&&!state.isBusy&&state.draft.recordId&&state.record?.state!=="processing"&&<button className="daylo-thought-secondary" onClick={state.startNew}>새 생각 작성</button>}
          </div>
        </>}
      </div>
    </section>
    </ThinkingSheet>
  );
}
