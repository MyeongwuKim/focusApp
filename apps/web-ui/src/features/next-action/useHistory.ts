import { useQuery } from "@tanstack/react-query";
import { requestGraphql } from "../../api/graphqlClient";
import { DayloHistoryDocument } from "../../graphql/generated";
import { useThoughtScope } from "../../queries/thought/queries";
import { useInsightsConsent } from "./preference";

/** 추천을 보는 동안만 8주 기록을 보유한다. 동의를 해제하면 쿼리 키가 바뀌며 이전 응답은 분리된다. */
export function useHistory(through: string, enabled = true) {
  const scope = useThoughtScope();
  const consent = useInsightsConsent();
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const query = useQuery({
    queryKey: ["daylo-insights", scope, enabled ? consent : null, through, timezone],
    queryFn: async ({ signal }) => (await requestGraphql(DayloHistoryDocument, { through, timezone }, { signal })).dayloHistory,
    enabled: enabled && !!consent && !!scope, gcTime: 0, retry: false, meta: { skipGlobalErrorToast: true },
  });
  return { query, consent };
}
