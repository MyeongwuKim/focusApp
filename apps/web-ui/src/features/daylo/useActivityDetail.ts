import { useRef } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { carryTodos, fetchDailyRecap, fetchTodoCarries, generateDailyRecap, undoTodoCarry } from "../../api/activityApi";
import type { ActivityCarryFragment, CarryTodosInput } from "../../graphql/generated";
import { reconcileThoughtQueries, useThoughtScope } from "../../queries/thought/queries";
import { isThoughtSessionCurrent, readThoughtSession, type ThoughtSession } from "../thinking-space/thoughtDraft";
type CarrySelection = Pick<CarryTodosInput, "targetDateKey" | "targetPageId" | "todoIds" | "suggestions" | "thoughtSuggestionId">;

type Operation = (
  | { kind: "generate" }
  | { kind: "carry"; input: CarryTodosInput }
  | { kind: "undo"; receipt: ActivityCarryFragment }
) & { session: ThoughtSession };

function requestId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  // 비보안 컨텍스트의 WebView도 UUID 형식을 유지한다.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(bytes, (byte, i) => ([4, 6, 8, 10].includes(i) ? "-" : "") + byte.toString(16).padStart(2, "0")).join("");
}

/** 날짜와 사용자별로 저장된 회고·이월 기록을 분리하고 명시적 변경 작업을 한 번에 하나로 제한한다. */
export function useActivityDetail(dateKey: string) {
  const client = useQueryClient();
  const scope = useThoughtScope();
  const key = ["daylo-activity", scope, dateKey];
  const recapKey = [...key, "recap"];
  const recap = useQuery({
    queryKey: recapKey,
    queryFn: ({ signal }) => fetchDailyRecap(dateKey, signal),
    enabled: !!scope, staleTime: 0, meta: { skipGlobalErrorToast: true },
  });
  const history = useQuery({
    queryKey: [...key, "history"],
    queryFn: ({ signal }) => fetchTodoCarries(dateKey, signal),
    enabled: !!scope, staleTime: 0, meta: { skipGlobalErrorToast: true },
  });
  const pending = useIsMutating({ mutationKey: key }) > 0;
  const attempt = useRef<{ signature: string; id: string } | null>(null);
  const action = useMutation({
    mutationKey: key,
    retry: false,
    networkMode: "always",
    mutationFn: async (op: Operation) => {
      if (!isThoughtSessionCurrent(op.session)) throw new Error("세션이 변경됐어요.");
      if (op.kind === "generate") {
        const result = await generateDailyRecap(dateKey);
        if (isThoughtSessionCurrent(op.session)) client.setQueryData(recapKey, result);
      } else if (op.kind === "carry") {
        await carryTodos(op.input);
      } else {
        await undoTodoCarry(op.receipt.id);
      }
      return op.kind;
    },
    // 응답만 유실됐을 수 있으므로 실패 후에도 서버 상태를 확인한다.
    onSettled: async (_result, _error, op) => {
      if (!isThoughtSessionCurrent(op.session)) return;
      if (op.kind === "generate") return client.invalidateQueries({ queryKey: recapKey });
      const destination = op.kind === "carry" ? op.input.targetDateKey : op.receipt.targetDateKey;
      await Promise.all([
        reconcileThoughtQueries(client, [dateKey, destination]),
        client.invalidateQueries({ queryKey: ["daylo-activity", scope] }),
      ]);
    },
  });

  function sessionForAction() {
    const session = readThoughtSession();
    return session?.scope === scope && !client.isMutating({ mutationKey: key }) ? session : null;
  }
  function generate() {
    const session = sessionForAction();
    if (session) action.mutate({ kind: "generate", session });
  }
  /** 재시도 시 선택·대상·출발일 revision이 동일한 요청만 이전 식별자를 재사용한다. */
  function carry(selection: CarrySelection, expectedRevision: number, onSaved?: () => void) {
    const session = sessionForAction();
    if (!session) return;
    const signature = JSON.stringify([dateKey, selection, expectedRevision]);
    if (attempt.current?.signature !== signature) attempt.current = { signature, id: requestId() };
    action.mutate({ kind: "carry", session, input: { ...selection, dateKey, expectedRevision, requestId: attempt.current.id } }, { onSuccess: onSaved });
  }
  function undo(receipt: ActivityCarryFragment) {
    const session = sessionForAction();
    if (session && receipt.canUndo && !receipt.undone) action.mutate({ kind: "undo", session, receipt });
  }

  return {
    scope, recap, history, pending, generate, carry, undo,
    thoughtActionId: action.variables?.kind === "carry" ? action.variables.input.thoughtSuggestionId
      : action.variables?.kind === "undo" ? action.variables.receipt.thoughtSuggestionId : null,
    error: action.isError ? action.variables.kind : null,
    success: action.data,
    addedPlan: action.isSuccess && action.variables.kind === "carry" && !!action.variables.input.suggestions,
    processing: action.isPending ? action.variables.kind : null,
  };
}
