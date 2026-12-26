import { captureAuthSession, isCurrentAuthSession } from "../../api/authSession";
import { useAuthStore } from "../../stores/useAuthStore";
import { postNativeBridgeMessage } from "../../utils/nativeBridge";
import { requestId } from "../daylo/requestId";

type Command = "CAPTURE_NEXT" | "CAPTURE_ACK" | "DICTATION_START" | "DICTATION_STOP" | "DICTATION_CANCEL";
export type Incoming = { id: string; text: string; source: "share" | "shortcut" };
type Result = { ok: boolean; item?: Incoming | null; text?: string; error?: string };
export const bridgeEvent = "focus-hybrid-native-bridge";

/** 한 요청의 응답만 받아 로그인 세대, 계정, 제한 시간, 화면 해제를 모두 확인한다. */
export function captureRequest(command: Command, ownerId: string, options: {
  id?: string; request?: string; signal?: AbortSignal;
} = {}): Promise<Result> {
  const session = captureAuthSession();
  const request = options.request ?? requestId();
  const signal = options.signal;
  const current = () => isCurrentAuthSession(session) && ownerId === useAuthStore.getState().user?.id;
  return new Promise(resolve => {
    const timeout = window.setTimeout(() => finish({ ok: false, error: "TIMEOUT" }),
      command === "DICTATION_START" ? 90000 : 5000);
    function finish(result: Result) {
      clearTimeout(timeout);
      window.removeEventListener(bridgeEvent, receive);
      signal?.removeEventListener("abort", abort);
      resolve(result);
    }
    function abort() { finish({ ok: false, error: "CANCELLED" }); }
    function receive(event: Event) {
      const detail = (event as CustomEvent).detail;
      if (detail?.type !== "REST_" + command + "_RESULT" || detail.requestId !== request) return;
      if (!current()) return abort();
      const result = detail.payload;
      finish(result && typeof result.ok === "boolean" ? result : { ok: false });
    }
    if (!current() || signal?.aborted) return abort();
    window.addEventListener(bridgeEvent, receive);
    signal?.addEventListener("abort", abort, { once: true });
    try {
      if (!postNativeBridgeMessage("REST_" + command + "_REQUEST", {
        requestId: request, payload: { ownerId, id: options.id },
      })) finish({ ok: false, error: "UNAVAILABLE" });
    } catch { finish({ ok: false, error: "UNAVAILABLE" }); }
  });
}
