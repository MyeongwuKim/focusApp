import { NativeEventEmitter, NativeModules, Platform } from "react-native";
import type { CaptureRequest } from "./handlers/captureBridge";

const captureModule = Platform.OS === "ios" ? NativeModules.FocusLiveActivityModule : undefined;

/** 네이티브 메서드가 있는 바이너리에서만 새 입력 동작을 노출한다. */
export const nativeCapture: CaptureRequest | undefined =
  typeof captureModule?.capture === "function" ? input => captureModule.capture(input) : undefined;

/** 실행 중인 앱으로 들어온 단축어는 본문 없는 이벤트로 새 항목 조회만 요청한다. */
export function observeCapture(onReady: () => void) {
  if (!nativeCapture || typeof captureModule.addListener !== "function") return;
  const listener = new NativeEventEmitter(captureModule).addListener("DayloCaptureReady", onReady);
  return () => listener.remove();
}
