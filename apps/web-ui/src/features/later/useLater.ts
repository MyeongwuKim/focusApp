import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { fetchLater, resolveLater, suggestLater, type LaterDecision, type LaterKey } from "../../api/laterApi";
import { reconcileThoughtQueries, useThoughtScope } from "../../queries/thought/queries";
import { isThoughtSessionCurrent, readThoughtSession, type ThoughtSession } from "../thinking-space/thoughtDraft";

type Decision = LaterDecision | { kind: "suggest" };
type Request = { item: LaterKey; decision: Decision; session: ThoughtSession };

/** 계정별로 미정 항목과 작업 상태를 격리하고 실제 추가한 날짜 및 회고만 다시 읽는다. */
export function useLater(loadList = true) {
  const scope = useThoughtScope();
  const client = useQueryClient();
  const key = ["daylo-thought", scope, "later"];
  const query = useInfiniteQuery({
    queryKey: key,
    initialPageParam: null as string | null,
    // 통합 검색에서 선택한 항목은 목록 첫 페이지를 추가로 가져올 필요가 없다.
    enabled: !!scope && loadList,
    staleTime: 0,
    retry: false,
    meta: { skipGlobalErrorToast: true },
    queryFn: async ({ pageParam, signal }) => {
      const session = readThoughtSession();
      let cursor = pageParam;
      // 예전 기록만 있는 구간은 건너뛴다. 연속 조회 상한에 닿으면 더 보기로 이어진다.
      for (let scanned = 1; ; scanned++) {
        if (!session || session.scope !== scope || !isThoughtSessionCurrent(session)) throw new DOMException("Session changed", "AbortError");
        const page = await fetchLater(cursor, signal);
        if (page.items.length || !page.nextCursor || scanned >= 5) return page;
        cursor = page.nextCursor;
      }
    },
    getNextPageParam: page => page.nextCursor ?? undefined,
  });
  const action = useMutation({
    mutationKey: key,
    networkMode: "always",
    retry: false,
    meta: { skipGlobalErrorToast: true },
    mutationFn: async ({item, decision, session}: Request) => {
      if (!isThoughtSessionCurrent(session)) throw new Error("세션이 변경됐어요.");
      if (decision.kind === "suggest") return { suggestion: await suggestLater(item) };
      return { outcome: await resolveLater(item, decision) };
    },
    onSettled: async (data, _error, {decision, session}) => {
      if (!isThoughtSessionCurrent(session)) return;
      if (decision.kind === "suggest") return client.invalidateQueries({queryKey:key});
      // 응답이 유실돼도 실제로 이동된 항목을 다시 보관 목록에 표시하지 않는다.
      const date = data?.outcome?.dateKey ?? (decision.kind === "move" ? decision.dateKey : null);
      await Promise.all([
        reconcileThoughtQueries(client, date ? [date] : []),
        client.invalidateQueries({queryKey:["daylo-activity", scope]}),
      ]);
    },
  });
  function run(item: LaterKey, decision: Decision, onDone?: () => void) {
    const session = readThoughtSession();
    if (!session || session.scope !== scope || client.isMutating({mutationKey:key})) return;
    action.mutate({ item: {recordId:item.recordId, start:item.start}, decision, session }, {
      onSuccess: data => {
        if (isThoughtSessionCurrent(session) && data.outcome && data.outcome.status !== "duplicate") onDone?.();
      },
    });
  }
  return {
    query, items: query.data?.pages.flatMap(page => page.items) ?? [],
    run, suggestion: action.data?.suggestion, outcome: action.data?.outcome,
    pending: action.isPending ? action.variables.decision.kind : null,
    failed: action.isError, reset: action.reset,
  };
}
