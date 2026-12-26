import { useContext, useEffect, useRef, useState } from "react";
import { FiCheck, FiMic, FiX } from "react-icons/fi";
import { useAuthStore } from "../../stores/useAuthStore";
import { DayloPip } from "../daylo/DayloPip";
import { requestId } from "../daylo/requestId";
import { bridgeEvent, captureRequest, dictate, type Recording } from "./bridge";
import { CaptureInbox } from "./inbox";
import "./capture.css";

const errors: Record<string, string> = {
  DENIED: "설정에서 마이크와 음성 인식 권한을 확인해 주세요.",
  UNAVAILABLE: "이 기기에서 한국어 온디바이스 음성 인식을 사용할 수 없어요.",
  UNAUTHORIZED: "로그인 정보를 확인하지 못했어요. 앱을 다시 열어 주세요.",
  BUSY: "이전 받아쓰기를 마치는 중이에요. 잠시 후 다시 시도해 주세요.",
  DICTATION_DISABLED: "아이폰 설정의 일반 → 키보드에서 받아쓰기를 켜 주세요.",
  LANGUAGE_MISSING: "기기에 한국어 받아쓰기 데이터가 설치되지 않았어요.",
  MICROPHONE: "마이크를 시작할 수 없어요. 통화나 다른 녹음을 종료해 주세요.",
  START_INTERRUPTED: "아이폰 음성 인식 서비스가 중단됐어요. 다시 시도해 주세요.",
  NO_SPEECH: "음성이 들리지 않았어요. 다시 말해 주세요.",
  TIMEOUT: "받아쓰기 응답이 늦어졌어요. 다시 시도해 주세요.",
};

function cancel(active: Recording) {
  active.controller.abort();
  void captureRequest("DICTATION_CANCEL", active.owner, { id: active.id });
}

/** 기기가 지원할 때만 나타난다. 공유·받아쓰기는 초안에만 붙이고 사용자가 정리를 눌러야 AI로 전달한다. */
export function ThoughtInputTools({ onInsert, onPreview, remaining, disabled }: {
  remaining: number;
  onPreview: (text: string | null) => void;
  onInsert: (text: string) => boolean; disabled: boolean;
}) {
  const { incoming, acknowledge, voice } = useContext(CaptureInbox);
  const owner = useAuthStore(state => state.user?.id);
  const request = useRef<Recording | null>(null);
  const [phase, setPhase] = useState<"idle" | "preparing" | "listening" | "finishing" | "review">("idle");
  const [levels, setLevels] = useState<number[]>([]);
  const [seconds, setSeconds] = useState(0);
  const [finalText, setFinalText] = useState("");
  const running = phase !== "idle";
  useEffect(() => {
    if (phase !== "listening" || voice !== "live") return;
    const began = performance.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((performance.now() - began) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [phase, voice]);
  const [error, setError] = useState("");
  const insert = useRef(onInsert);
  useEffect(() => { insert.current = onInsert; }, [onInsert]);
  useEffect(() => {
    function discard() {
      const active = request.current;
      request.current = null;
      if (active) cancel(active);
      setFinalText("");
      onPreview(null);
      setPhase("idle");
    }
    function visibility() { if (document.hidden) discard(); }
    function appState(event: Event) {
      const detail = (event as CustomEvent).detail;
      if (detail?.type === "RN_APP_STATE_CHANGED" && detail.payload?.state === "background") discard();
    }
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener(bridgeEvent, appState);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener(bridgeEvent, appState);
      discard();
    };
  }, [disabled, owner, onPreview]);

  function close(text = "") {
    request.current = null;
    setFinalText("");
    onPreview(null);
    setPhase("idle");
    if (text && !insert.current(text)) setError("글이 길어요. 입력한 내용을 줄여 주세요.");
  }
  async function record() {
    if (!owner || request.current) return;
    const start: Recording = { id: requestId(), owner, controller: new AbortController(), stopping: false };
    request.current = start;
    function prepare() {
      setPhase(voice === "live" ? "preparing" : "listening");
      setSeconds(0);
      setLevels([]);
      onPreview("");
    }
    prepare();
    setError("");
    const result = await dictate(start, voice === "live", remaining, ({ level, text }) => {
      if (voice !== "live" || request.current !== start) return;
      setPhase("listening");
      if (level !== undefined) setLevels(previous => [...previous.slice(-20), level]);
      if (text !== undefined) onPreview(text);
    }, prepare);
    if (request.current !== start) return;
    request.current = null;
    if (result.ok && typeof result.text === "string" && result.text.trim()) {
      const text = result.text.trim();
      // 분량 초과 때만 복사를 위해 미리보기를 남긴다.
      if (text.length > remaining) {
        setFinalText(text);
        onPreview(text);
        setPhase("review");
      } else close(text);
    } else {
      close();
      if (result.error === "CANCELLED") return;
      if (voice !== "live" && result.error === "TIMEOUT") cancel(start);
      setError(errors[result.error ?? ""] ?? "받아쓰기를 완료하지 못했어요. 다시 시도해 주세요.");
    }
  }
  function stop(discard: boolean) {
    const active = request.current;
    if (!active) return close(discard ? "" : finalText);
    if (discard || active.waiting) {
      close();
      cancel(active);
    } else if (!active.stopping) {
      active.stopping = true;
      setPhase("finishing");
      void captureRequest("DICTATION_STOP", active.owner, { id: active.id });
    }
  }
  if (running) {
    const label = phase === "preparing" ? "준비 중" : phase === "finishing" ? "마치는 중" :
      phase === "review" ? "확인해 주세요" : voice === "live" ? "듣고 있어요" : "받아쓰기 중";
    const listening = phase === "listening" && voice === "live";
    const overflow = phase === "review" && finalText.length > remaining;
    return <>
      {overflow && <span role="alert" className="capture-problem">8,000자를 초과했어요. 필요한 문장을 복사한 뒤 취소해 주세요.</span>}
      <div className="dictation-bar">
        <button type="button" aria-label="받아쓰기 취소" onClick={() => stop(true)}><FiX /></button>
        <DayloPip className="dictation-pip" expression={phase === "listening" ? "focus" : "idle"} />
        <span role="status" className={listening ? "dictation-sr" : "dictation-label"}>{label}</span>
        {listening && <>
          <div className="dictation-wave" aria-hidden="true">
            {Array.from({ length: 21 }, (_, i) => {
              const level = levels[i + levels.length - 21] ?? 0;
              return <i key={i} style={{ height: 3 + level * 25 }} />;
            })}
          </div>
          <span className="dictation-time">{String(Math.floor(seconds / 60)).padStart(2, "0")}:{String(seconds % 60).padStart(2, "0")}</span>
        </>}
        <button type="button" aria-label="받아쓰기 마치기" disabled={overflow || phase === "preparing" || phase === "finishing"}
          onClick={() => stop(false)}><FiCheck /></button>
      </div>
    </>;
  }
  return <>
    {incoming && <div className="incoming-thought">
      <span>{incoming.text}</span>
      <button type="button" disabled={disabled} onClick={() => {
        if (!onInsert(incoming.text)) return setError("기존 초안을 먼저 정리하고 다시 시도해 주세요.");
        setError("");
        acknowledge(incoming.id);
      }}>가져오기</button>
      <button type="button" aria-label="공유한 항목 버리기" onClick={() => acknowledge(incoming.id)}><FiX /></button>
    </div>}
    {error && <span role="alert" className="capture-problem">{error}</span>}
    {voice && owner && <button type="button" className="dictation-control" disabled={disabled}
      aria-label="음성으로 입력" onClick={() => void record()}><FiMic /></button>}
  </>;
}
