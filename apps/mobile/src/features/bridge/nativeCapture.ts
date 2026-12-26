import { NativeEventEmitter, NativeModules, Platform } from "react-native";
import type { CaptureRequest } from "./handlers/captureBridge";

const captureModule = Platform.OS === "ios" ? NativeModules.FocusLiveActivityModule : undefined;

/** 네이티브 메서드가 있는 바이너리에서만 새 입력 동작을 노출한다. */
export const nativeCapture: CaptureRequest | undefined =
  typeof captureModule?.capture === "function" ? input => captureModule.capture(input) : undefined;

/** 단축어 알림과 녹음 중인 요청의 음량·부분 문장을 각각 구독한다. */
export function observeCapture(onReady: () => void, onProgress: (event: unknown) => void) {
  if (!nativeCapture || typeof captureModule.addListener !== "function") return;
  const emitter = new NativeEventEmitter(captureModule);
  const ready = emitter.addListener("DayloCaptureReady", onReady);
  const progress = emitter.addListener("DayloDictationProgress", onProgress);
  return () => {
    ready.remove();
    progress.remove();
  };
}
