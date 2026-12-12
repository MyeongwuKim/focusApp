import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { addTodoToPage } from "../../api/dailyLogApi";
import { fetchThoughtStatus } from "../../api/thoughtApi";
import { syncExternalDailyLogPayload } from "../../queries";
import { isThoughtSessionCurrent, readThoughtSession, removeThoughtDraft, restoreThoughtDraft, thoughtDraftKey, type ThoughtDraft } from "./thoughtDraft";
import { isAiFailure } from "./useThinkingDraft";

const TITLE_LIMIT = 160;

type Props = {
  draft: ThoughtDraft;
  scope: string;
  dateLabel: string;
  previousTarget: boolean;
  onCancel: () => void;
  onAdded: (date: string, page: string | null) => void;
};

/** AI 실패가 확정된 원문은 그대로 두고 편집한 제목 한 건만 현재 페이지에 추가한다. */
export function ManualTaskEditor({ draft, scope, dateLabel, previousTarget, onCancel, onAdded }: Props) {
  const client = useQueryClient();
  const [title, setTitle] = useState(() => draft.sourceText.trim().replace(/\s+/g, " "));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const composing = useRef(false);
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const content = title.trim().replace(/\s+/g, " ");
  const tooLong = content.length > TITLE_LIMIT;
  const { targetDateKey: dateKey, targetPageId: pageId, recordId } = draft;

  async function save(event: FormEvent) {
    event.preventDefault();
    const session = readThoughtSession();
    if (!session || session.scope !== scope || !recordId || pending.current || composing.current || !content || tooLong) return;
    pending.current = true;
    setSaving(true);
    setError("");
    try {
      // 다른 화면에서 이미 정리한 기록이면 같은 원문을 다시 추가하지 않는다.
      const latest = await fetchThoughtStatus(recordId);
      if (!mounted.current || !isThoughtSessionCurrent(session)) return;
      if (!isAiFailure(latest)) {
        setError("정리 상태가 바뀌었어요. 취소 후 정리 결과를 확인해 주세요.");
        return;
      }
      const log = await addTodoToPage({ dateKey, ...(pageId ? { pageId } : {}), content });
      if (!isThoughtSessionCurrent(session)) return;
      const key = thoughtDraftKey(scope);
      if (restoreThoughtDraft(key, draft).clientRecordId === draft.clientRecordId) removeThoughtDraft(key);
      await syncExternalDailyLogPayload(client, log);
      if (mounted.current && isThoughtSessionCurrent(session)) onAdded(dateKey, pageId ?? log.pages?.[0]?.id ?? null);
    } catch {
      if (mounted.current && isThoughtSessionCurrent(session)) setError("저장 여부를 확인하지 못했어요. 다시 추가하기 전에 할 일 페이지를 확인해 주세요.");
    } finally {
      pending.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  return (
    <form className="daylo-thinking-space" onSubmit={save}>
      <p className="daylo-thought-privacy">{dateLabel}</p>
      <div className="daylo-thought-editor" data-text={title}>
        <textarea autoFocus aria-label="할 일 제목" value={title} disabled={saving} aria-invalid={tooLong || undefined}
          placeholder="할 일 제목" onChange={event => setTitle(event.target.value)}
          onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} />
      </div>
      <div className="daylo-thought-footer">
        {tooLong && <p className="daylo-thought-feedback is-error" role="alert">제목을 {TITLE_LIMIT}자 이내로 줄여 주세요.</p>}
        {error && <p className="daylo-thought-feedback is-error" role="alert">{error}</p>}
        <p className="daylo-thought-privacy">원문은 활동 기록에 남고 이 제목으로 할 일 하나를 추가해요.</p>
        <div className="daylo-thought-controls">
          <button className="daylo-thought-submit" disabled={saving || !content || tooLong}>{saving ? "추가 중…" : previousTarget ? "원래 페이지에 추가" : "현재 페이지에 추가"}</button>
          <button type="button" className="daylo-thought-secondary" disabled={saving} onClick={onCancel}>취소</button>
        </div>
      </div>
    </form>
  );
}
