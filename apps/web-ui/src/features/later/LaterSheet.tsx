import { useLayoutEffect, useRef, useState } from "react";
import { FiCalendar, FiCheck, FiStar, FiTrash2, FiX } from "react-icons/fi";
import type { LaterDecision, LaterThought } from "../../api/laterApi";
import { formatDateKey } from "../../utils/holidays";
import { isPlanDate } from "../thinking-space/thoughtPlanning";

type Action = LaterDecision | {kind:"suggest"};
type Props = {
  item: LaterThought;
  suggestion?: string | null;
  pending: Action["kind"] | null;
  error: string | null;
  onChoose: (decision: Action) => void;
  onClose: () => void;
};

/** AI 제안은 선택한 뒤에만 날짜 이동에 사용한다. 삭제는 원문과 기존 할 일을 보존한다. */
export function LaterSheet({ item, suggestion, pending, error, onChoose, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [useSuggestion, select] = useState(false);
  const [removing, setRemoving] = useState(false);
  const locked = !!pending;
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  function move(dateKey: string) {
    if (!locked && isPlanDate(dateKey)) onChoose({ kind:"move", dateKey, useSuggestion: !!suggestion && useSuggestion });
  }
  return <dialog ref={ref} className="later-sheet" aria-label={item.title}
    onCancel={event => { event.preventDefault(); if (!locked) onClose(); }}
    onClick={event => { if (!locked && event.target === event.currentTarget) onClose(); }}>
    <div className="later-sheet-body">
      <header><h2>{item.title}</h2>
        <button type="button" className="daylo-icon-button" aria-label="닫기" disabled={locked} onClick={onClose}><FiX /></button>
      </header>
      {error && <p role="alert">{error}</p>}
      {removing ? <>
        <p>나중에에서 삭제할까요? 원문은 활동 기록에 남아요.</p>
        <div className="later-confirm">
          <button disabled={locked} onClick={() => setRemoving(false)}>취소</button>
          <button disabled={locked} onClick={() => onChoose({ kind:"remove" })}>{locked ? "삭제 중…" : "삭제"}</button>
        </div>
      </> : <>
        {suggestion ? <div className="later-idea">
          <p>AI 제안 · {useSuggestion ? "제안한 첫걸음으로 옮겨요" : "원래 제목으로 옮겨요"}</p>
          <button disabled={locked} aria-pressed={useSuggestion} onClick={() => select(!useSuggestion)}>
            <span>{useSuggestion && <FiCheck aria-hidden="true" />}</span>{suggestion}
          </button>
        </div> : <div className="later-idea">
          <button disabled={locked} onClick={() => onChoose({ kind:"suggest" })}>
            <FiStar aria-hidden="true" />{pending === "suggest" ? "첫걸음을 찾는 중…" : "AI로 첫걸음 제안받기"}
          </button>
          <p>제안 요청 시 이 제목만 AI에 보내요.</p>
        </div>}
        <button className="daylo-primary-button" disabled={locked} onClick={() => move(formatDateKey(new Date()))}>
          {pending === "move" ? "옮기는 중…" : "오늘 할 일로 옮기기"}
        </button>
        <label className="later-date"><FiCalendar aria-hidden="true"/>날짜 지정
          <input type="date" aria-label="날짜 지정" disabled={locked} min="0001-01-01" max="9999-12-31"
            onChange={event => { move(event.currentTarget.value); event.currentTarget.value = ""; }}/>
        </label>
        <button className="later-remove" disabled={locked} onClick={() => setRemoving(true)}>
          <FiTrash2 aria-hidden="true"/>나중에에서 삭제
        </button>
      </>}
    </div>
  </dialog>;
}
