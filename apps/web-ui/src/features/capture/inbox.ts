import { createContext } from "react";
import type { Incoming } from "./bridge";

/** 외부 앱에서 대기 중인 한 건은 현재 로그인 세대에서만 읽을 수 있다. */
export const CaptureInbox = createContext<{
  voice: false | "basic" | "live"; incoming: Incoming | null; acknowledge: (id: string) => void;
}>({ voice: false, incoming: null, acknowledge: () => {} });
