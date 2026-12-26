import type { ParsedBridgeMessage, SendBridgeResult } from "../types";

type CaptureInput = { ownerId: string; action: string; id: string };
type CaptureResult = { ok: boolean; error?: string; item?: unknown; text?: string };
export type CaptureRequest = (input: CaptureInput) => Promise<CaptureResult>;

/** 인증된 문서 한 곳에만 공유 원문과 받아쓰기 결과를 전달한다. */
export function createCaptureBridge(request?: CaptureRequest) {
  let owner: string | null = null;
  let generation = 0;
  let recording: string | null = null;

  /** 웹이 로그인 검증을 끝내고 기기에 인증을 반영한 시점부터 입력을 허용한다. */
  function authorize(ownerId: string) {
    if (owner !== ownerId) reset();
    owner = ownerId || null;
  }

  /** 문서·세션이 교체되면 대기 중이던 원문 응답을 폐기한다. */
  function reset() {
    if (owner && recording) {
      void request?.({ ownerId: owner, action: "CANCEL", id: recording }).catch(() => {});
    }
    recording = null;
    owner = null;
    generation++;
  }

  /** ACK는 사용자가 가져오거나 버리기로 한 항목에 대해서만 별도로 보낸다. */
  async function handle(message: ParsedBridgeMessage, send: SendBridgeResult) {
    const { type, requestId } = message;
    if (typeof type !== "string" || !/^REST_(CAPTURE_(NEXT|ACK)|DICTATION_(START|STOP|CANCEL))_REQUEST$/.test(type)) return false;
    if (typeof requestId !== "string" || !requestId.trim() || requestId.length > 128) return true;
    const reply = (payload: CaptureResult) => send({ type: type.replace(/REQUEST$/, "RESULT"), requestId, payload });
    const action = type.split("_")[2];
    const payload = message.payload as { ownerId?: unknown; id?: unknown } | undefined;
    const id = action === "START" || action === "NEXT" ? requestId : payload?.id;
    if (!request) reply({ ok: false, error: "UNAVAILABLE" });
    else if (!owner || payload?.ownerId !== owner) reply({ ok: false, error: "UNAUTHORIZED" });
    else if (typeof id !== "string" || !id.trim() || id.length > 128) reply({ ok: false, error: "FAILED" });
    else if (action === "START" && recording) reply({ ok: false, error: "BUSY" });
    else if ((action === "STOP" || action === "CANCEL") && recording !== id) reply({ ok: false, error: "FAILED" });
    else {
      const expected = generation;
      if (action === "START") recording = id;
      try {
        const result = await request({ ownerId: owner, action, id });
        reply(expected === generation ? result : { ok: false, error: "UNAUTHORIZED" });
      } catch {
        reply({ ok: false, error: "FAILED" });
      } finally {
        if (action === "START" && expected === generation) recording = null;
      }
    }
    return true;
  }

  return { authorize, reset, handle };
}
