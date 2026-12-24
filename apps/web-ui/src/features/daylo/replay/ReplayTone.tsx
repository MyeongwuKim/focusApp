import { useEffect, useRef, useState } from "react";
import type { Tone } from "./narration";
import { requestScript, type ScriptInput, type ScriptLines } from "./replayScript";
import "./replayTone.css";

const tones = { plain: "담백한", playful: "유쾌한", warm: "따뜻한", chic: "시크한" } as const;

/** 동의는 현재 보이는 기간·말투·스타일 한 조합에만 적용한다. 취소한 요청은 나중에 끝나도 무시한다. */
export function ReplayTone({ input, applied, choose, apply }: {
  input: ScriptInput; applied: boolean; choose: (tone: Tone) => void; apply: (lines: ScriptLines | null) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  useEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, []);

  function dismiss() {
    pending.current?.abort();
    pending.current = null;
    setBusy(false);
    dialog.current?.close();
  }

  async function generate() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    setBusy(true);
    setFailure("");
    try {
      const lines = await requestScript(input, controller.signal);
      if (pending.current !== controller || controller.signal.aborted) return;
      apply(lines);
    } catch (error) {
      if (pending.current === controller) {
        setFailure(error instanceof Error && error.message === "REPLAY_LIMIT"
          ? "다른 AI 요청이 진행 중이거나 일일 한도에 도달했어요."
          : "AI 대본을 만들지 못했어요.");
      }
    } finally {
      window.clearTimeout(timeout);
      if (pending.current === controller) dismiss();
    }
  }

  return <>
    <div className="rp-tones" role="group" aria-label="이야기 분위기">
      {(Object.keys(tones) as Tone[]).map(tone => <button key={tone} aria-pressed={tone === input.tone}
        onClick={() => choose(tone)}>{tones[tone]}</button>)}
      <button className="rp-ai" onClick={() => dialog.current?.showModal()}>{applied ? "AI 적용됨" : "AI 대본"}</button>
    </div>
    {failure && <div className="rp-script-error" role="status">{failure} 기본 대본으로 볼 수 있어요.</div>}
    <dialog ref={dialog} className="rp-consent" aria-label="AI 대본 만들기"
      onCancel={event => { event.preventDefault(); event.stopPropagation(); dismiss(); }} onKeyDown={event => event.stopPropagation()}>
      <h2>{applied ? "AI 대본 적용 중" : "AI 대본 만들기"}</h2>
      <p>{input.start} — {input.end} · {tones[input.tone]} 분위기</p>
      <p>일별 완료 수와 집중 시간을 Daylo 서버에서 집계해요. OpenAI에는 요약 통계와 연출 정보만 보내며 할 일 제목과 메모는 보내지 않아요.</p>
      <p>다른 AI 기능과 하루 사용 한도를 공유해요. 같은 대본은 서버에서 최대 24시간 재사용해요. 일부 장면에는 기본 문구가 나올 수 있어요.</p>
      <button className="rp-confirm" disabled={busy} onClick={() => {
        if (applied) { apply(null); dismiss(); }
        else void generate();
      }}>{busy ? "대본을 쓰고 있어요…" : applied ? "기본 대본 사용" : "동의하고 만들기"}</button>
      <button onClick={dismiss}>{busy ? "기다리지 않고 닫기" : "취소"}</button>
    </dialog>
  </>;
}
