type NativeWebViewBridge = {
  postMessage: (message: string) => void;
};

export type NativeExpoPushTokenSnapshot = {
  pushToken: string | null;
  platform: "ios" | "android" | "unknown";
};

export type NativeLocationPermissionStatus = {
  granted: boolean;
  canAskAgain: boolean;
  status: "granted" | "denied" | "undetermined" | "unsupported" | "unknown";
};

export type NativeLocationCoordinatesSnapshot = NativeLocationPermissionStatus & {
  coordinates: {
    latitude: number;
    longitude: number;
  } | null;
};

export type NativeAppVersionInfo = {
  appVersion: string | null;
  webUiVersion: string | null;
  webUiChannel: "dev" | "prod" | "none" | "unknown";
  platform: "ios" | "android" | "web" | "unknown";
  capabilities?: string[];
};

export type NativeWeatherSettingsSyncPayload = {
  enabled: boolean;
  mood: "dreamy" | "cinematic";
  particleClarity: number;
};

export type NativeAuthStateSyncPayload = {
  loggedIn: boolean;
  token: string | null;
  apiOrigin: string;
};

export type NativeTodoViewSyncPayload = {
  isViewingTodayTodoSurface: boolean;
  source: "date-tasks" | "calendar-sheet" | "none";
  dateKey: string | null;
  routePath: string;
};

export type NativeFocusLiveActivityPayload = {
  todoId: string;
  dateKey: string;
  title: string;
  startedAtMs: number;
  deviationSeconds: number;
  pausedAtMs?: number | null;
  isPaused: boolean;
  targetFocusMinutes?: number | null;
  deepLinkPath: string;
};

export type NativeFocusLiveActivityEndPayload = {
  todoId: string;
  dateKey: string;
};

export function getNativeWebViewBridge(): NativeWebViewBridge | null {
  if (typeof window === "undefined") {
    return null;
  }

  const maybeBridge = (window as Window & { ReactNativeWebView?: NativeWebViewBridge }).ReactNativeWebView;
  if (!maybeBridge || typeof maybeBridge.postMessage !== "function") {
    return null;
  }

  return maybeBridge;
}

export function postNativeBridgeMessage(type: string, payload?: Record<string, unknown>) {
  const bridge = getNativeWebViewBridge();
  if (!bridge) {
    return false;
  }

  bridge.postMessage(JSON.stringify({ type, ...payload }));
  return true;
}

let dayloHapticsEnabled = false;
let actionSequence = 0;

/** 신규 Native만 햅틱을 제공한다. 인증된 웹 화면 시작 시 기존 버전 메시지로 capability를 조회한다. */
export async function prepareDayloHaptics() {
  const info = await getNativeAppVersionInfo();
  dayloHapticsEnabled = info.capabilities?.includes("haptics") === true;
}

/** 실제 조작 확정 후 선택적으로 햅틱을 요청한다. 구 Native·일반 브라우저에서는 아무 효과가 없다. */
export function requestDayloHaptic(event: "check" | "pop" | "selection" | "flow") {
  if (!dayloHapticsEnabled) return;
  postNativeBridgeMessage("REST_HAPTIC_REQUEST", { requestId: `daylo-${Date.now()}-${++actionSequence}`, payload: { event } });
}

export function syncNativeWeatherSettings(payload: NativeWeatherSettingsSyncPayload) {
  return postNativeBridgeMessage("REST_WEATHER_SETTINGS_SYNC", { payload });
}

export function syncNativeAuthState(payload: NativeAuthStateSyncPayload) {
  return postNativeBridgeMessage("REST_AUTH_STATE_SYNC", { payload });
}

export function syncNativeTodoView(payload: NativeTodoViewSyncPayload) {
  return postNativeBridgeMessage("REST_TODO_VIEW_SYNC", { payload });
}

export function startNativeFocusLiveActivity(payload: NativeFocusLiveActivityPayload) {
  return postNativeBridgeMessage("REST_FOCUS_LIVE_ACTIVITY_START", { payload });
}

export function updateNativeFocusLiveActivity(payload: NativeFocusLiveActivityPayload) {
  return postNativeBridgeMessage("REST_FOCUS_LIVE_ACTIVITY_UPDATE", { payload });
}

export function endNativeFocusLiveActivity(payload: NativeFocusLiveActivityEndPayload) {
  return postNativeBridgeMessage("REST_FOCUS_LIVE_ACTIVITY_END", { payload });
}

export function endAllNativeFocusLiveActivities() {
  return postNativeBridgeMessage("REST_FOCUS_LIVE_ACTIVITY_END", { payload: {} });
}

export function ackNativeFocusLiveActivityControlEvent(eventId: string) {
  return postNativeBridgeMessage("REST_FOCUS_LIVE_ACTIVITY_CONTROL_EVENT_ACK", {
    payload: { eventId },
  });
}

export function requestNativeWeatherSnapshot() {
  return postNativeBridgeMessage("REST_WEATHER_SNAPSHOT_REQUEST");
}

function getBrowserLocationPermissionStatus(): NativeLocationPermissionStatus {
  if (typeof window === "undefined" || typeof navigator === "undefined" || !navigator.geolocation) {
    return {
      granted: false,
      canAskAgain: false,
      status: "unsupported",
    };
  }

  return {
    granted: false,
    canAskAgain: true,
    status: "undetermined",
  };
}

async function refineLocationStatusFromWeb(
  current: NativeLocationPermissionStatus
): Promise<NativeLocationPermissionStatus> {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return current;
  }

  if (!("permissions" in navigator) || typeof navigator.permissions?.query !== "function") {
    return current;
  }

  try {
    const permission = await navigator.permissions.query({ name: "geolocation" as PermissionName });
    if (permission.state === "granted") {
      return { granted: true, canAskAgain: true, status: "granted" };
    }
    if (permission.state === "denied") {
      return { granted: false, canAskAgain: false, status: "denied" };
    }
    return { granted: false, canAskAgain: true, status: "undetermined" };
  } catch {
    return current;
  }
}

export async function getLocationPermissionStatus(): Promise<NativeLocationPermissionStatus> {
  if (typeof window === "undefined") {
    return {
      granted: false,
      canAskAgain: false,
      status: "unsupported",
    };
  }

  const requestId = `location-status-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  const posted = postNativeBridgeMessage("REST_LOCATION_PERMISSION_STATUS_REQUEST", { requestId });
  if (!posted) {
    return refineLocationStatusFromWeb(getBrowserLocationPermissionStatus());
  }

  return await new Promise<NativeLocationPermissionStatus>((resolve) => {
    let settled = false;

    const timeoutId = window.setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      window.removeEventListener("focus-hybrid-native-bridge", handleBridgeEvent as EventListener);
      void refineLocationStatusFromWeb(getBrowserLocationPermissionStatus()).then(resolve);
    }, 1200);

    const handleBridgeEvent = (
      event: CustomEvent<{ type?: string; requestId?: string; payload?: unknown }>
    ) => {
      const detail = event.detail;
      if (
        detail?.type !== "REST_LOCATION_PERMISSION_STATUS_RESULT" ||
        detail.requestId !== requestId ||
        !detail.payload ||
        typeof detail.payload !== "object"
      ) {
        return;
      }
      const payload = detail.payload as Partial<NativeLocationPermissionStatus>;
      settled = true;
      window.clearTimeout(timeoutId);
      window.removeEventListener("focus-hybrid-native-bridge", handleBridgeEvent as EventListener);
      const baseStatus: NativeLocationPermissionStatus = {
        granted: Boolean(payload.granted),
        canAskAgain: Boolean(payload.canAskAgain),
        status:
          payload.status === "granted" || payload.status === "denied" || payload.status === "undetermined"
            ? payload.status
            : "unknown",
      };
      if (baseStatus.status === "undetermined" || baseStatus.status === "unknown") {
        void refineLocationStatusFromWeb(baseStatus).then(resolve);
        return;
      }
      resolve(baseStatus);
    };

    window.addEventListener("focus-hybrid-native-bridge", handleBridgeEvent as EventListener);
  });
}

export async function requestLocationPermission(): Promise<NativeLocationPermissionStatus> {
  if (typeof window === "undefined") {
    return {
      granted: false,
      canAskAgain: false,
      status: "unsupported",
    };
  }

  const requestId = `location-request-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  const posted = postNativeBridgeMessage("REST_LOCATION_PERMISSION_REQUEST", { requestId });
  if (posted) {
    return await new Promise<NativeLocationPermissionStatus>((resolve) => {
      let settled = false;

      const timeoutId = window.setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        window.removeEventListener("focus-hybrid-native-bridge", handleBridgeEvent as EventListener);
        void refineLocationStatusFromWeb(getBrowserLocationPermissionStatus()).then(resolve);
      }, 15000);

      const handleBridgeEvent = (
        event: CustomEvent<{ type?: string; requestId?: string; payload?: unknown }>
      ) => {
        const detail = event.detail;
        if (
          detail?.type !== "REST_LOCATION_PERMISSION_RESULT" ||
          detail.requestId !== requestId ||
          !detail.payload ||
          typeof detail.payload !== "object"
        ) {
          return;
        }

        const payload = detail.payload as Partial<NativeLocationPermissionStatus>;
        const baseStatus: NativeLocationPermissionStatus = {
          granted: Boolean(payload.granted),
          canAskAgain: Boolean(payload.canAskAgain),
          status:
            payload.status === "granted" ||
            payload.status === "denied" ||
            payload.status === "undetermined" ||
            payload.status === "unsupported"
              ? payload.status
              : "unknown",
        };

        settled = true;
        window.clearTimeout(timeoutId);
        window.removeEventListener("focus-hybrid-native-bridge", handleBridgeEvent as EventListener);
        if (baseStatus.status === "undetermined" || baseStatus.status === "unknown") {
          void refineLocationStatusFromWeb(baseStatus).then(resolve);
          return;
        }
        resolve(baseStatus);
      };

      window.addEventListener("focus-hybrid-native-bridge", handleBridgeEvent as EventListener);
    });
  }

  if (typeof navigator === "undefined" || !navigator.geolocation) {
    return {
      granted: false,
      canAskAgain: false,
      status: "unsupported",
    };
  }

  await new Promise<void>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      () => resolve(),
      () => resolve(),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 0 }
    );
  });

  return await refineLocationStatusFromWeb(getBrowserLocationPermissionStatus());
}

export async function getNativeLocationCoordinates(): Promise<NativeLocationCoordinatesSnapshot | null> {
  if (typeof window === "undefined") {
    return null;
  }

  const requestId = `location-coordinates-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  const posted = postNativeBridgeMessage("REST_LOCATION_COORDINATES_REQUEST", { requestId });
  if (!posted) {
    return null;
  }

  return await new Promise<NativeLocationCoordinatesSnapshot | null>((resolve) => {
    let settled = false;

    const timeoutId = window.setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      window.removeEventListener("focus-hybrid-native-bridge", handleBridgeEvent as EventListener);
      resolve(null);
    }, 1800);

    const handleBridgeEvent = (
      event: CustomEvent<{ type?: string; requestId?: string; payload?: unknown }>
    ) => {
      const detail = event.detail;
      if (
        detail?.type !== "REST_LOCATION_COORDINATES_RESULT" ||
        detail.requestId !== requestId ||
        !detail.payload ||
        typeof detail.payload !== "object"
      ) {
        return;
      }

      const payload = detail.payload as Partial<NativeLocationCoordinatesSnapshot>;
      const status =
        payload.status === "granted" ||
        payload.status === "denied" ||
        payload.status === "undetermined" ||
        payload.status === "unsupported"
          ? payload.status
          : "unknown";
      const hasCoordinates =
        payload.coordinates &&
        typeof payload.coordinates === "object" &&
        typeof (payload.coordinates as { latitude?: unknown }).latitude === "number" &&
        typeof (payload.coordinates as { longitude?: unknown }).longitude === "number";

      settled = true;
      window.clearTimeout(timeoutId);
      window.removeEventListener("focus-hybrid-native-bridge", handleBridgeEvent as EventListener);
      resolve({
        granted: Boolean(payload.granted),
        canAskAgain: Boolean(payload.canAskAgain),
        status,
        coordinates: hasCoordinates
          ? {
              latitude: (payload.coordinates as { latitude: number }).latitude,
              longitude: (payload.coordinates as { longitude: number }).longitude,
            }
          : null,
      });
    };

    window.addEventListener("focus-hybrid-native-bridge", handleBridgeEvent as EventListener);
  });
}

export async function getNativeAppVersionInfo(): Promise<NativeAppVersionInfo> {
  if (typeof window === "undefined") {
    return {
      appVersion: null,
      webUiVersion: null,
      webUiChannel: "unknown",
      platform: "unknown",
    };
  }

  const requestId = `app-version-info-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  const posted = postNativeBridgeMessage("REST_APP_VERSION_INFO_REQUEST", { requestId });
  if (!posted) {
    return {
      appVersion: null,
      webUiVersion: null,
      webUiChannel: "unknown",
      platform: "web",
    };
  }

  return await new Promise<NativeAppVersionInfo>((resolve) => {
    let settled = false;

    const timeoutId = window.setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      window.removeEventListener("focus-hybrid-native-bridge", handleBridgeEvent as EventListener);
      resolve({
        appVersion: null,
        webUiVersion: null,
        webUiChannel: "unknown",
        platform: "unknown",
      });
    }, 1800);

    const handleBridgeEvent = (event: CustomEvent<{ type?: string; requestId?: string; payload?: unknown }>) => {
      const detail = event.detail;
      if (
        detail?.type !== "REST_APP_VERSION_INFO_RESULT" ||
        detail.requestId !== requestId ||
        !detail.payload ||
        typeof detail.payload !== "object"
      ) {
        return;
      }

      const payload = detail.payload as Partial<NativeAppVersionInfo>;
      settled = true;
      window.clearTimeout(timeoutId);
      window.removeEventListener("focus-hybrid-native-bridge", handleBridgeEvent as EventListener);
      resolve({
        appVersion: typeof payload.appVersion === "string" && payload.appVersion.trim() ? payload.appVersion : null,
        webUiVersion:
          typeof payload.webUiVersion === "string" && payload.webUiVersion.trim()
            ? payload.webUiVersion
            : null,
        webUiChannel:
          payload.webUiChannel === "dev" ||
          payload.webUiChannel === "prod" ||
          payload.webUiChannel === "none"
            ? payload.webUiChannel
            : "unknown",
        platform: payload.platform === "ios" || payload.platform === "android" ? payload.platform : "unknown",
        capabilities: Array.isArray(payload.capabilities) ? payload.capabilities.filter((item): item is string => typeof item === "string") : [],
      });
    };

    window.addEventListener("focus-hybrid-native-bridge", handleBridgeEvent as EventListener);
  });
}

export function openAppPermissionSettings() {
  const posted = postNativeBridgeMessage("REST_APP_OPEN_SETTINGS");
  if (posted) {
    return true;
  }
  return false;
}

export async function getNativeExpoPushToken(): Promise<NativeExpoPushTokenSnapshot> {
  if (typeof window === "undefined") {
    return {
      pushToken: null,
      platform: "unknown",
    };
  }

  return await new Promise<NativeExpoPushTokenSnapshot>((resolve) => {
    let settled = false;
    const requestId = `expo-push-token-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

    const timeoutId = window.setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      window.removeEventListener("focus-hybrid-native-bridge", handleBridgeEvent as EventListener);
      resolve({
        pushToken: null,
        platform: "unknown",
      });
    }, 2500);

    const handleBridgeEvent = (event: CustomEvent<{ type?: string; requestId?: string; payload?: unknown }>) => {
      const detail = event.detail;
      if (
        detail?.type !== "REST_PUSH_TOKEN_RESULT" ||
        detail.requestId !== requestId ||
        !detail.payload ||
        typeof detail.payload !== "object"
      ) {
        return;
      }

      const payload = detail.payload as Partial<NativeExpoPushTokenSnapshot>;
      settled = true;
      window.clearTimeout(timeoutId);
      window.removeEventListener("focus-hybrid-native-bridge", handleBridgeEvent as EventListener);
      resolve({
        pushToken: typeof payload.pushToken === "string" && payload.pushToken.trim() ? payload.pushToken : null,
        platform:
          payload.platform === "ios" || payload.platform === "android" ? payload.platform : "unknown",
      });
    };

    window.addEventListener("focus-hybrid-native-bridge", handleBridgeEvent as EventListener);

    const posted = postNativeBridgeMessage("REST_PUSH_TOKEN_REQUEST", { requestId });
    if (!posted) {
      settled = true;
      window.clearTimeout(timeoutId);
      window.removeEventListener("focus-hybrid-native-bridge", handleBridgeEvent as EventListener);
      resolve({
        pushToken: null,
        platform: "unknown",
      });
    }
  });
}
