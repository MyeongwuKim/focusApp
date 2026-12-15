import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useReducer, useRef } from "react";
import { captureAuthSession, isCurrentAuthSession } from "../../api/authSession";
import { useAuthStore } from "../../stores/useAuthStore";
import { syncFlowLiveActivity } from "../../utils/nativeBridge";
import { useActivityPreference } from "../settings/activityPreference";
import { dayloExecutionOptions } from "./dayloExecutionQuery";

/** 홈 밖에서도 검증된 현재 계정의 실행 결과와 제목 공개 여부를 Native에 전달한다. */
export function useFlowLiveActivity(verified: boolean) {
  const { available, showTitles } = useActivityPreference();
  const ownerId = useAuthStore(state => state.token && state.user?.id);
  const enabled = !!ownerId && verified && available;
  const client = useQueryClient();
  const { data } = useQuery({ ...dayloExecutionOptions, enabled });
  const previous = useRef<{ ownerId: string; sessionId: string } | null>(null);
  const [ready, resend] = useReducer(count => count + 1, 0);

  // 복귀 시점에 서버 결과가 같아도 새 Native 수신자에게 상태를 다시 보낸다.
  useEffect(() => {
    window.addEventListener("daylo-live-activity-ready", resend);
    return () => window.removeEventListener("daylo-live-activity-ready", resend);
  }, []);

  const { apiScope, generation } = captureAuthSession();
  useEffect(() => {
    if (!enabled || !ownerId || !isCurrentAuthSession({ apiScope, generation })) {
      previous.current = null;
      return;
    }
    // 이전 계정의 캐시가 비워진 직후에는 현재 설정만 전송한다. 조회 중은 종료(null)와 구별한다.
    const execution = data === client.getQueryData(dayloExecutionOptions.queryKey) ? data : undefined;
    const flow = execution?.activeFlow;
    const ended = flow === null && previous.current?.ownerId === ownerId ? previous.current.sessionId : undefined;
    syncFlowLiveActivity(flow, showTitles, ownerId, execution?.activeTimer, ended);
    if (flow) previous.current = { ownerId, sessionId: flow.sessionId };
    else if (flow === null) previous.current = null;
  }, [apiScope, client, data, enabled, generation, ownerId, ready, showTitles]);
}
