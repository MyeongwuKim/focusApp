import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "../../stores/useAuthStore";
import { readThoughtSession } from "./thoughtDraft";
import { pendingThoughtCount, retryPendingThoughts, startThoughtSync, subscribePendingThoughts } from "./offlineThoughts";

/** 인증을 확인한 앱에서만 실행하며 입력창을 닫은 뒤에도 연결 복귀를 기다린다. */
export function OfflineThoughtSync() {
  const client = useQueryClient();
  const owner = useAuthStore(state => state.user?.id);
  useEffect(() => {
    const session = readThoughtSession();
    if (owner && session) return startThoughtSync(session, client);
  }, [client, owner]);
  return null;
}

/** 오프라인에서 원문만 저장할 때의 보관 한도와 재시도 방법을 보여 준다. */
export function OfflineThoughtStatus({ scope }: { scope: string }) {
  const count = useSyncExternalStore(subscribePendingThoughts, () => pendingThoughtCount(scope));
  const offline = useSyncExternalStore(subscribePendingThoughts, () => navigator.onLine === false);
  const status = useRef<HTMLDivElement>(null);
  // 저장 후 버튼이 비활성화되어도 Esc로 입력창을 닫을 수 있게 한다.
  useLayoutEffect(() => {
    if (count && document.activeElement === document.body) {
      status.current?.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
    }
  }, [count]);
  if (!offline && !count) return null;
  return <div ref={status} className="daylo-thought-feedback" role="status">
    <span>{count ? `원문 ${count}개 저장 대기 중. ` : "오프라인이에요. 원문만 저장하면 연결 시 전송해요. "}
      {count ? "저장 전 앱을 종료하거나 로그아웃하면 사라져요." : null}</span>
    {!offline && <button type="button" onClick={retryPendingThoughts}>다시 시도</button>}
  </div>;
}
