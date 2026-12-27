import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { requestGraphql } from "../../api/graphqlClient";
import { captureAuthSession, isCurrentAuthSession } from "../../api/authSession";
import { MaterializeRecurringTodosDocument, RecurringTodosDocument } from "../../graphql/generated";
import { reconcileThoughtQueries, useThoughtScope } from "../../queries/thought/queries";
import { toast } from "../../stores";
import { applies } from "./repeat";

export function useRules(enabled: boolean) {
  const scope = useThoughtScope();
  return useQuery({
    queryKey: ["recurring", scope], enabled: !!scope && enabled, staleTime: 60_000, retry:false,
    meta:{ skipGlobalErrorToast:true },
    queryFn: async ({ signal }) => (await requestGraphql(RecurringTodosDocument, {}, { signal })).recurringTodos,
  });
}

/** 활성 날짜만 생성한다. 재방문이나 다른 기기의 동시 실행은 서버의 날짜별 생성 이력으로 구분한다. */
export function useRecurringDate(dateKey: string, active: boolean) {
  const client = useQueryClient();
  const { data } = useRules(active);
  useEffect(() => {
    if (!active || !data?.some(rule => applies(rule, dateKey))) return;
    const session = captureAuthSession();
    void requestGraphql(MaterializeRecurringTodosDocument, { dateKey }).then(async result => {
      if (result.materializeRecurringTodos && isCurrentAuthSession(session)) await reconcileThoughtQueries(client,[dateKey]);
    }).catch(() => {
      if (isCurrentAuthSession(session)) toast.error("반복 할 일을 불러오지 못했어요. 날짜를 다시 열어 주세요.");
    });
  }, [active, client, data, dateKey]);
}
