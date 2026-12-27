import { captureAuthSession, isCurrentAuthSession } from "../../api/authSession";
import { useAuthStore } from "../../stores/useAuthStore";
import { postNativeBridgeMessage } from "../../utils/nativeBridge";
import { requestId } from "../daylo/requestId";

type Command = "CAPTURE_EXPORT" | "CAPTURE_NEXT" | "CAPTURE_ACK" | "DICTATION_START" | "DICTATION_STOP" | "DICTATION_CANCEL";
export type Incoming = { id: string; text: string; source: "share" | "shortcut" };
type Result = { ok: boolean; item?: Incoming | null; text?: string; error?: string };
export const bridgeEvent = "focus-hybrid-native-bridge";

type Progress = (event: { level?: number; text?: string }) => void;
export type Recording = { owner: string; id: string; controller: AbortController; stopping: boolean; waiting?: boolean };

/** 인증 준비를 기다리거나 일시적인 시작 실패 뒤 잠깐 쉰다. 화면을 떠나면 대기 중인 재시도도 버린다. */
function waitForRetry(signal: AbortSignal, needsAuth: boolean) {
  return new Promise<boolean>(resolve => {
    const timer = window.setTimeout(() => finish(!needsAuth), needsAuth ? 2500 : 300);
    function finish(retry: boolean) {
      clearTimeout(timer);
      window.removeEventListener(bridgeEvent, ready);
      document.removeEventListener("visibilitychange", hidden);
      signal.removeEventListener("abort", cancel);
      resolve(retry);
    }
    function cancel() { finish(false); }
    function hidden() { if (document.hidden) cancel(); }
    function ready(event: Event) {
      if ((event as CustomEvent).detail?.type === "RN_CAPTURE_READY") finish(true);
    }
    signal.addEventListener("abort", cancel, { once: true });
    document.addEventListener("visibilitychange", hidden);
    if (needsAuth) {
      window.addEventListener(bridgeEvent, ready);
      window.dispatchEvent(new CustomEvent(bridgeEvent, { detail: { type: "RN_LIVE_ACTIVITY_AUTH_REQUEST" } }));
    }
  });
}

/** 이전 앱은 시작 오류를 FAILED로 합쳐 보낸다. 시작 직후 한 번만 새 요청 ID로 재시도한다. */
async function startDictation(active: Recording, progress: Progress, preparing: () => void): Promise<Result> {
  const session = captureAuthSession();
  const signal = active.controller.signal;
  let heard = false;
  let started = false;
  const start = () => captureRequest("DICTATION_START", active.owner, {
    request: active.id, signal, progress(event) {
      if (active.stopping) return;
      started = true;
      if (event.text?.trim()) heard = true;
      progress(event);
    },
  });
  const began = performance.now();
  const result = await start();
  const needsAuth = result.error === "UNAUTHORIZED";
  const transient = result.error === "FAILED" || result.error === "START_INTERRUPTED" || result.error === "NO_SPEECH";
  if (heard || (started && result.error === "NO_SPEECH") || result.ok || (!needsAuth && !transient) || performance.now() - began > 1500 ||
      active.stopping || signal.aborted || document.hidden || !isCurrentAuthSession(session)) return result;
  preparing();
  active.waiting = true;
  const retry = await waitForRetry(signal, needsAuth);
  active.waiting = false;
  if (active.stopping || signal.aborted || document.hidden || !isCurrentAuthSession(session) ||
      active.owner !== useAuthStore.getState().user?.id) return { ok: false, error: "CANCELLED" };
  if (!retry) return result;
  active.id = requestId();
  return start();
}

/** 한 번의 받아쓰기 동안 iOS가 확정한 구간은 유지하고 현재 구간의 미리보기만 교체한다. */
export async function dictate(active: Recording, live: boolean, remaining: number,
  progress: Progress, preparing: () => void): Promise<Result> {
  if (!live) return startDictation(active, progress, preparing);
  const session = captureAuthSession();
  const signal = active.controller.signal;
  let completed = "";
  let partial = "";
  let listening = false;
  let silent = false;
  const join = (text: string) => [completed, text.trim()].filter(Boolean).join(" ");
  function update(event: Parameters<Progress>[0]) {
    if (active.stopping || signal.aborted) return;
    listening = true;
    if (event.text !== undefined) partial = event.text;
    progress(event.text === undefined ? event : { ...event, text: join(partial) });
  }
  let result = await startDictation(active, update, () => {
    listening = false;
    preparing();
  });
  while (true) {
    if (signal.aborted || document.hidden || !isCurrentAuthSession(session) ||
        active.owner !== useAuthStore.getState().user?.id) {
      return { ok: false, error: "CANCELLED" };
    }
    if (result.error === "UNAUTHORIZED") return result;
    if (result.error === "CANCELLED") {
      // 다음 구간이 열리기 전 STOP은 iOS에서 취소로 응답한다. 직접 마친 경우에만 앞 문장을 살린다.
      return active.stopping && !listening && completed ? { ok: true, text: completed } : result;
    }
    const quiet = result.error === "NO_SPEECH";
    const text = result.ok && typeof result.text === "string" ? result.text.trim() : "";
    const next = join(text || partial);
    if (active.stopping || next.length >= remaining || (!result.ok && !quiet) ||
        !listening || (!text && !quiet) || (quiet && silent)) {
      if (result.error === "TIMEOUT") void captureRequest("DICTATION_CANCEL", active.owner, { id: active.id });
      return next ? { ok: true, text: next } : result;
    }
    // 무음만 반복되면 종료한다. 새 구간에서도 실제 시작 신호가 있어야 다음 요청을 허용한다.
    silent = quiet;
    completed = next;
    partial = "";
    listening = false;
    active.id = requestId();
    progress({ text: completed, level: 0 });
    result = await captureRequest("DICTATION_START", active.owner, { request: active.id, signal, progress: update });
  }
}

/** 한 요청의 응답만 받아 로그인 세대, 계정, 제한 시간, 화면 해제를 모두 확인한다. */
export function captureRequest(command: Command, ownerId: string, options: {
  file?: {month:string;format:"md"|"pdf";text:string};
  id?: string; request?: string; signal?: AbortSignal; progress?: Progress;
} = {}): Promise<Result> {
  const session = captureAuthSession();
  const request = options.request ?? requestId();
  const signal = options.signal;
  const current = () => isCurrentAuthSession(session) && ownerId === useAuthStore.getState().user?.id;
  return new Promise(resolve => {
    const timeout = window.setTimeout(() => finish({ ok: false, error: "TIMEOUT" }),
      command === "CAPTURE_EXPORT" ? 300000 : command === "DICTATION_START" ? 90000 : 5000);
    function finish(result: Result) {
      clearTimeout(timeout);
      window.removeEventListener(bridgeEvent, receive);
      signal?.removeEventListener("abort", abort);
      resolve(result);
    }
    function abort() { finish({ ok: false, error: "CANCELLED" }); }
    function receive(event: Event) {
      const detail = (event as CustomEvent).detail;
      if (detail?.requestId !== request) return;
      if (!current()) return abort();
      const result = detail.payload;
      // 같은 START 요청의 중간 이벤트는 최종 응답 대기를 끝내지 않는다.
      if (command === "DICTATION_START" && detail.type === "RN_DICTATION_PROGRESS") {
        if (!result || typeof result !== "object") return;
        const level = Number.isFinite(result.level) ? Math.min(1, Math.max(0, result.level)) : undefined;
        const text = typeof result.text === "string" ? result.text.slice(0, 8000) : undefined;
        options.progress?.({ level, text });
        return;
      }
      if (detail.type !== "REST_" + command + "_RESULT") return;
      finish(result && typeof result.ok === "boolean" ? result : { ok: false });
    }
    if (!current() || signal?.aborted) return abort();
    window.addEventListener(bridgeEvent, receive);
    signal?.addEventListener("abort", abort, { once: true });
    try {
      if (!postNativeBridgeMessage("REST_" + command + "_REQUEST", {
        requestId: request, payload: { ownerId, id: options.id, ...options.file },
      })) finish({ ok: false, error: "UNAVAILABLE" });
    } catch { finish({ ok: false, error: "UNAVAILABLE" }); }
  });
}
