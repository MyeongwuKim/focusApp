import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { isBackendAvailabilityError } from "../../api/backendConnectivity";
import { captureAuthSession, isCurrentAuthSession } from "../../api/authSession";
import { applyTodoBreakdown, suggestTodoBreakdown, type DailyLogTodo } from "../../api/dailyLogApi";
import { dailyLogByDateQueryKey, syncExternalDailyLogPayload } from "../../queries/daily-log";
import { requestId } from "./requestId";

type Draft = { title: string; selected: boolean };
export type BreakdownTarget = {
  dateKey: string;
  revision: number;
  todo: Pick<DailyLogTodo, "id" | "content" | "subtasks">;
  onSaved: () => void;
};

function normalized(title: string) {
  return title.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

/** 시트에서만 제안을 편집하고 사용자가 적용하면 서버가 반환한 날짜 기록으로 캐시를 갱신한다. */
export function useBreakdownDraft({ dateKey, revision, todo, onSaved }: BreakdownTarget) {
  const client = useQueryClient();
  const [session] = useState(captureAuthSession);
  const [rows, setRows] = useState<Draft[]>([]);
  const [empty, setEmpty] = useState(false);
  const [error, setError] = useState("");
  // 저장 결과가 불확실한 동안에는 재조회로 revision이 바뀌어도 원래 요청을 그대로 확인한다.
  const [unconfirmed, setUnconfirmed] = useState<{ id: string; revision: number } | null>(null);
  const active = useRef<AbortController | null>(null);
  const attempt = useRef<{ signature: string; id: string } | null>(null);
  const existing = (todo.subtasks ?? []).map(step => normalized(step.title));
  const titles = rows.filter(row => row.selected).map(row => row.title.trim());
  const combined = [...existing, ...titles.map(normalized)];
  const invalid = combined.length > 7 ? "하위 할 일은 총 7개까지 추가할 수 있어요."
    : titles.includes("") ? "선택한 할 일의 제목을 입력해 주세요."
    : titles.some(title => normalized(title) === normalized(todo.content)) || new Set(combined).size < combined.length ? "같은 제목이 있어요. 수정하거나 선택을 해제해 주세요." : "";
  const input = { dateKey, todoId: todo.id };

  // 시트를 떠나면 제안 요청을 취소한다. 이미 전송한 저장은 응답을 받아 원래 날짜에 반영한다.
  useEffect(() => () => active.current?.abort(), []);
  const mutation = useMutation({
    retry: false, networkMode: "always", gcTime: 0,
    mutationFn: async ({ kind, id, signal, expectedRevision }: { kind: "suggest" | "apply"; id: string; signal: AbortSignal; expectedRevision: number }) => {
      if (signal.aborted || !isCurrentAuthSession(session)) return;
      const params = { ...input, expectedRevision, requestId: id };
      if (kind === "apply") {
        const log = await applyTodoBreakdown({ ...params, titles });
        if (!isCurrentAuthSession(session)) return;
        await syncExternalDailyLogPayload(client, log);
        if (!signal.aborted && isCurrentAuthSession(session)) onSaved();
        return;
      }
      const suggestions = await suggestTodoBreakdown(params, signal);
      if (signal.aborted || !isCurrentAuthSession(session)) return;
      const additions = suggestions.filter(title => !existing.includes(normalized(title)));
      setEmpty(!additions.length);
      // 재생성 결과가 비어 있으면 이전 편집본을 지우지 않는다.
      if (additions.length) setRows(additions.map((title, i) => ({ title, selected: i + existing.length < 7 })));
      attempt.current = null;
    },
    onError: (reason, { kind, signal, id, expectedRevision }) => {
      if (!isCurrentAuthSession(session)) return;
      if (signal.aborted && kind === "suggest") return;
      const uncertain = kind === "apply" && isBackendAvailabilityError(reason);
      if (!signal.aborted) setUnconfirmed(uncertain ? { id, revision: expectedRevision } : null);
      // 서버가 보낸 한국어 안내만 노출하고 네트워크·내부 예외는 원문을 표시하지 않는다.
      const message = reason instanceof Error ? reason.message : "";
      if (!signal.aborted) {
        setError(uncertain ? "저장 결과를 확인하지 못했어요. 연결을 확인해 주세요."
          : /^[가-힣]/.test(message) ? message : "연결을 확인하고 다시 시도해 주세요.");
      }
      void client.invalidateQueries({ queryKey: dailyLogByDateQueryKey(dateKey), exact: true });
    },
    onSettled: () => { active.current = null; },
  });

  /** 입력이 동일한 재시도만 이전 요청 ID를 사용하고 성공 후 다시 만들기는 새 요청으로 구분한다. */
  function submit(kind: "suggest" | "apply") {
    if (active.current || !isCurrentAuthSession(session)) return;
    if (unconfirmed ? kind !== "apply" : kind === "apply" && (invalid || !titles.length)) return;
    setError("");
    setEmpty(false);
    const signature = JSON.stringify([kind, revision, kind === "apply" ? titles : null]);
    if (attempt.current?.signature !== signature) attempt.current = { signature, id: requestId() };
    active.current = new AbortController();
    mutation.mutate({
      kind, id: unconfirmed?.id ?? attempt.current.id, expectedRevision: unconfirmed?.revision ?? revision,
      signal: active.current.signal,
    });
  }

  /** 체크 해제한 제목도 편집본에 남겨 다시 선택할 수 있게 한다. */
  function edit(index: number, change: Partial<Draft>) {
    setRows(previous => previous.map((row, i) => i === index ? { ...row, ...change } : row));
    setError("");
  }

  return { rows, selected: titles.length, invalid, error, empty, edit, submit, unconfirmed: !!unconfirmed,
    pending: mutation.isPending ? mutation.variables.kind : null };
}
