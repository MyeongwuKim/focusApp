import { requireOptionalNativeModule } from "expo";
import * as Haptics from "expo-haptics";
import { AppState, Platform } from "react-native";
import { createHapticBridgeHandler } from "./handlers/hapticBridgeHandlers";

/** 네이티브 모듈이 설치된 모바일 앱만 웹에 선택적 햅틱 기능을 알린다. */
export function hasNativeHapticsCapability() {
  return (Platform.OS === "ios" || Platform.OS === "android") &&
    !!requireOptionalNativeModule("ExpoHaptics");
}

/** 웹이 보내는 의미 있는 완료·메뉴·선택 이벤트를 가벼운 플랫폼 햅틱으로 매핑한다. */
export function createNativeHapticBridgeHandler() {
  return createHapticBridgeHandler({
    isAvailable: () => hasNativeHapticsCapability() && AppState.currentState === "active",
    perform: async (event) => {
      if (event === "flow") {
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } else if (event === "selection") {
        await Haptics.selectionAsync();
      } else {
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
    },
  });
}
