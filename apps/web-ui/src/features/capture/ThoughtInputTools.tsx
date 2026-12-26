import { useContext, useEffect, useRef, useState } from "react";
import { FiMic, FiSquare, FiX } from "react-icons/fi";
import { useAuthStore } from "../../stores/useAuthStore";
import { requestId } from "../daylo/requestId";
import { captureRequest } from "./bridge";
import { CaptureInbox } from "./inbox";
import "./capture.css";

type Recording = { owner: string; id: string; controller: AbortController };
function cancel(active: Recording) {
  active.controller.abort();
  void captureRequest("DICTATION_CANCEL", active.owner, { id: active.id });
}

/** 기기가 지원할 때만 나타난다. 공유·받아쓰기는 초안에만 붙이고 사용자가 정리를 눌러야 AI로 전달한다. */
export function ThoughtInputTools({ onInsert, disabled }: {
  onInsert: (text: string) => boolean; disabled: boolean;
}) {
  const { incoming, acknowledge, voice } = useContext(CaptureInbox);
  const owner = useAuthStore(state => state.user?.id);
  const request = useRef<Recording | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const insert = useRef(onInsert);
  useEffect(() => { insert.current = onInsert; }, [onInsert]);
  useEffect(() => {
    return () => {
      if (request.current) cancel(request.current);
      request.current = null;
    };
  }, [disabled, owner]);
  async function record() {
    if (!owner || request.current) return;
    const start = { id: requestId(), owner, controller: new AbortController() };
    request.current = start;
    setRunning(true);
    setError("");
    const result = await captureRequest("DICTATION_START", owner, {
      request: start.id, signal: start.controller.signal,
    });
    if (request.current !== start) {
      if (!request.current) setRunning(false);
      return;
    }
    request.current = null;
    setRunning(false);
    if (result.ok && typeof result.text === "string" && result.text.trim()) {
      if (!insert.current(result.text.trim())) setError("글이 길어요. 입력한 내용을 줄여 주세요.");
    } else if (result.error !== "CANCELLED") {
      if (result.error === "TIMEOUT") cancel(start);
      setError(result.error === "DENIED" ? "설정에서 마이크와 음성 인식 권한을 확인해 주세요."
        : result.error === "UNAVAILABLE" ? "이 기기에서 한국어 온디바이스 음성 인식을 사용할 수 없어요."
        : "음성을 인식하지 못했어요. 다시 시도해 주세요.");
    }
  }
  function stop(discard: boolean) {
    const active = request.current;
    if (!active) return;
    if (discard) {
      request.current = null;
      setRunning(false);
      cancel(active);
    } else void captureRequest("DICTATION_STOP", active.owner, { id: active.id });
  }
  return <>
    {incoming && <div className="incoming-thought">
      <span>{incoming.text}</span>
      <button type="button" disabled={disabled || running} onClick={() => {
        if (!onInsert(incoming.text)) return setError("기존 초안을 먼저 정리하고 다시 시도해 주세요.");
        setError("");
        acknowledge(incoming.id);
      }}>가져오기</button>
      <button type="button" aria-label="공유한 항목 버리기" onClick={() => acknowledge(incoming.id)}><FiX /></button>
    </div>}
    {error && <span role="alert" className="capture-problem">{error}</span>}
    {voice && owner && <button type="button" className="dictation-control" disabled={disabled}
      aria-label={running ? "받아쓰기 마치기" : "음성으로 입력"} aria-pressed={running}
      onClick={() => running ? stop(false) : void record()}>{running ? <FiSquare /> : <FiMic />}</button>}
    {running && <button className="dictation-cancel" type="button" onClick={() => stop(true)}>받아쓰기 취소</button>}
  </>;
}
