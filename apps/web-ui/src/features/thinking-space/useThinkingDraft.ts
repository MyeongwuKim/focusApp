import { queueThought } from "./offlineThoughts";
import { historyConsent, useHistoryPreference } from "./historyPreference";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { cancelThoughtConversion, confirmThought, convertThought, createThought, fetchThoughtStatus, type ThoughtChoice, type ThoughtMode, type ThoughtRecord } from "../../api/thoughtApi";
import { isPlanDate, isPlanChoice, exceedsDateLimit } from "./thoughtPlanning";
import { reconcileThoughtQueries } from "../../queries/thought/queries";
import { isThoughtSessionCurrent, newThoughtDraft, persistThoughtDraft, readThoughtSession, removeThoughtDraft, restoreThoughtDraft, thoughtDraftKey, type ThoughtDraft, type ThoughtSession } from "./thoughtDraft";

type Phase = "idle" | "saving" | "storing" | "processing" | "checking" | "cancelling" | "confirming" | "flow";
type Operation = { session: ThoughtSession; cancelRequested: boolean; recordId: string | null; cancelStarted: boolean };
type Feedback = { message: string; error?: boolean; openPending?: boolean; retryRead?: boolean } | null;

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const NOTICES: Record<string, string> = {
  AI_NOT_CONFIGURED: "지금은 AI 정리를 사용할 수 없어요. 원문은 보관했어요.",
  AI_TIMEOUT: "정리가 오래 걸렸어요. 원문은 보관했어요. 다시 시도해 주세요.",
  INVALID_EXTRACTION: "원문에서 할 일을 정확히 구분하지 못했어요. 할 일을 한 문장씩 나눠서 다시 시도해 주세요.",
  THOUGHT_TARGET_CHANGED: "선택했던 페이지가 바뀌었어요. 원문은 보관함에 있어요.",
};

export function isAiFailure(record: ThoughtRecord | null) {
  return record?.state === "failed" &&
    ["AI_NOT_CONFIGURED", "AI_TIMEOUT", "AI_REQUEST_FAILED", "INVALID_EXTRACTION"].includes(record.errorCode ?? "");
}

// AI 제안 순서는 화면의 원문 순서와 다를 수 있다. 선택과 확정에는 영수증 순서를 쓴다.
function reviewChoices(record: ThoughtRecord | null, draft: ThoughtDraft, consent: string | null): (ThoughtChoice | null)[] {
  if (record?.state !== "review" || record.id !== draft.recordId) return [];
  const saved = draft.choices;
  // 설정이 달라져도 앞쪽 원문 선택은 유지한다. 알 수 없는 길이의 초안은 복원하지 않는다.
  const originalCount = record.results.filter(item => !item.historyDateKey).length;
  const restored = Array.isArray(saved) && (saved.length === originalCount ||
    (!!draft.historyConsent && saved.length > originalCount && saved.length <= originalCount + 2));
  return record.results.map((item, index) => {
    if (item.historyDateKey && (!consent || draft.historyConsent !== consent)) return null;
    const inferred = item.classification === "inferred";
    if (!restored) return !inferred && isPlanDate(item.explicitDate) ? item.explicitDate : null;
    const choice = saved[index];
    // 구버전에서 사용자가 보관한 선택만 해당 제안의 원래 날짜로 복원한다.
    if (choice === "task" && !inferred && item.classification !== "action" && isPlanDate(item.dateKey)) return item.dateKey;
    return isPlanChoice(choice) ? choice : null;
  });
}

/** 직접 입력하고 날짜가 없는 항목만 일괄 배치하거나 되돌릴 수 있다. */
function canAssignTogether(item: ThoughtRecord["results"][number]) {
  return item.status === "proposed" && item.classification !== "inferred" &&
    !item.historyDateKey && !isPlanDate(item.explicitDate);
}

/** 저장된 인덱스가 현재 검토의 선택과 여전히 일치하는지 확인한다. */
function reviewBulk(record: ThoughtRecord | null, draft: ThoughtDraft, choices: (ThoughtChoice | null)[]) {
  const bulk = draft.bulk;
  if (!record || !Array.isArray(bulk?.indices) || !isPlanChoice(bulk.choice)) return;
  const indices = choices.flatMap((choice, index) =>
    choice === bulk.choice && canAssignTogether(record.results[index]) && bulk.indices.includes(index) ? [index] : []);
  return indices.length ? { choice: bulk.choice, indices } : undefined;
}

/** 초안·서버 영수증과 시각 효과의 생명주기를 독립적으로 관리한다. */
export function useThinkingDraft({
  scope, dateKey, pageId, archiveId, onCommitted,
}: {
  scope: string; dateKey: string; pageId: string | null;
  archiveId?: string | null;
  onCommitted: (record: ThoughtRecord, session: ThoughtSession, animate: boolean) => Promise<void>;
}) {
  const storageKey = thoughtDraftKey(scope, archiveId);
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(() => {
    // 보관한 글을 다시 열어도 홈에서 작성하던 초안과 검토 중인 선택을 덮어쓰지 않는다.
    const initial = newThoughtDraft(dateKey, pageId);
    const restored = restoreThoughtDraft(storageKey, archiveId ? { ...initial, recordId: archiveId } : initial);
    // 보내지 않은 글은 다시 연 페이지에 정리한다. 이미 전송한 요청은 원래 대상으로만 재시도한다.
    return restored.mode || restored.recordId || archiveId
      ? restored
      : { ...restored, targetDateKey: dateKey, targetPageId: pageId };
  });
  const draftRef = useRef(draft);
  const [phase, setPhase] = useState<Phase>("idle");
  const [readAttempt, setReadAttempt] = useState(0);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [receipt, setRecord] = useState<ThoughtRecord | null>(null);
  const { consent } = useHistoryPreference();
  // 원문 후보의 순서를 보존하고 선택 가능한 과거 항목만 확정 배열 끝에 붙인다.
  const record = useMemo(() => {
    if (!consent || receipt?.state !== "review" || !receipt.historySuggestions?.length) return receipt;
    return { ...receipt, results: [...receipt.results, ...receipt.historySuggestions] };
  }, [receipt, consent]);
  const operationRef = useRef<Operation | null>(null);
  const mountedRef = useRef(true);
  const onCommittedRef = useRef(onCommitted);
  useEffect(() => { onCommittedRef.current = onCommitted; }, [onCommitted]);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; operationRef.current = null; };
  }, []);

  const updateDraft = useCallback((next: ThoughtDraft) => {
    draftRef.current = next;
    persistThoughtDraft(storageKey, next);
    if (mountedRef.current) setDraft(next);
  }, [storageKey]);

  const isActive = useCallback((op: Operation) => mountedRef.current && operationRef.current === op && isThoughtSessionCurrent(op.session), []);
  const finish = useCallback((op: Operation) => {
    if (!isActive(op)) return;
    operationRef.current = null;
    setPhase("idle");
  }, [isActive]);

  /** 화면을 떠난 뒤에도 같은 인증 세션의 실제 확정 결과는 캐시에 동기화하되 화면 이동은 하지 않는다. */
  const reconcileDetached = useCallback(async (op: Operation, next: ThoughtRecord, authoritative = false) => {
    if ((!authoritative && op.cancelRequested) || !isThoughtSessionCurrent(op.session)) return;
    // 닫힌 시트의 늦은 응답은 같은 영수증의 초안만 지운다. 새로 쓴 글은 유지한다.
    if (next.state === "no_tasks" && restoreThoughtDraft(storageKey, draftRef.current).recordId === next.id) {
      removeThoughtDraft(storageKey);
    }
    if (next.state === "committed") await reconcileThoughtQueries(queryClient, next.affectedDates);
    else void queryClient.invalidateQueries({queryKey:["daylo-thought",scope]});
  }, [queryClient,scope,storageKey]);

  const applyRecord = useCallback(async (op: Operation, next: ThoughtRecord, animate: boolean) => {
    if (!isActive(op)) return;
    setRecord(next);
    void queryClient.invalidateQueries({queryKey:["daylo-thought",scope]});
    if (next.state === "committed") {
      removeThoughtDraft(storageKey);
      setPhase("flow");
      try { await onCommittedRef.current(next, op.session, animate); }
      finally { finish(op); }
    } else if (next.state === "review") {
      setFeedback(next.errorCode === "THOUGHT_HISTORY_CHANGED"
        ? { message: "지난 기록이나 대상 날짜가 바뀌었어요. 해당 추천을 제외하거나 다시 정리해 주세요.", error: true }
        : next.errorCode === "THOUGHT_TIME_INVALID"
        ? { message: "선택한 날짜에 해당 시각이 없어요. 다른 날짜를 선택해 주세요.", error: true }
        : null);
      finish(op);
    } else if (next.state === "no_tasks") {
      removeThoughtDraft(storageKey);
      const later = next.results.filter(item => item.status === "later").length;
      const duplicate = next.results.some(item => item.status === "duplicate");
      setFeedback({ message: later
        ? `나중에 할 일 ${later}개를 보관했어요.${duplicate ? " 중복된 할 일은 제외했어요." : ""}`
        : duplicate ? "이미 같은 할 일이 있어 원문만 저장했어요." : "활동 기록에 원문만 저장했어요." });
      finish(op);
    } else if (next.state === "cancelled" || next.state === "undone") {
      setFeedback({ message: "정리를 취소했어요. 원문은 보관함에 저장했어요." });
      finish(op);
    } else if (next.state === "failed") {
      setFeedback({ message: NOTICES[next.errorCode ?? ""] ?? "정리하지 못했어요. 원문을 보관했으니 다시 시도할 수 있어요.", error: true });
      finish(op);
    } else if (next.state !== "processing") {
      setFeedback({ message: "원문을 저장했어요. 정리를 다시 시작할 수 있어요." });
      finish(op);
    }
  }, [finish, isActive, storageKey, queryClient, scope]);

  const observe = useCallback(async (op: Operation, initial: ThoughtRecord) => {
    let current = initial;
    // 겹친 요청의 영수증이 processing이면 새 AI 실행을 하지 않고 완료 상태를 확인한다.
    for (let attempt = 0; current.state === "processing" && attempt < 60; attempt++) {
      if (!isThoughtSessionCurrent(op.session) || op.cancelRequested) return;
      await sleep(750);
      if (!isThoughtSessionCurrent(op.session) || op.cancelRequested) return;
      current = await fetchThoughtStatus(current.id, undefined, !!historyConsent(op.session.scope));
    }
    if (op.cancelRequested) return;
    if (!isActive(op)) { await reconcileDetached(op,current); return; }
    if (current.state === "processing") {
      setFeedback({ message: "아직 정리 중이에요. 원문을 유지하고 다시 상태를 확인해 주세요." });
      finish(op);
      return;
    }
    await applyRecord(op, current, true);
  }, [applyRecord, isActive, finish, reconcileDetached]);

  /** 원문 저장만 요청한다. 화면을 닫거나 응답을 잃었을 때에도 변환을 자동 실행하지 않는다. */
  const saveOnly = useCallback(async () => {
    const session = readThoughtSession();
    const current = draftRef.current;
    if (!session || session.scope !== scope || operationRef.current || current.recordId ||
        (current.mode && !current.saveOnly) || !current.sourceText.trim() || current.sourceText.length > 8000) return;
    const op: Operation = { session, recordId: null, cancelRequested: false, cancelStarted: false };
    operationRef.current = op;
    updateDraft({ ...current, mode: "current", saveOnly: true });
    setPhase("storing");
    setFeedback(null);
    const input = {
      clientRecordId: current.clientRecordId, sourceText: current.sourceText, recordedDateKey: current.recordedDateKey,
      timezone: current.timezone, targetDateKey: current.targetDateKey, targetPageId: current.targetPageId, mode: "current" as const,
    };
    function clearInput() {
      removeThoughtDraft(storageKey);
      draftRef.current = newThoughtDraft(dateKey, pageId);
      setDraft(draftRef.current);
      setRecord(null);
    }
    function defer() {
      if (queueThought(op.session, input)) clearInput();
      else setFeedback({ message: "이 기기에 임시 저장하지 못했어요. 입력창을 유지하고 연결 후 다시 시도해 주세요.", error: true });
    }
    try {
      if (navigator.onLine === false) return defer();
      const saved = await createThought(input);
      if (!isThoughtSessionCurrent(session)) return;
      void queryClient.invalidateQueries({ queryKey: ["daylo-thought", scope] });
      void queryClient.invalidateQueries({ queryKey: ["daylo-activity", scope] });
      if (!isActive(op)) {
        const pending = restoreThoughtDraft(storageKey, current);
        if (pending.saveOnly && pending.clientRecordId === current.clientRecordId) removeThoughtDraft(storageKey);
        return;
      }
      if (saved.state !== "saved") {
        updateDraft({ ...current, recordId: saved.id, mode: "current", saveOnly: false });
        await observe(op, saved);
        return;
      }
      clearInput();
      setFeedback({ message: "미정리 생각에 원문을 저장했어요.", openPending: true });
    } catch {
      if (!isActive(op)) return;
      if (navigator.onLine === false) return defer();
      setFeedback({ message: "저장을 확인하지 못했어요. 원문만 저장을 다시 눌러 주세요.", error: true });
    } finally {
      finish(op);
    }
  }, [scope, updateDraft, isActive, queryClient, observe, storageKey, dateKey, pageId, finish]);

  const cancelKnown = useCallback(async (op: Operation) => {
    if (!op.recordId || op.cancelStarted || !isActive(op)) return;
    op.cancelStarted = true;
    setPhase("cancelling");
    try {
      const result = await cancelThoughtConversion(op.recordId);
      // 서버가 이미 확정했다면 취소 대신 실제 결과 표시·실행 취소 경로를 제공한다.
      if (!isActive(op)) { await reconcileDetached(op,result,true); return; }
      await applyRecord(op, result, false);
    } catch {
      if (!isActive(op)) return;
      setFeedback({ message: "취소 여부를 확인하지 못했어요. 원문을 유지하고 다시 상태를 확인해 주세요.", error: true });
      finish(op);
    }
  }, [applyRecord, isActive, finish, reconcileDetached]);

  const submit = useCallback(async (requestedMode: ThoughtMode) => {
    const session = readThoughtSession();
    const previous = draftRef.current;
    // 이미 서버에서 취소를 확정한 기록 자체는 다시 실행하지 않는다. 사용자가 다시
    // 정리를 누르면 원문은 유지하되 별도 요청 ID로 명시적인 새 정리를 시작한다.
    const current = record?.state === "cancelled" ? {
      ...newThoughtDraft(previous.targetDateKey, previous.targetPageId),
      sourceText: previous.sourceText,
      recordedDateKey: previous.recordedDateKey,
      timezone: previous.timezone,
    } : previous;
    if (!session || session.scope !== scope || operationRef.current || !current.sourceText.trim()) return;
    // 연결 전에는 정리 요청을 시작하지 않아 같은 초안을 원문으로 보관할 수 있다.
    if (navigator.onLine === false) {
      setFeedback({ message: "AI 정리는 인터넷에 연결한 뒤 사용할 수 있어요." });
      return;
    }
    const next = { ...current, mode: current.mode ?? requestedMode, saveOnly: false };
    updateDraft(next);
    const op: Operation = { session, cancelRequested: false, cancelStarted: false, recordId: next.recordId };
    operationRef.current = op;
    setFeedback(null);
    setPhase(next.recordId ? "checking" : "saving");
    try {
      const saved = next.recordId
        ? await fetchThoughtStatus(next.recordId, undefined, !!historyConsent(scope))
        : await createThought({ clientRecordId: next.clientRecordId, sourceText: next.sourceText, recordedDateKey: next.recordedDateKey, timezone: next.timezone, targetDateKey: next.targetDateKey, targetPageId: next.targetPageId, mode: next.mode });
      if (!isThoughtSessionCurrent(session)) return;
      op.recordId = saved.id;
      if (!isActive(op)) { await reconcileDetached(op,saved,true); return; }
      updateDraft({ ...next, recordId: saved.id });
      // 재시도가 시작되면 이전 실패 상태로는 수동 추가를 허용하지 않는다.
      setRecord(isAiFailure(saved) ? null : saved);
      void queryClient.invalidateQueries({queryKey:["daylo-thought",scope]});
      if (op.cancelRequested) { await cancelKnown(op); return; }
      if (["committed", "no_tasks", "undone", "review"].includes(saved.state)) {
        await applyRecord(op, saved, false);
        return;
      }
      setPhase("processing");
      // 명시적 재시도는 서버의 동일 작업 claim을 호출한다. 활성 lease는 기존 영수증을
      // 반환하고 만료된 lease는 새 attempt로 복구하므로 processing에 영구 고립되지 않는다.
      const result = await convertThought(saved.id, undefined, !!historyConsent(scope));
      if (op.cancelRequested) return;
      await observe(op, result);
    } catch {
      if (!isActive(op) || op.cancelStarted) return;
      // 재시도 응답이 유실됐다면 이전 실패 영수증으로 직접 추가를 허용하지 않는다.
      setRecord(null);
      setFeedback({ message: op.recordId ? "정리 상태를 확인하지 못했어요. 원문을 보관했으니 다시 시도해 주세요." : "저장 여부를 확인할 수 없어요.", error: true });
      finish(op);
    }
  }, [scope, updateDraft, isActive, cancelKnown, applyRecord, observe, finish, queryClient, record?.state, reconcileDetached]);

  const selectChoice = (index: number, choice: ThoughtChoice) => {
    if (operationRef.current || readThoughtSession()?.scope !== scope || record?.results[index]?.status !== "proposed") return;
    const current = draftRef.current;
    if (record.id !== current.recordId || consent !== historyConsent(scope) || !isPlanChoice(choice)) return;
    const choices = reviewChoices(record, current, consent);
    const previous = reviewBulk(record, current, choices);
    // 같은 값으로 다시 골라도 이제는 사용자가 직접 선택한 항목이다.
    const indices = previous?.indices.filter(i => i !== index);
    const bulk = previous && indices?.length ? { choice: previous.choice, indices } : undefined;
    choices[index] = choice;
    setFeedback(null);
    updateDraft({ ...current, choices, bulk, historyConsent: consent ?? undefined });
  };

  /** 미배치 구절만 함께 지정한다. null이면 마지막 일괄 선택 중 개별 수정하지 않은 구절만 비운다. */
  const selectRemaining = (choice: ThoughtChoice | null) => {
    if (operationRef.current || readThoughtSession()?.scope !== scope || record?.state !== "review" || consent !== historyConsent(scope)) return;
    const current = draftRef.current;
    if (record.id !== current.recordId || (choice !== null && choice !== "later" && !isPlanDate(choice))) return;
    const choices = reviewChoices(record, current, consent);
    const indices = choice === null
      ? reviewBulk(record, current, choices)?.indices
      : choices.flatMap((value, i) => value === null && canAssignTogether(record.results[i]) ? [i] : []);
    if (!indices?.length) return;
    for (const index of indices) choices[index] = choice;
    setFeedback(null);
    updateDraft({ ...current, choices, bulk: choice ? { choice, indices } : undefined, historyConsent: consent ?? undefined });
  };

  // 사용자가 확인한 영수증만 확정한다. 응답 유실 시 변환이나 확정을 반복하지 않고 상태를 조회한다.
  const resolveReview = useCallback(async (revise: boolean) => {
    const session = readThoughtSession();
    if (!session || session.scope !== scope || operationRef.current || record?.state !== "review" ||
        record.id !== draftRef.current.recordId || (!revise && record.results.some(result => result.status !== "proposed"))) return;
    if (!revise && consent !== historyConsent(scope)) return;
    const choices = reviewChoices(record, draftRef.current, consent);
    // 검토 중에는 미선택과 직접 제외를 구분하고, 확정할 때만 추천의 빈 자리를 채운다.
    const selected = choices.map((choice, index) =>
      choice === null && record.results[index].classification === "inferred" ? "exclude" : choice
    ).filter(isPlanChoice);
    if (!revise && (selected.length !== record.results.length || exceedsDateLimit(selected))) return;
    const op: Operation = { session, cancelRequested: false, cancelStarted: false, recordId: record.id };
    operationRef.current = op;
    setPhase(revise ? "cancelling" : "confirming");
    setFeedback(null);
    try {
      const request = revise ? cancelThoughtConversion(record.id) : confirmThought(record.id, selected, undefined, !!consent);
      const result = await request.catch(async error => {
        if (!isThoughtSessionCurrent(session)) throw error;
        const latest = await fetchThoughtStatus(record.id, undefined, !!historyConsent(scope));
        if (latest.state === "review") throw error;
        return latest;
      });
      // 수정할 때는 서버가 취소를 확인한 뒤에만 이전 요청과 별개인 초안을 만든다.
      if (revise && result.state === "cancelled" && isActive(op)) {
        // 삭제된 페이지를 다시 지정하면 같은 실패가 반복된다. 사용자가 수정하기를 고른 뒤 첫 장을 대상으로 바꾼다.
        const target = record.errorCode === "THOUGHT_TARGET_CHANGED" ? null : pageId;
        updateDraft({ ...newThoughtDraft(dateKey, target), sourceText: draftRef.current.sourceText });
        setRecord(null);
        void queryClient.invalidateQueries({ queryKey: ["daylo-thought", scope] });
        finish(op);
        return;
      }
      await observe(op, result);
    } catch {
      if (!isActive(op)) return;
      setFeedback({ message: revise
        ? "정리 취소를 확인하지 못했어요. 수정하기를 다시 눌러 주세요."
        : "추가 결과를 확인하지 못했어요. 원문은 그대로 있으니 다시 시도해 주세요.", error: true });
      finish(op);
    }
  }, [scope, consent, record, observe, isActive, finish, updateDraft, dateKey, pageId, queryClient]);

  const cancel = useCallback(() => {
    const op = operationRef.current;
    if (!op || op.cancelRequested || !isActive(op)) return;
    op.cancelRequested = true;
    setPhase("cancelling");
    if (op.recordId) void cancelKnown(op);
  }, [cancelKnown, isActive]);

  const edit = useCallback((sourceText: string) => {
    if (operationRef.current) return;
    const current = draftRef.current;
    // 저장을 시도한 기록을 수정할 때는 기존 원문/요청 ID와 분리한다.
    const next = current.mode || current.recordId || !current.sourceText
      ? newThoughtDraft(dateKey, pageId)
      : current;
    updateDraft({ ...next, sourceText });
    setRecord(null);
    setFeedback(null);
  }, [dateKey,pageId,updateDraft]);

  /** 음성·공유 결과가 늦게 도착해도 현재 편집 중인 초안 끝에만 삽입한다. */
  const appendText = useCallback((text: string) => {
    const current = draftRef.current;
    if (!mountedRef.current || readThoughtSession()?.scope !== scope || operationRef.current ||
        current.mode || current.recordId || !text.trim()) return false;
    const next = current.sourceText ? current.sourceText + "\n" + text : text;
    if (next.length > 8000) return false;
    edit(next);
    return true;
  }, [scope, edit]);

  const startNew = useCallback(() => {
    if (operationRef.current) return;
    const next = newThoughtDraft(dateKey, pageId);
    updateDraft(next);
    setRecord(null);setFeedback(null);
  }, [dateKey,pageId,updateDraft]);

  /** 원문 조회가 실패했을 때는 AI 작업을 요청하지 않고 같은 기록만 다시 읽는다. */
  const retryRead = () => {
    if (!draftRef.current.recordId || operationRef.current || readThoughtSession()?.scope !== scope) return;
    setFeedback(null);
    setReadAttempt(value => value + 1);
  };

  // 복구한 영수증은 재진입 시 조회만 한다. 사용자가 다시 누르기 전까지 AI를 새로 실행하지 않는다.
  useEffect(() => {
    const initial = draftRef.current;
    if (!initial.recordId) return;
    const session = readThoughtSession();
    if (!session || session.scope !== scope) return;
    const op: Operation = { session, cancelRequested: false, cancelStarted: false, recordId: initial.recordId };
    operationRef.current = op;
    setPhase("checking");
    void fetchThoughtStatus(initial.recordId, undefined, !!historyConsent(scope)).then(async result => {
      if (!isActive(op)) { await reconcileDetached(op,result,true); return; }
      if (op.cancelRequested) return;
      // 보관함 진입 URL에는 ID만 둔다. 원문과 원래 대상 날짜는 인증된 조회 결과에서 복원한다.
      if (archiveId && initial.recordId === archiveId && result.id === archiveId) {
        updateDraft({ ...initial, sourceText: result.sourceText, clientRecordId: result.clientRecordId ?? initial.clientRecordId,
          recordedDateKey: result.recordedDateKey, targetDateKey: result.targetDateKey,
          targetPageId: result.targetPageId, mode: result.mode });
      }
      if (result.state === "processing") {
        setPhase("processing");
        await observe(op, result);
      } else await applyRecord(op, result, false);
    }).catch(() => {
      if (!isActive(op) || op.cancelStarted) return;
      setFeedback({ message: "이전 정리 상태를 확인하지 못했어요. 원문은 유지됩니다.", error: true, retryRead: !!archiveId });
      finish(op);
    });
    return () => { if(operationRef.current===op) operationRef.current = null; };
  }, [scope, archiveId, readAttempt, updateDraft, applyRecord, finish, isActive, observe, reconcileDetached]);

  const choices = reviewChoices(record, draft, consent);
  // 다른 날짜의 할 일과 나중에 보관할 구절은 사라진 원래 페이지를 사용하지 않는다.
  const missingPage = record?.state === "review" && record.errorCode === "THOUGHT_TARGET_CHANGED" &&
    choices.some(choice => choice === record.targetDateKey);
  const pageFeedback: Feedback = missingPage
    ? { message: "처음 선택한 페이지가 없어졌어요. 수정하기를 누르면 첫 페이지에 다시 정리할 수 있어요.", error: true }
    : null;
  return {
    draft, record, choices, selectChoice, selectRemaining, bulk: reviewBulk(record, draft, choices),
    saveOnly, appendText, retryRead, missingPage, phase, feedback: feedback ?? pageFeedback,
    isBusy: phase !== "idle", edit, submit, confirm: () => resolveReview(false), revise: () => resolveReview(true), cancel, startNew,
  };
}
