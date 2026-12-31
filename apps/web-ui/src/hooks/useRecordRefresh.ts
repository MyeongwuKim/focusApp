import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { readThoughtSession } from "../features/thinking-space/thoughtDraft";
import { supportsHomeWidget } from "../utils/nativeBridge";
import { refreshExecutionOnReturn } from "../queries/reconcileLiveActivity";

/** 외부에서 추가한 기록을 복귀 시 반영한다. 초안·오프라인 대기·집중 실행 상태는 각각 기존 경로에서 유지한다. */
export function useRecordRefresh(verified: boolean, refreshWidget: () => void) {
  const client = useQueryClient();
  useEffect(() => {
    if (!verified) return;
    let previous: { source: string; time: number; generation: number } | undefined;

    // Native와 브라우저가 같은 복귀를 알리는 경우 두 번째 신호는 기록을 재요청하지 않는다.
    function refresh(source: "native" | "browser") {
      const session = readThoughtSession();
      if (!session) return;
      const time = performance.now();
      const generation = session.auth.generation;
      if (previous && previous.generation === generation && previous.source !== source && time - previous.time < 500) {
        previous = undefined;
        return;
      }
      previous = { source, time, generation };
      // 비활성 날짜는 다음 진입까지 조회를 미룬다. 위젯이 구독한 오늘 일지는 다른 화면에서도 갱신된다.
      void client.invalidateQueries({
        predicate: ({ queryKey: [key, scope, kind] }) =>
          key === "daily-log-by-date" || key === "daily-logs" || key === "stats-daily-detail" ||
          (key === "mcp-connections" && scope === generation) ||
          (scope === session.scope && (
            (key === "daylo-thought" && kind === "archive") ||
            (key === "daylo-activity" && (kind === "dates" || kind === "recaps"))
          )),
      });
    }

    function native(event: Event) {
      const message = (event as CustomEvent).detail;
      if (message?.type !== "RN_APP_STATE_CHANGED") return;
      if (message.payload?.isActive !== true) {
        previous = undefined;
        return;
      }
      void refreshExecutionOnReturn();
      if (supportsHomeWidget()) refreshWidget();
      refresh("native");
    }
    function visible() {
      if (document.visibilityState === "visible") refresh("browser");
      else previous = undefined;
    }

    window.addEventListener("focus-hybrid-native-bridge", native);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.removeEventListener("focus-hybrid-native-bridge", native);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [client, verified, refreshWidget]);
}
