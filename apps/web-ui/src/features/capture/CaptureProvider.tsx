import { useCallback, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { useAppNavigation } from "../../providers/AppNavigationProvider";
import { useAuthStore } from "../../stores/useAuthStore";
import { getNativeAppVersionInfo, getNativeWebViewBridge } from "../../utils/nativeBridge";
import { formatDateKey } from "../../utils/holidays";
import { bridgeEvent, captureRequest, type Incoming } from "./bridge";
import { CaptureInbox } from "./inbox";

/** 로그인 확인 뒤에만 공유 대기열을 확인한다. 공유 원문은 주소·기록·로그에 넣지 않는다. */
export function CaptureProvider({ children, thinking }: { children: ReactNode; thinking: boolean }) {
  const owner = useAuthStore(state => state.user?.id);
  const { goPage } = useAppNavigation();
  const [voice, setVoice] = useState<false | "basic" | "live">(false);
  const [incoming, setIncoming] = useState<Incoming | null>(null);
  const ack = useRef<(id: string) => void>(() => {});
  const acknowledge = useCallback((id: string) => ack.current(id), []);
  const open = useEffectEvent(() => {
    if (!thinking) goPage("/thinking-space", { query: { date: formatDateKey(new Date()) } });
  });
  useEffect(() => {
    if (!owner || !getNativeWebViewBridge()) return;
    const controller = new AbortController();
    const { signal } = controller;
    let ready = false;
    let fetching = false;
    let notified = false;
    let current: string | null = null;
    let accepting: string | null = null;
    // 확인 응답이 유실돼도 같은 세션에 원문을 두 번 넣지 않고 확인만 재시도한다.
    async function next() {
      if (!ready || signal.aborted || !owner) return;
      if (fetching) { notified = true; return; }
      fetching = true;
      try {
        if (accepting) {
          const response = await captureRequest("CAPTURE_ACK", owner, { id: accepting, signal });
          if (signal.aborted || !response.ok) return;
          accepting = null;
          current = null;
        }
        if (current) return;
        const result = await captureRequest("CAPTURE_NEXT", owner, { signal });
        const item = result.item;
        if (signal.aborted || !result.ok || !item || typeof item.text !== "string" ||
          typeof item.id !== "string" || !item.id || !["share","shortcut"].includes(item.source)) return;
        current = item.id;
        open();
        if (item.text.trim()) setIncoming(item);
        else acknowledge(item.id);
      } finally {
        fetching = false;
        if (notified) { notified = false; void next(); }
      }
    }
    ack.current = id => {
      if (id !== current || accepting) return;
      accepting = id;
      setIncoming(null);
      void next();
    };
    function listen(event: Event) {
      const message = (event as CustomEvent).detail;
      if (message?.type === "RN_CAPTURE_READY" ||
        (message?.type === "RN_APP_STATE_CHANGED" && message.payload?.state === "active")) void next();
    }
    window.addEventListener(bridgeEvent, listen);
    void getNativeAppVersionInfo().then(info => {
      if (signal.aborted) return;
      setVoice(info.capabilities?.includes("dictation-live-v1") ? "live" :
        info.capabilities?.includes("dictation-v1") ? "basic" : false);
      ready = !!info.capabilities?.includes("capture-v1");
      void next();
    });
    return () => {
      controller.abort();
      ack.current = () => {};
      window.removeEventListener(bridgeEvent, listen);
    };
  }, [owner, acknowledge]);
  return <CaptureInbox.Provider value={{ voice, incoming, acknowledge }}>{children}</CaptureInbox.Provider>;
}
