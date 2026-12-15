import { createPortal } from "react-dom";
import { FiCheck, FiX } from "react-icons/fi";
import { useDialogFocus } from "../../hooks/useDialogFocus";
import { useSheetViewport } from "../../hooks/useSheetViewport";
import { useBreakdownDraft, type BreakdownTarget } from "./useBreakdownDraft";
import "./breakdown.css";

/** 할 일 메뉴 또는 추천 버튼에서 연다. 제목 전송을 확인하고 선택·수정한 하위 항목만 적용한다. */
export function BreakdownSheet(props: BreakdownTarget & { onClose: () => void }) {
  const draft = useBreakdownDraft(props);
  const applying = draft.pending === "apply";
  const close = () => { if (!applying) props.onClose(); };
  const panel = useDialogFocus(props.todo.id, true, close);
  useSheetViewport(panel);
  const reviewing = draft.rows.length > 0;
  const pending = !!draft.pending;
  const locked = pending || draft.unconfirmed;

  return createPortal(
    <div className="action-sheet-overlay" onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <section ref={panel} role="dialog" aria-modal="true" aria-label="작게 나누기" tabIndex={-1}
        className="action-sheet-panel daylo-breakdown" aria-busy={pending}
        onKeyDown={event => { if (event.nativeEvent.isComposing) event.stopPropagation(); }}>
        <header>
          <h2 className="action-sheet-panel__title">{props.todo.content}</h2>
          <button className="daylo-icon-button" aria-label="닫기" disabled={applying} onClick={close}><FiX /></button>
        </header>
        <div className="daylo-breakdown-body">
          {!reviewing && !draft.empty && <p>이 할 일의 제목만 OpenAI에 보내요.<br />재시도용 제안은 24시간 후 만료돼요.</p>}
          {draft.rows.map(({title, selected}, index) => (
            <div key={index} className="daylo-breakdown-row">
              <button role="checkbox" className={`daylo-check ${selected ? "is-done" : ""}`} disabled={locked}
                aria-label={`하위 할 일 ${index + 1} 선택`} aria-checked={selected}
                onClick={() => draft.edit(index, {selected: !selected})}>
                <span>{selected && <FiCheck aria-hidden />}</span>
              </button>
              <input aria-label={`하위 할 일 ${index + 1}`} maxLength={160} value={title} readOnly={locked}
                onChange={event => draft.edit(index, {title: event.currentTarget.value})} />
            </div>
          ))}
          {draft.empty && <p role="status">더 나눌 단계가 없어요.</p>}
          {(draft.error || draft.invalid) && <p role="alert">{draft.error || draft.invalid}</p>}
        </div>
        <footer>
          <button className={reviewing ? "daylo-text-button" : "daylo-primary-button"} disabled={locked}
            onClick={() => draft.submit("suggest")}>
            {draft.pending === "suggest" ? "나누는 중…" : draft.error && !reviewing ? "다시 시도" : reviewing || draft.empty ? "다시 만들기" : "AI로 나누기"}
          </button>
          {reviewing && <button className="daylo-primary-button" disabled={pending || (!draft.unconfirmed && (!draft.selected || !!draft.invalid))}
            onClick={() => draft.submit("apply")}>
            {applying ? "적용 중…" : draft.unconfirmed ? "저장 확인" : `선택한 ${draft.selected}개 적용`}
          </button>}
        </footer>
      </section>
    </div>,
    document.body,
  );
}
