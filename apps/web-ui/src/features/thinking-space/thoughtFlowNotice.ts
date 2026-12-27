import { reactWithPip } from "../daylo/pipReaction";
import type { QueryClient } from "@tanstack/react-query";
import { undoThoughtConversion, type ThoughtRecord } from "../../api/thoughtApi";
import { reconcileThoughtQueries } from "../../queries/thought/queries";
import { useAuthStore } from "../../stores/useAuthStore";
import { isThoughtSessionCurrent, type ThoughtSession } from "./thoughtDraft";

let dismissActive: (() => void) | null = null;

/** 확정된 결과의 요약, 다른 날짜 이동, 실행 취소는 화면 전환 이후에도 접근 가능하다. */
export function showThoughtFlowNotice(input: {
  record: ThoughtRecord;
  newlyCommitted: boolean;
  session: ThoughtSession;
  queryClient: QueryClient;
  openDate: (dateKey: string, pageId: string | null) => void;
}) {
  dismissActive?.();
  if (!isThoughtSessionCurrent(input.session)) return;
  const created = input.record.results.filter(item => item.status === "created");
  if (!created.length) return;
  const clearSmile = input.newlyCommitted ? reactWithPip(input.record.targetDateKey, "organized") : undefined;
  const otherDates = created.filter(item => item.dateKey !== input.record.targetDateKey);
  const later = input.record.results.filter(item => item.status === "later").length;
  const duplicates = input.record.results.filter(item => item.status === "duplicate").length;
  const host = document.createElement("div");
  host.className = "daylo-thought-notice";
  host.dataset.dayloThoughtNotice = "";
  const message = document.createElement("div");
  message.setAttribute("role", "status");
  message.textContent = `${created.length}개 추가됨${later ? ` · 나중에 ${later}개 보관` : ""}${otherDates.length ? ` · 다른 날짜에 ${otherDates.length}개` : ""}${duplicates ? ` · 중복 ${duplicates}개 제외` : ""}`;
  const actions = document.createElement("div");
  actions.className = "daylo-thought-notice-actions";
  const undo = document.createElement("button");
  undo.type = "button";
  undo.textContent = "되돌리기";
  let timer: ReturnType<typeof setTimeout>;
  const dismiss = () => {
    clearTimeout(timer);
    clearSmile?.();
    host.remove();
    if (dismissActive === dismiss) dismissActive = null;
  };
  const resetTimer = () => {
    clearTimeout(timer);
    timer = setTimeout(dismiss, 10_000);
  };
  undo.addEventListener("click", async () => {
    if (undo.disabled || !isThoughtSessionCurrent(input.session)) return;
    undo.disabled = true;
    clearTimeout(timer);
    try {
      const result = await undoThoughtConversion(input.record.id);
      if (!isThoughtSessionCurrent(input.session)) return dismiss();
      clearSmile?.();
      await reconcileThoughtQueries(input.queryClient, [...input.record.affectedDates, ...result.affectedDates]);
      message.textContent = "할 일을 되돌렸어요. 원문은 보관함에 남아 있어요.";
      undo.remove();
      otherDateButton?.remove();
    } catch {
      if (!isThoughtSessionCurrent(input.session)) return dismiss();
      message.textContent = "되돌리지 못했어요. 이미 수정하거나 실행한 할 일은 직접 편집해 주세요.";
      undo.disabled = false;
    }
    resetTimer();
  });
  actions.append(undo);
  let otherDateButton: HTMLButtonElement | null = null;
  if (otherDates.length) {
    otherDateButton = document.createElement("button");
    otherDateButton.type = "button";
    otherDateButton.textContent = "다른 날짜 보기";
    otherDateButton.addEventListener("click", () => {
      if (isThoughtSessionCurrent(input.session)) input.openDate(otherDates[0].dateKey, otherDates[0].pageId);
      resetTimer();
    });
    actions.append(otherDateButton);
  }
  const close = document.createElement("button");
  close.type = "button";
  close.setAttribute("aria-label","안내 닫기");
  close.textContent = "×";
  close.addEventListener("click", dismiss);
  actions.append(close);
  host.append(message,actions);
  document.body.append(host);
  dismissActive = dismiss;
  resetTimer();
}

useAuthStore.subscribe((next, previous) => {
  if (next.token !== previous.token || next.user?.id !== previous.user?.id) dismissActive?.();
});
