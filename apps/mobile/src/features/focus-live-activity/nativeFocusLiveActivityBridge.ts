import { NativeEventEmitter, NativeModules, Platform } from "react-native";
import type { AuthStateSyncPayload } from "../bridge/handlers/syncBridgeHandlers";
import type {
  FocusLiveActivityBridgeHandlerDeps,
  FocusLiveActivityControlEventAckPayload,
  FocusLiveActivityPayload,
} from "../bridge/handlers/focusLiveActivityBridgeHandlers";
import { readUnknownRecord } from "../../shared/nativeValues";

type FocusLiveActivityNativeModule = {
  syncWidget?: (payload: Record<string, unknown>) => Promise<unknown>;
  syncFlow?: (payload: Record<string, unknown>) => Promise<unknown>;
  ackPendingEvent?: (payload: { eventId: string }) => Promise<unknown>;
  configure?: (payload: AuthStateSyncPayload) => Promise<unknown>;
  start?: (payload: FocusLiveActivityPayload) => Promise<unknown>;
  update?: (payload: FocusLiveActivityPayload) => Promise<unknown>;
  end?: (payload: Pick<FocusLiveActivityPayload, "todoId" | "dateKey" | "revision">) => Promise<unknown>;
  consumePendingControlEvent?: () => Promise<unknown>;
  currentActivitySnapshot?: () => Promise<unknown>;
};

function getFocusLiveActivityNativeModule(): FocusLiveActivityNativeModule | null {
  const nativeModulesRecord = readUnknownRecord(NativeModules);
  const nativeModule = readUnknownRecord(nativeModulesRecord?.FocusLiveActivityModule);
  return nativeModule ? (nativeModule as FocusLiveActivityNativeModule) : null;
}

export async function callFocusLiveActivityModule(
  method: "configure" | "start" | "update" | "end",
  payload: FocusLiveActivityPayload | AuthStateSyncPayload
) {
  if (Platform.OS !== "ios") {
    return { supported: false, reason: "UNSUPPORTED_PLATFORM" };
  }

  const nativeMethod = getFocusLiveActivityNativeModule()?.[method];
  if (typeof nativeMethod !== "function") {
    return { supported: false, reason: "NATIVE_MODULE_UNAVAILABLE" };
  }
  return await nativeMethod(payload);
}

/** 새 앱과 실제 ActivityKit 지원 버전에서만 설정과 첫 실행 선택을 제공한다. */
export function supportsNativeFlow() {
  const module = getFocusLiveActivityNativeModule();
  return Platform.OS === "ios" && parseFloat(String(Platform.Version)) >= 16.1 &&
    typeof module?.syncFlow === "function" && typeof module.ackPendingEvent === "function";
}

/** Web과 Native의 업데이트 순서가 달라도 지원되는 기기에서만 홈 위젯 설정을 연다. */
export function supportsHomeWidget() {
  return supportsNativeFlow() && typeof getFocusLiveActivityNativeModule()?.syncWidget === "function";
}

/** 영속 큐 삭제 실패 시 현재 항목을 유지한다. 구 모듈은 읽을 때 이미 삭제한다. */
export async function acknowledgeNativeEvent(eventId: string) {
  const ack = getFocusLiveActivityNativeModule()?.ackPendingEvent;
  if (!ack) return true;
  const result = await ack({ eventId });
  return result === true || readUnknownRecord(result)?.ok === true;
}

export async function consumePendingFocusLiveActivityControlEvent() {
  if (Platform.OS !== "ios") return null;
  const nativeMethod = getFocusLiveActivityNativeModule()?.consumePendingControlEvent;
  return typeof nativeMethod === "function" ? await nativeMethod() : null;
}

/** 잠금화면 조작 직후 현재 인증 범위의 스냅샷을 다시 읽는다. 구 모듈은 복귀·주기 조회를 유지한다. */
export function observeFocusControl(onChange: () => void) {
  const module = NativeModules.FocusLiveActivityModule;
  if (Platform.OS !== "ios" || typeof module?.addListener !== "function" ||
      typeof module.removeListeners !== "function") return;
  const subscription = new NativeEventEmitter(module).addListener("DayloFocusControlChanged", onChange);
  return () => subscription.remove();
}

export async function getCurrentFocusLiveActivitySnapshot() {
  if (Platform.OS !== "ios") return null;
  const nativeMethod = getFocusLiveActivityNativeModule()?.currentActivitySnapshot;
  return typeof nativeMethod === "function" ? await nativeMethod() : null;
}

export function createNativeFocusLiveActivityBridgeDeps(
  ackFocusLiveActivityControlEvent: (
    payload: FocusLiveActivityControlEventAckPayload
  ) => void
): FocusLiveActivityBridgeHandlerDeps {
  return {
    syncWidget: async payload => getFocusLiveActivityNativeModule()?.syncWidget?.(payload),
    syncFlow: async payload => getFocusLiveActivityNativeModule()?.syncFlow?.(payload),
    startFocusLiveActivity: (payload) => callFocusLiveActivityModule("start", payload),
    updateFocusLiveActivity: (payload) => callFocusLiveActivityModule("update", payload),
    endFocusLiveActivity: (payload) => callFocusLiveActivityModule("end", payload),
    ackFocusLiveActivityControlEvent,
  };
}
