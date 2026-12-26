import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FiEdit3, FiPlus, FiX } from "react-icons/fi";
import { captureAuthSession, isCurrentAuthSession } from "../../api/authSession";
import { requestGraphql } from "../../api/graphqlClient";
import { createThought, type CreateThoughtInput } from "../../api/thoughtApi";
import { SaveTodoResumeNoteDocument, TodoResumeNoteDocument } from "../../graphql/generated";
import { useAppNavigation } from "../../providers/AppNavigationProvider";
import { dailyLogByDateQueryKey } from "../../queries/daily-log/queries";
import { useThoughtScope } from "../../queries/thought/queries";
import { toast } from "../../stores";
import { formatDateKey } from "../../utils/holidays";
import { requestId } from "../daylo/requestId";
import { ActionPanel } from "./ActionPanel";

type Editor = { type: "capture" } | { type: "note"; todoId: string };
type Props = { dateKey: string; activeId?: string; repeatId: string | null; closeRepeat: () => void };
const noteKey = (scope: string | null, todoId: string) => ["daylo-resume-note", scope, todoId];

/** 메모는 타이머와 별도로 조회하며 홈의 집중·일시정지 전이를 실행하지 않는다. */
function useNote(todoId: string) {
  const scope = useThoughtScope();
  return useQuery({
    queryKey: noteKey(scope, todoId),
    queryFn: async ({ signal }) => (await requestGraphql(TodoResumeNoteDocument, { todoId }, { signal })).todoResumeNote ?? "",
    enabled: !!scope && !!todoId, gcTime: 0, retry: false, meta: { skipGlobalErrorToast: true },
  });
}

/** 집중 중 빠르게 보관한 원문은 집중을 마친 뒤 기존 미정리 목록에서 직접 정리한다. */
export function FocusTools({ activeId, dateKey, repeatId, closeRepeat }: Props) {
  const { goPage } = useAppNavigation();
  const [count, setCount] = useState(0);
  const [editor, setEditor] = useState<Editor | null>(null);
  const note = useNote(activeId ?? "");
  const editing: Editor | null = repeatId ? { type: "note", todoId: repeatId } : editor;
  function close() { setEditor(null); closeRepeat(); }
  return <>
    {activeId ? <div className="next-focus-tools">
      {note.data && <p>{note.data}</p>}
      <button className="daylo-text-button" onClick={() => setEditor({ type: "capture" })}>
        <FiPlus aria-hidden />떠오른 생각 남기기
      </button>
      <button className="daylo-text-button" onClick={() => setEditor({ type: "note", todoId: activeId })}>
        <FiEdit3 aria-hidden />다음 행동 메모
      </button>
    </div> : count > 0 && <div className="next-focus-tools">
      <button className="daylo-text-button" onClick={() => {
        setCount(0);
        goPage("/memo", { query: { mode: "pending" } });
      }}>집중 중 남긴 생각 {count}개 정리하기</button>
      <button className="daylo-icon-button" aria-label="정리 안내 닫기" onClick={() => setCount(0)}><FiX /></button>
    </div>}
    {editing && <FocusEditor key={editing.type === "note" ? editing.todoId : "capture"}
      editor={editing} dateKey={dateKey} close={close} onCapture={() => setCount(n => n + 1)} />}
  </>;
}

function FocusEditor({ editor, dateKey, close, onCapture }: {
  editor: Editor; dateKey: string; close: () => void; onCapture: () => void;
}) {
  const todoId = editor.type === "note" ? editor.todoId : "";
  const scope = useThoughtScope();
  const client = useQueryClient();
  const note = useNote(todoId);
  const [draft, setDraft] = useState<{ text: string; expectedText: string }>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [conflict, setConflict] = useState(false);
  const attempted = useRef<CreateThoughtInput | null>(null);
  const locked = useRef(false);
  const value = draft?.text ?? note.data ?? "";
  const text = value.trim();
  const canSave = todoId ? note.isSuccess && !conflict && !!draft && text !== draft.expectedText : !!text;
  const title = todoId ? "다음 행동 메모" : "떠오른 생각 남기기";
  async function save() {
    if (!scope || !canSave || locked.current) return;
    locked.current = true;
    setBusy(true);
    setFailed(false);
    const session = captureAuthSession();
    try {
      if (todoId) {
        const result = await requestGraphql(SaveTodoResumeNoteDocument, { todoId, text, expectedText: draft!.expectedText, dateKey });
        if (!isCurrentAuthSession(session)) return;
        client.setQueryData(noteKey(scope,todoId), result.saveTodoResumeNote);
        await client.invalidateQueries({ queryKey: dailyLogByDateQueryKey(dateKey) });
      } else {
        // 응답 유실 후 자정이나 시간대가 바뀌어도 같은 원문은 처음 보낸 요청을 그대로 재사용한다.
        if (attempted.current?.sourceText !== text) {
          const today = formatDateKey(new Date());
          attempted.current = { clientRecordId: requestId(), sourceText: text, recordedDateKey: today,
            targetDateKey: today, targetPageId: null, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", mode: "current" };
        }
        await createThought(attempted.current);
        if (!isCurrentAuthSession(session)) return;
        onCapture();
        void client.invalidateQueries({ queryKey: ["daylo-thought", scope] });
        void client.invalidateQueries({ queryKey: ["daylo-activity", scope] });
      }
      if (!isCurrentAuthSession(session)) return;
      toast.show({ type: "positive", message: todoId ? text ? "메모를 저장했어요." : "메모를 지웠어요." : "미정리 생각에 저장했어요." });
      close();
    } catch (error) {
      if (!isCurrentAuthSession(session)) return;
      if (error instanceof Error && "graphQLCode" in error && error.graphQLCode === "RESUME_NOTE_CONFLICT") {
        setConflict(true);
        void client.invalidateQueries({ queryKey: dailyLogByDateQueryKey(dateKey) });
        void client.invalidateQueries({ queryKey: noteKey(scope,todoId) });
      } else setFailed(true);
    } finally {
      setBusy(false);
      locked.current = false;
    }
  }
  return <ActionPanel title={title} busy={busy} close={close}>
    {todoId && note.isError ? <p role="alert">메모를 불러오지 못했어요.
      <button className="daylo-text-button" onClick={() => void note.refetch()}>다시 시도</button></p> : <>
      <p>{todoId ? "다음에 집중을 시작하면 이 메모를 보여 드려요." : "집중 시간은 계속 기록해요. 생각은 AI에 보내지 않고 원문만 저장해요."}</p>
      <input aria-label={title} type="text" value={value} onChange={e => {
        // 다른 기기의 변경이 재조회되어도 현재 편집을 시작한 값은 그대로 둔다.
        setDraft({ text: e.target.value, expectedText: draft?.expectedText ?? note.data ?? "" });
      }}
        maxLength={todoId ? 160 : 8000} disabled={busy || (!!todoId && !note.isSuccess)}
        placeholder={todoId ? "어디부터 이어갈까요?" : "잊기 전에 적어 두세요"}
        onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) void save(); }} />
      {failed && <p role="alert">저장하지 못했어요. 다시 시도해 주세요.</p>}
      {conflict && <p role="alert">다른 곳에서 날짜나 메모가 바뀌었어요. 작성한 내용을 복사하고 해당 할 일을 다시 열어 주세요.</p>}
      <button className="daylo-primary-button" disabled={busy || !canSave} onClick={() => void save()}>
        {busy ? "저장 중…" : todoId ? text ? "메모 저장" : "메모 지우기" : "원문만 저장"}
      </button>
    </>}
  </ActionPanel>;
}
