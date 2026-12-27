import type { ParsedBridgeMessage, SendBridgeResult } from "../types";

type CaptureInput = { ownerId: string; action: string; id: string; generation?: number;
  month?: string; format?: "md" | "pdf"; text?: string };
type CaptureResult = { ok: boolean; error?: string; item?: unknown; text?: string };
export type CaptureRequest = (input: CaptureInput) => Promise<CaptureResult>;

/** 인증된 문서 한 곳에만 공유 원문과 받아쓰기 결과를 전달한다. */
export function createCaptureBridge(request?: CaptureRequest) {
  let owner: string | null = null;
  let generation = 0;
  let sequence = 0;
  let exporting: string | null = null;
  let recording: { id: string; generation: number; send: SendBridgeResult; state: "active" | "stopping" | "cancelled" } | null = null;

  /** 같은 요청 ID가 재사용돼도 해당 녹음을 시작한 문서의 송신자만 사용한다. */
  function progress(event: unknown) {
    if (!owner || !recording || recording.state !== "active" || !event || typeof event !== "object") return;
    const { id, generation, level, text } = event as Record<string, unknown>;
    if (id !== recording.id || generation !== recording.generation) return;
    const type = "RN_DICTATION_PROGRESS";
    if (typeof level === "number" && Number.isFinite(level) && level >= 0 && level <= 1) {
      recording.send({ type, requestId: recording.id, payload: { level } });
    } else if (typeof text === "string" && text.length > 0 && text.length <= 8000) {
      recording.send({ type, requestId: recording.id, payload: { text } });
    }
  }

  /** 웹이 로그인 검증을 끝내고 기기에 인증을 반영한 시점부터 입력을 허용한다. */
  function authorize(ownerId: string) {
    if (owner !== ownerId) reset();
    owner = ownerId || null;
  }

  /** 문서·세션이 교체되면 대기 중이던 원문 응답을 폐기한다. */
  function reset() {
    if (owner && recording) {
      void request?.({ ownerId: owner, action: "CANCEL", id: recording.id }).catch(() => {});
    }
    if (owner && exporting) {
      void request?.({ ownerId: owner, action: "CANCEL_EXPORT", id: exporting }).catch(() => {});
    }
    exporting = null;
    recording = null;
    owner = null;
    generation++;
  }

  /** ACK는 사용자가 가져오거나 버리기로 한 항목에 대해서만 별도로 보낸다. */
  async function handle(message: ParsedBridgeMessage, send: SendBridgeResult) {
    const { type, requestId } = message;
    if (typeof type !== "string" || !/^REST_(CAPTURE_(NEXT|ACK|EXPORT)|DICTATION_(START|STOP|CANCEL))_REQUEST$/.test(type)) return false;
    if (typeof requestId !== "string" || !requestId.trim() || requestId.length > 128) return true;
    const reply = (payload: CaptureResult) => send({ type: type.replace(/REQUEST$/, "RESULT"), requestId, payload });
    const action = type.split("_")[2];
    const payload = message.payload as { ownerId?: unknown; id?: unknown; month?: unknown; format?: unknown; text?: unknown } | undefined;
    const id = action === "START" || action === "NEXT" || action === "EXPORT" ? requestId : payload?.id;
    if (!request) reply({ ok: false, error: "UNAVAILABLE" });
    else if (!owner || payload?.ownerId !== owner) reply({ ok: false, error: "UNAUTHORIZED" });
    else if (typeof id !== "string" || !id.trim() || id.length > 128) reply({ ok: false, error: "FAILED" });
    else if (action === "START" && recording) reply({ ok: false, error: "BUSY" });
    else if ((action === "STOP" || action === "CANCEL") && recording?.id !== id) reply({ ok: false, error: "FAILED" });
    else {
      const expected = generation;
      const input: CaptureInput = { ownerId: owner, action, id };
      if (action === "EXPORT") {
        const { month, format, text } = payload;
        if (exporting || typeof month !== "string" || !/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(month) ||
            (format !== "pdf" && format !== "md") || typeof text !== "string" || text.length > 200000 || !text.trim()) {
          reply({ ok:false, error:exporting ? "BUSY" : "FAILED" });
          return true;
        }
        exporting = id;
        Object.assign(input, { month, format, text });
      } else if (action === "START") {
        input.generation = ++sequence;
        recording = { id, generation: input.generation, send, state: "active" };
      } else if (recording && action === "CANCEL") {
        recording.state = "cancelled";
      } else if (recording?.state === "active" && action === "STOP") {
        recording.state = "stopping";
      }
      try {
        const result = await request(input);
        if (expected !== generation) reply({ ok: false, error: "UNAUTHORIZED" });
        else if (action === "START" && recording?.state === "cancelled") reply({ ok: false, error: "CANCELLED" });
        else reply(result);
      } catch {
        reply({ ok: false, error: "FAILED" });
      } finally {
        if (action === "START" && expected === generation) recording = null;
        if (action === "EXPORT" && expected === generation) exporting = null;
      }
    }
    return true;
  }

  return { authorize, reset, handle, progress };
}
