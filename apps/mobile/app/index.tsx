import * as SplashScreen from "expo-splash-screen";
import * as FileSystem from "expo-file-system/legacy";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AppState,
  type AppStateStatus,
  BackHandler,
  Linking,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { createAuthDocument } from "../src/features/auth/authDocument";
import { createNativeAuthBridgeDeps, supportsGoogleLogin } from "../src/features/auth/nativeAuthBridge";
import { createNativeLocationBridgeDeps } from "../src/features/location/nativeLocationBridge";
import {
  acknowledgeNativeEvent,
  supportsNativeFlow,
  supportsHomeWidget,
  callFocusLiveActivityModule,
  consumePendingFocusLiveActivityControlEvent,
  createNativeFocusLiveActivityBridgeDeps,
  getCurrentFocusLiveActivitySnapshot,
  observeFocusControl,
} from "../src/features/focus-live-activity/nativeFocusLiveActivityBridge";
import { useRestNotificationBridge } from "../src/features/notifications/hooks/useRestNotificationBridge";
import { PermissionIntroModal } from "../src/features/permissions/components/PermissionIntroModal";
import {
  hasSeenNativePermissionIntro,
  markNativePermissionIntroAsSeen,
} from "../src/features/permissions/nativePermissionIntroStorage";
import { NativeUpdateRequiredModal } from "../src/features/version/components/NativeUpdateRequiredModal";
import {
  checkNativeAppVersionPolicy,
  resolveNativeAppVersionPolicyUrl,
} from "../src/features/version/nativeAppVersionPolicy";
import {
  createNativeVersionBridgeDeps,
  openNativeAppMarket,
  resolveNativeAppVersion,
} from "../src/features/version/nativeAppRuntime";
import { routeWebViewBridgeMessage } from "../src/features/bridge/routeWebViewBridgeMessage";
import { createNativeHapticBridgeHandler } from "../src/features/bridge/nativeHapticBridge";
import { StatusBar } from "expo-status-bar";
import { useWebViewKeyboardInset } from "../src/features/bridge/useWebViewKeyboardInset";
import { createWebViewRecovery } from "../src/features/webview/webViewRecovery";
import { createPendingWebViewRoute, restoreWebViewUri, webViewProbeScript } from "../src/features/webview/webViewProbe";
import { useNativeStyle } from "../src/features/bridge/useNativeStyle";
import type { RouteWebViewBridgeDeps } from "../src/features/bridge/routeWebViewBridgeMessage";
import type { AuthStateSyncPayload, TodoViewSyncPayload } from "../src/features/bridge/handlers/syncBridgeHandlers";
import {
  buildWebUiUriWithHash,
  convertCalendarSheetPathToDateTasksPath,
  formatLocalDateKey,
  hasNativeAppProtocol,
  isMainFrameWebViewRequest,
  openUrlOutsideWebView,
  parseTodoViewSnapshotFromWebViewUrl,
  resolveHybridApiOrigin,
  resolveNativeAppScheme,
  resolveNativePlatform,
  resolveNativeRoutePathFromUrl,
  shouldOpenUrlOutsideWebView,
  type NativeTodoViewSnapshot,
} from "../src/features/webview/nativeWebViewNavigation";
import {
  embeddedWebUiBundleHash,
  embeddedWebUiFiles,
} from "../src/features/webui/embeddedWebUiBundle";
import {
  prepareWebUiBundleVersion,
  resolveWebUiManifestUrl,
  resolveWebUiReleaseChannel,
  type WebUiVersionProgress,
} from "../src/features/webui/webUiVersionWorker";
import { FocusLaunchOverlay } from "../src/features/webui/components/FocusLaunchOverlay";
import { resolveLaunchFailure, showWebUiStartupErrorAlert } from "../src/features/webui/nativeWebUiStartup";
import { readUnknownRecord, readUnknownString } from "../src/shared/nativeValues";

const BASE_WIDTH = 390;
const MIN_SCALE = 0.9;
const MAX_SCALE = 1.08;
const FORCE_LAUNCH_OVERLAY_FOR_TEST = process.env.EXPO_PUBLIC_FORCE_LAUNCH_OVERLAY === "true";

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export default function WebViewScreen() {
  const { ready: styleReady, syncStyle, script: styleScript, statusBar, palette } = useNativeStyle();
  const canvas = { backgroundColor: palette.canvas };
  const [pendingRoute] = useState(createPendingWebViewRoute);
  const isWebViewReadyRef = useRef(false);
  const webViewRef = useRef<WebView>(null);
  const [authDocument] = useState(() => createAuthDocument(() => webViewRef.current));
  const [canGoBack, setCanGoBack] = useState(false);
  const [isExternalNavigation, setIsExternalNavigation] = useState(false);
  const [webViewGeneration, setWebViewGeneration] = useState(0);
  const nativePlatform = useMemo(() => resolveNativePlatform(), []);
  // 로컬 iOS 화면은 WebView 크기만 바꾼다. 바깥 스크롤을 잠가도 입력란과 목록 내부는 스크롤할 수 있다.
  const managesKeyboard = nativePlatform === "ios" && !isExternalNavigation;
  const { container: webViewContainerRef, inset: keyboardInset } = useWebViewKeyboardInset(
    webViewRef, managesKeyboard, webViewGeneration
  );
  const [isPermissionIntroReady, setIsPermissionIntroReady] = useState(false);
  const [isPermissionIntroVisible, setIsPermissionIntroVisible] = useState(false);
  const [isRequestingNotificationPermission, setIsRequestingNotificationPermission] = useState(false);
  const [isNativeUpdateRequired, setIsNativeUpdateRequired] = useState(false);
  const [nativeUpdateStoreUrl, setNativeUpdateStoreUrl] = useState<string | null>(null);
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);
  const nativeTodoViewRef = useRef<NativeTodoViewSnapshot>({
    isViewingTodayTodoSurface: false,
    source: "none",
    dateKey: null,
    routePath: null,
  });
  const [handleHapticBridge] = useState(() => createNativeHapticBridgeHandler());
  const pendingFocusLiveActivityControlEventRef = useRef<Record<string, unknown> | null>(null);
  const focusAuthIdentityRef = useRef<{ token: string; origin: string } | null>(null);
  const focusAuthReadyRef = useRef(false);
  const pendingDocumentAuth = useRef<AuthStateSyncPayload | null>(null);
  const focusAuthGenerationRef = useRef(0);
  const pendingFocusRollbackRef = useRef<Record<string, unknown> | null>(null);
  const lastFocusLiveActivitySnapshotKeyRef = useRef<string | null>(null);
  const focusLiveActivitySnapshotRefreshUntilRef = useRef(0);
  const hasShownFatalStartupAlertRef = useRef(false);
  const hasPreparedEmbeddedWebUiRef = useRef(false);
  const [localFileUri, setLocalFileUri] = useState<string | null>(null);
  const [webUiEntryUri, setWebUiEntryUri] = useState<string | null>(null);
  const [webViewUri, setWebViewUri] = useState<string | null>(null);
  const nativeAppScheme = useMemo(() => resolveNativeAppScheme(), []);

  const dispatchPendingRoute = useCallback(() => {
    if (!webUiEntryUri || !authDocument.capture(webUiEntryUri)) return;
    const script = pendingRoute.script(webUiEntryUri);
    if (script) webViewRef.current?.injectJavaScript(script);
  }, [authDocument, pendingRoute, webUiEntryUri]);

  const navigateWebViewByTargetPath = useCallback((targetPath: string) => {
    if (!targetPath.startsWith("/")) {
      return;
    }

    const resolvedTargetPath =
      nativeTodoViewRef.current.source === "date-tasks"
        ? convertCalendarSheetPathToDateTasksPath(targetPath)
        : targetPath;
    const hashPath = `#${resolvedTargetPath}`;
    pendingRoute.request(resolvedTargetPath);

    if (!webViewRef.current || !isWebViewReadyRef.current) {
      if (webUiEntryUri) {
        const nextUri = buildWebUiUriWithHash(webUiEntryUri, hashPath);
        setWebViewUri((prev) => (prev === nextUri ? prev : nextUri));
      }
      return;
    }

    dispatchPendingRoute();
  }, [dispatchPendingRoute, pendingRoute, webUiEntryUri]);

  const dispatchNativeBridgeEvent = useCallback(
    (message: { type: string; payload?: Record<string, unknown> }) => {
      if (!webViewRef.current) return false;

      // 실행 정보는 인증을 요청할 수 있는 최상위 번들의 현재 로드 세대에만 보낸다.
      if (message.type.startsWith("RN_FOCUS_LIVE_ACTIVITY_") || message.type === "RN_FLOW_LIVE_ACTIVITY_READY") {
        const send = webUiEntryUri && authDocument.capture(webUiEntryUri);
        if (!send) return false;
        send(message);
        return true;
      }
      if (!isWebViewReadyRef.current) return false;
      const bridgeMessage = JSON.stringify(message);
      webViewRef.current.injectJavaScript(
        `window.dispatchEvent(new CustomEvent('focus-hybrid-native-bridge', { detail: ${bridgeMessage} })); true;`
      );
      return true;
    },
    [authDocument, webUiEntryUri]
  );
  // 구 Web 번들에서 날씨 상태를 요청해도 더 이상 효과를 표시하지 않는다.
  const dispatchCurrentWeatherVisualState = useCallback(() => {
    return dispatchNativeBridgeEvent({
      type: "RN_PAPER_WEATHER_STATE",
      payload: { effect: null, mood: "dreamy", particleClarity: 70 },
    });
  }, [dispatchNativeBridgeEvent]);
  const dispatchPendingFocusLiveActivityControlEvent = useCallback(() => {
    if (!focusAuthReadyRef.current) return;
    const pendingEvent = pendingFocusLiveActivityControlEventRef.current;
    if (!pendingEvent) {
      return;
    }

    dispatchNativeBridgeEvent({
      type: "RN_FOCUS_LIVE_ACTIVITY_CONTROL_EVENT",
      payload: pendingEvent,
    });
  }, [dispatchNativeBridgeEvent]);

  const consumingGeneration = useRef<number | null>(null);
  const consumeAndDispatchPendingFocusLiveActivityControlEvent = useCallback(async () => {
    if (!focusAuthReadyRef.current) return;
    dispatchPendingFocusLiveActivityControlEvent();
    if (pendingFocusLiveActivityControlEventRef.current) {
      return;
    }

    const generation = focusAuthGenerationRef.current;
    if (consumingGeneration.current === generation) return;
    consumingGeneration.current = generation;
    try {
      const event = await consumePendingFocusLiveActivityControlEvent();
      if (!focusAuthReadyRef.current || generation !== focusAuthGenerationRef.current) return;
      const eventRecord = readUnknownRecord(event);
      if (!eventRecord || pendingFocusLiveActivityControlEventRef.current) {
        return;
      }

      pendingFocusLiveActivityControlEventRef.current = eventRecord;
      dispatchPendingFocusLiveActivityControlEvent();
    } catch {
      // 잠금 해제 뒤 다시 조회하며 이벤트와 인증 정보는 기록하지 않는다.
    } finally {
      if (consumingGeneration.current === generation) consumingGeneration.current = null;
    }
  }, [dispatchPendingFocusLiveActivityControlEvent]);

  // ACK 중에는 다음 이벤트를 읽지 않는다. 로그인 교체나 늦은 중복 ACK는 새 항목을 지울 수 없다.
  const acknowledgingEvent = useRef<string | null>(null);
  const ackPendingFocusLiveActivityControlEvent = useCallback(async (payload: { eventId?: unknown }) => {
    const eventId = readUnknownString(payload.eventId);
    const generation = focusAuthGenerationRef.current;
    const pending = pendingFocusLiveActivityControlEventRef.current;
    if (!focusAuthReadyRef.current || !eventId || eventId !== pending?.id || acknowledgingEvent.current) return;
    acknowledgingEvent.current = eventId;
    try {
      const acknowledged = await acknowledgeNativeEvent(eventId);
      if (generation !== focusAuthGenerationRef.current || pendingFocusLiveActivityControlEventRef.current !== pending) return;
      // 순서가 바뀌었으면 메모리만 비우고 다음 폴링에서 영속 큐의 선두를 다시 읽는다.
      pendingFocusLiveActivityControlEventRef.current = null;
      if (acknowledged) void consumeAndDispatchPendingFocusLiveActivityControlEvent();
    } catch {
      // 영속 큐에 남아 있으므로 다음 활성화 때 같은 이벤트를 전달한다.
    } finally {
      acknowledgingEvent.current = null;
    }
  }, [consumeAndDispatchPendingFocusLiveActivityControlEvent]);

  const dispatchCurrentFocusLiveActivitySnapshot = useCallback(
    async (options?: { force?: boolean }) => {
      if (!focusAuthReadyRef.current) return;
      try {
        const generation = focusAuthGenerationRef.current;
        const snapshot = readUnknownRecord(await getCurrentFocusLiveActivitySnapshot());
        if (!focusAuthReadyRef.current || generation !== focusAuthGenerationRef.current) return;
        if (!snapshot) {
          // 인증 만료 등으로 Activity가 사라지면 기존 임시 표시만 해제한다. 제목과 시간은 보관하지 않는다.
          const rollback = pendingFocusRollbackRef.current;
          if (rollback && dispatchNativeBridgeEvent({type: "RN_FOCUS_LIVE_ACTIVITY_SNAPSHOT", payload: rollback})) {
            pendingFocusRollbackRef.current = null;
          }
          lastFocusLiveActivitySnapshotKeyRef.current = null;
          return;
        }

        const dateKey = readUnknownString(snapshot.dateKey);
        const todoId = readUnknownString(snapshot.todoId);
        if (!dateKey || !todoId) {
          return;
        }

        const isPaused = snapshot.isPaused === true ? "paused" : "running";
        // 잠금 중 일시정지 후 재개하면 표시 상태는 같아도 누적 제외 시간과 버전이 달라진다.
        const snapshotKey = JSON.stringify([dateKey, todoId, isPaused, snapshot.revision, snapshot.timerStartedAtMs,
          snapshot.operationId, snapshot.phase]);
        const now = Date.now();
        const didSnapshotChange = lastFocusLiveActivitySnapshotKeyRef.current !== snapshotKey;
        if (didSnapshotChange) {
          focusLiveActivitySnapshotRefreshUntilRef.current = now + 10000;
        }

        if (
          !options?.force &&
          !didSnapshotChange &&
          now > focusLiveActivitySnapshotRefreshUntilRef.current
        ) {
          return;
        }

        const isDispatched = dispatchNativeBridgeEvent({
          type: "RN_FOCUS_LIVE_ACTIVITY_SNAPSHOT",
          payload: snapshot,
        });
        if (isDispatched) {
          pendingFocusRollbackRef.current = snapshot.phase === "pending" ? {
            dateKey, todoId, ownerId: snapshot.ownerId, operationId: snapshot.operationId,
            occurredAtMs: snapshot.occurredAtMs, phase: "failed", isPaused: !snapshot.isPaused,
          } : null;
          lastFocusLiveActivitySnapshotKeyRef.current = snapshotKey;
        }
      } catch {
        // 잠금 해제 후 다시 조회한다.
      }
    },
    [dispatchNativeBridgeEvent]
  );

  const shouldInlineTodoPromptInForeground = useCallback(
    (targetPath: string, promptType: "start_todo" | "focus_target_elapsed") => {
    const view = nativeTodoViewRef.current;
    if (!view.isViewingTodayTodoSurface) {
      return false;
    }

    try {
      const rawSearch = targetPath.split("?", 2)[1] ?? "";
      const params = new URLSearchParams(rawSearch);
      const targetDateKey = params.get("date") ?? formatLocalDateKey(new Date());
      if (targetDateKey !== formatLocalDateKey(new Date())) {
        return false;
      }

      if (promptType === "start_todo") {
        return params.get("startTodoPrompt") === "1";
      }

      return params.get("focusTargetElapsed") === "1";
    } catch {
      return false;
    }
  }, []);

  const handleTodoViewSync = useCallback((payload: TodoViewSyncPayload) => {
    const source =
      payload.source === "date-tasks" || payload.source === "calendar-sheet" || payload.source === "none"
        ? payload.source
        : "none";
    nativeTodoViewRef.current = {
      isViewingTodayTodoSurface: Boolean(payload.isViewingTodayTodoSurface),
      source,
      dateKey: typeof payload.dateKey === "string" ? payload.dateKey : null,
      routePath: typeof payload.routePath === "string" ? payload.routePath : null,
    };
  }, []);

  const {
    handleRestNotificationBridgeMessage,
    requestRestNotificationPermission,
    getRestNotificationPermissionSnapshot,
    getRestExpoPushTokenSnapshot,
  } = useRestNotificationBridge({
    onNavigate: navigateWebViewByTargetPath,
    shouldInlineTodoPromptInForeground,
  });
  const [isCheckingNativeVersion, setIsCheckingNativeVersion] = useState(true);
  const [isPreparingLocalFile, setIsPreparingLocalFile] = useState(false);
  const [launchStatusMessage, setLaunchStatusMessage] = useState<WebUiVersionProgress>(
    "초기 번들 준비중..."
  );
  const [hasInitialWebViewLoaded, setHasInitialWebViewLoaded] = useState(false);
  const [launchAttempt, setLaunchAttempt] = useState(0);
  const [launchFailure, setLaunchFailure] = useState<string>();
  const [overlayReady, setOverlayReady] = useState(false);
  const handleOverlayReady = useCallback(() => {
    SplashScreen.hide();
    setOverlayReady(true);
  }, []);
  // 일부 호스트에서 레이아웃 이벤트가 누락돼도 오류 안내와 재시도는 노출해야 한다.
  useEffect(() => {
    if (overlayReady) return;
    const fallback = setTimeout(handleOverlayReady, 1500);
    return () => clearTimeout(fallback);
  }, [overlayReady, handleOverlayReady]);
  const [hasLaunchOverlayExited, setHasLaunchOverlayExited] = useState(false);
  const lastLocalUri = useRef("");
  const [recovery] = useState(() => createWebViewRecovery({
    initialState: AppState.currentState,
    invalidate() {
      // 문서에 연결된 응답만 폐기한다. 로그인과 ACK 대기 이벤트는 새 문서에서 다시 동기화한다.
      authDocument.invalidate();
      pendingDocumentAuth.current = null;
      pendingFocusRollbackRef.current = null;
      focusAuthGenerationRef.current++;
      focusAuthReadyRef.current = false;
      isWebViewReadyRef.current = false;
    },
    probe(id) {
      const entry = lastLocalUri.current.split("#", 1)[0];
      if (!isWebViewReadyRef.current || !webViewRef.current || !authDocument.capture(entry)) return false;
      webViewRef.current.injectJavaScript(webViewProbeScript(entry, id));
      return true;
    },
    remount(generation) {
      const previous = lastLocalUri.current;
      const target = pendingRoute.target();
      setWebViewUri(uri => {
        if (!uri) return null;
        const entry = uri.split("#", 1)[0];
        return target ? buildWebUiUriWithHash(entry, target) : restoreWebViewUri(entry, previous);
      });
      setCanGoBack(false);
      setIsExternalNavigation(false);
      setWebViewGeneration(generation);
    },
    failed() {
      setHasInitialWebViewLoaded(false);
      setLaunchFailure("화면을 다시 열 수 없어요");
      setHasLaunchOverlayExited(false);
    },
  }));
  useEffect(() => () => recovery.dispose(), [recovery]);
  const { width, fontScale } = useWindowDimensions();
  const safeAreaInsets = useSafeAreaInsets();
  const hybridApiOrigin = useMemo(() => resolveHybridApiOrigin(), []);
  const webUiReleaseChannel = useMemo(
    () =>
      resolveWebUiReleaseChannel({
        explicitChannel: process.env.EXPO_PUBLIC_WEBUI_CHANNEL,
        isDev: __DEV__,
      }),
    []
  );
  const webUiManifestUrl = useMemo(
    () =>
      resolveWebUiManifestUrl({
        channel: webUiReleaseChannel,
        manifestUrl: process.env.EXPO_PUBLIC_WEBUI_MANIFEST_URL,
      }),
    [webUiReleaseChannel]
  );
  const nativeAppVersionPolicyUrl = useMemo(
    () =>
      resolveNativeAppVersionPolicyUrl({
        explicitUrl: process.env.EXPO_PUBLIC_MINIMUM_APP_VERSION_URL,
        webUiManifestUrl,
      }),
    [webUiManifestUrl]
  );

  const uiScale = useMemo(() => {
    const effectiveWidth = width / clamp(fontScale, 1, 1.2);
    const rawScale = effectiveWidth / BASE_WIDTH;
    return clamp(rawScale, MIN_SCALE, MAX_SCALE);
  }, [fontScale, width]);
  const nativeSafeAreaBottomPx = Math.max(0, Math.round(safeAreaInsets.bottom));
  const nativeSafeAreaTopPx = Math.max(0, Math.round(safeAreaInsets.top));

  const calendarLayoutVars = useMemo(() => {
    const normalizedFontScale = clamp(fontScale, 1, 1.2);
    const effectiveWidth = width / normalizedFontScale;
    const estimatedCellWidthPx = effectiveWidth / 7;
    const iconSizePx = Math.round(clamp(estimatedCellWidthPx * 0.12, 6, 8));
    const iconPaddingPx = 1;
    const iconGapPx = 1;
    const iconCircleWidthPx = iconSizePx + iconPaddingPx * 2 + 2;
    const iconSlotSingleWidthPx = Math.round(clamp(iconCircleWidthPx + 1, 9, 12));
    const iconSlotDoubleWidthPx = Math.round(clamp(iconCircleWidthPx * 2 + iconGapPx + 1, 18, 24));
    const cellMinHeightRem = 0;
    const topRowHeightRem = clamp(1.08 + (normalizedFontScale - 1) * 0.24, 1.08, 1.24);
    const numberFontRem = clamp(estimatedCellWidthPx / 66, 0.74, 0.9);
    const dateSlotWidthCh = estimatedCellWidthPx < 46 ? 1.75 : 2;

    return {
      iconSizePx,
      iconPaddingPx,
      iconGapPx,
      iconSlotSingleWidthPx,
      iconSlotDoubleWidthPx,
      dateSlotWidthCh,
      cellMinHeightRem,
      topRowHeightRem,
      numberFontRem,
    };
  }, [fontScale, width]);

  const applyScaleScript = useMemo(
    () =>
      `(() => {
        if (window.location.protocol !== 'file:') {
          return true;
        }
        const root = document.documentElement;
        root.style.setProperty('--ui-scale', '${uiScale.toFixed(3)}');
        root.style.setProperty('--native-safe-area-inset-bottom', '${nativeSafeAreaBottomPx}px');
        root.style.setProperty('--native-safe-area-inset-top', '${nativeSafeAreaTopPx}px');
        root.style.setProperty('--calendar-cell-min-h', '${calendarLayoutVars.cellMinHeightRem.toFixed(
          3
        )}rem');
        root.style.setProperty('--calendar-top-row-h', '${calendarLayoutVars.topRowHeightRem.toFixed(3)}rem');
        root.style.setProperty('--calendar-icon-size', '${calendarLayoutVars.iconSizePx}px');
        root.style.setProperty('--calendar-icon-padding', '${calendarLayoutVars.iconPaddingPx}px');
        root.style.setProperty('--calendar-icon-gap', '${calendarLayoutVars.iconGapPx}px');
        root.style.setProperty('--calendar-icon-slot-single-w', '${
          calendarLayoutVars.iconSlotSingleWidthPx
        }px');
        root.style.setProperty('--calendar-icon-slot-double-w', '${
          calendarLayoutVars.iconSlotDoubleWidthPx
        }px');
        root.style.setProperty('--calendar-date-slot-w', '${calendarLayoutVars.dateSlotWidthCh.toFixed(
          2
        )}ch');
        root.style.setProperty('--calendar-date-number-size', '${calendarLayoutVars.numberFontRem.toFixed(
          3
        )}rem');
        // iOS에서는 WebView 자체가 줄어든다. 닫힘 직전 innerHeight를 고정하지 않는다.
        if (${nativePlatform === "ios"}) {
          root.dataset.nativeResizeHost = 'ios';
          root.style.setProperty('--app-viewport-height', '100%');
          return true;
        }
        const syncViewportHeight = () => {
          const nextHeight = window.innerHeight || root.clientHeight;
          if (nextHeight > 0) {
            root.style.setProperty('--app-viewport-height', nextHeight + 'px');
          }
        };
        syncViewportHeight();
        if (!window.__focusHybridViewportHeightSyncInstalled) {
          window.__focusHybridViewportHeightSyncInstalled = true;
          window.addEventListener('resize', syncViewportHeight, { passive: true });
          window.addEventListener('orientationchange', syncViewportHeight, { passive: true });
        }
      })(); true;`,
    [calendarLayoutVars, nativePlatform, nativeSafeAreaBottomPx, nativeSafeAreaTopPx, uiScale]
  );
  const webDebugBridgeScript = useMemo(
    () => `(() => {
      const post = (type) => {
        try {
          window.ReactNativeWebView?.postMessage(JSON.stringify({ __wvDebug: true, type }));
        } catch {}
      };
      // AI 입력이나 인증 토큰이 포함될 수 있는 오류 스택·콘솔 인자를 네이티브 로그로 복사하지 않는다.
      window.addEventListener('error', () => post('window-error'));
      window.addEventListener('unhandledrejection', () => post('unhandledrejection'));
      window.__HYBRID_API_ORIGIN__ = ${JSON.stringify(hybridApiOrigin)};
      window.__HYBRID_APP_SCHEME__ = ${JSON.stringify(nativeAppScheme)};
      window.__HYBRID_GOOGLE_LOGIN__ = ${JSON.stringify(supportsGoogleLogin)};
      window.__HYBRID_NATIVE_PLATFORM__ = ${JSON.stringify(nativePlatform)};
      post('bridge-ready');
    })(); true;`,
    [hybridApiOrigin, nativeAppScheme, nativePlatform]
  );
  const injectedBeforeContentLoaded = useMemo(
    () => `${styleScript}\n${webDebugBridgeScript}\n${applyScaleScript}`,
    [styleScript, webDebugBridgeScript, applyScaleScript]
  );

  const refreshNativeWeatherSnapshot = useCallback(async () => {
    dispatchNativeBridgeEvent({ type: "RN_WEATHER_SNAPSHOT", payload: {} });
  }, [dispatchNativeBridgeEvent]);

  useEffect(() => {
    // 권한 인트로는 앱 첫 진입 시점에서 노출
    let cancelled = false;
    const showPermissionIntroIfNeeded = async () => {
      try {
        const hasSeenIntro = await hasSeenNativePermissionIntro();
        if (cancelled) {
          return;
        }
        if (!hasSeenIntro) {
          setIsPermissionIntroVisible(true);
        }
      } catch (error) {
        console.log("Failed to initialize notification permission intro after login:", error);
        if (!cancelled) {
          setIsPermissionIntroVisible(true);
        }
      } finally {
        if (!cancelled) {
          setIsPermissionIntroReady(true);
        }
      }
    };

    void showPermissionIntroIfNeeded();
    return () => {
      cancelled = true;
    };
  }, []);

  const completePermissionIntro = async () => {
    await markNativePermissionIntroAsSeen();
    setIsPermissionIntroVisible(false);
  };

  const handleRequestNotificationPermission = async () => {
    setIsRequestingNotificationPermission(true);
    try {
      await requestRestNotificationPermission();
    } catch (error) {
      console.log("Failed to request notification permission from intro screen:", error);
    } finally {
      await completePermissionIntro();
      setIsRequestingNotificationPermission(false);
    }
  };

  useEffect(() => {
    let cancelled = false;

    const prepareLocalHtmlFile = async () => {
      const nativeAppVersion = resolveNativeAppVersion() ?? "1.0.0";

      setIsCheckingNativeVersion(true);
      setIsPreparingLocalFile(false);
      setIsNativeUpdateRequired(false);
      setNativeUpdateStoreUrl(null);

      try {
        const updateRequirement = await checkNativeAppVersionPolicy({
          policyUrl: nativeAppVersionPolicyUrl,
          channel: webUiReleaseChannel,
          platform: nativePlatform,
          currentVersion: nativeAppVersion,
        });
        if (cancelled) {
          return;
        }
        if (updateRequirement) {
          setNativeUpdateStoreUrl(updateRequirement.storeUrl);
          setIsNativeUpdateRequired(true);
          setIsCheckingNativeVersion(false);
          return;
        }
      } catch (error) {
        console.log("Failed to check native app version policy:", error);
      }

      if (cancelled) {
        return;
      }

      setIsCheckingNativeVersion(false);
      setIsPreparingLocalFile(true);

      try {
        setLaunchStatusMessage("초기 번들 준비중...");
        const prepared = await prepareWebUiBundleVersion({
          embeddedFiles: embeddedWebUiFiles,
          releaseChannel: webUiReleaseChannel,
          manifestUrl: webUiManifestUrl,
          forceEmbeddedRefresh: __DEV__,
          onProgress: status => {
            if (!cancelled) setLaunchStatusMessage(status);
          },
        });

        if (cancelled) {
          return;
        }

        console.log("Prepared local web-ui file:", prepared.localIndexUri);
        const shouldReloadWebView = hasPreparedEmbeddedWebUiRef.current;
        hasPreparedEmbeddedWebUiRef.current = true;
        setLocalFileUri(prepared.localIndexUri);
        setWebUiEntryUri(prepared.entryUri);
        setWebViewUri(prepared.entryUri);
        if (shouldReloadWebView) {
          requestAnimationFrame(() => webViewRef.current?.reload());
        }
      } catch (error) {
        console.log("Failed to prepare local web-ui file:", error);
        if (!cancelled && !hasShownFatalStartupAlertRef.current) {
          hasShownFatalStartupAlertRef.current = true;
          if (hasPreparedEmbeddedWebUiRef.current) showWebUiStartupErrorAlert(error);
          else setLaunchFailure(resolveLaunchFailure(error));
        }
      } finally {
        if (!cancelled) {
          setIsPreparingLocalFile(false);
        }
      }
    };

    void prepareLocalHtmlFile();
    return () => {
      cancelled = true;
    };
  }, [
    embeddedWebUiBundleHash,
    launchAttempt,
    nativeAppVersionPolicyUrl,
    nativePlatform,
    webUiManifestUrl,
    webUiReleaseChannel,
  ]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (webViewRef.current && canGoBack) {
        webViewRef.current.goBack();
        return true;
      }
      return false;
    });

    return () => {
      subscription.remove();
    };
  }, [canGoBack]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      const previousState = appStateRef.current;
      appStateRef.current = nextState;

      if (previousState === nextState) {
        return;
      }

      recovery.stateChanged(nextState);
      dispatchNativeBridgeEvent({
        type: "RN_APP_STATE_CHANGED",
        payload: {
          state: nextState,
          previousState,
          isActive: nextState === "active",
        },
      });

      if (nextState === "active") {
        if (!focusAuthReadyRef.current && focusAuthIdentityRef.current && webUiEntryUri) {
          authDocument.capture(webUiEntryUri)?.({type: "RN_LIVE_ACTIVITY_AUTH_REQUEST"});
        }
        void consumeAndDispatchPendingFocusLiveActivityControlEvent();
        void dispatchCurrentFocusLiveActivitySnapshot({ force: true });
        setTimeout(() => {
          void consumeAndDispatchPendingFocusLiveActivityControlEvent();
          void dispatchCurrentFocusLiveActivitySnapshot({ force: true });
        }, 900);
        setTimeout(() => {
          void consumeAndDispatchPendingFocusLiveActivityControlEvent();
          void dispatchCurrentFocusLiveActivitySnapshot({ force: true });
        }, 2200);
      }
    });

    return () => {
      subscription.remove();
    };
  }, [
    authDocument, webUiEntryUri, recovery,
    consumeAndDispatchPendingFocusLiveActivityControlEvent,
    dispatchCurrentFocusLiveActivitySnapshot,
    dispatchNativeBridgeEvent,
  ]);

  useEffect(() => observeFocusControl(() => {
    void dispatchCurrentFocusLiveActivitySnapshot({ force: true });
    void consumeAndDispatchPendingFocusLiveActivityControlEvent();
  }), [consumeAndDispatchPendingFocusLiveActivityControlEvent, dispatchCurrentFocusLiveActivitySnapshot]);

  useEffect(() => {
    void consumeAndDispatchPendingFocusLiveActivityControlEvent();
    void dispatchCurrentFocusLiveActivitySnapshot({ force: true });
  }, [consumeAndDispatchPendingFocusLiveActivityControlEvent, dispatchCurrentFocusLiveActivitySnapshot]);

  useEffect(() => {
    const intervalId = setInterval(() => {
      if (appStateRef.current !== "active" || !isWebViewReadyRef.current) {
        return;
      }

      void consumeAndDispatchPendingFocusLiveActivityControlEvent();
      void dispatchCurrentFocusLiveActivitySnapshot();
    }, 1500);

    return () => {
      clearInterval(intervalId);
    };
  }, [consumeAndDispatchPendingFocusLiveActivityControlEvent, dispatchCurrentFocusLiveActivitySnapshot]);

  useEffect(() => {
    const handleDeepLink = (event: { url: string }) => {
      const nativeRoutePath = resolveNativeRoutePathFromUrl(event.url, nativeAppScheme);
      if (nativeRoutePath) {
        navigateWebViewByTargetPath(nativeRoutePath);
      }
    };

    const subscription = Linking.addEventListener("url", handleDeepLink);
    void Linking.getInitialURL()
      .then((url) => {
        if (url) {
          handleDeepLink({ url });
        }
      })
      .catch(() => {
        console.log("Failed to read initial URL");
      });

    return () => {
      subscription.remove();
    };
  }, [nativeAppScheme, navigateWebViewByTargetPath]);

  useEffect(() => {
    if (!webUiEntryUri || !webViewRef.current) {
      return;
    }

    if (!webViewUri) {
      setWebViewUri(webUiEntryUri);
    }

    webViewRef.current.injectJavaScript(applyScaleScript);
  }, [webUiEntryUri, webViewUri, applyScaleScript]);

  const source = useMemo(() => webViewUri ? { uri: webViewUri } : null, [webViewUri]);
  const applyWeatherSettingsSync = useCallback(() => {
    dispatchCurrentWeatherVisualState();
  }, [dispatchCurrentWeatherVisualState]);

  /** 이전 계정에서 받은 잠금화면 이벤트가 새 Web 인증 범위로 전달되지 않게 한다. */
  const syncFocusLiveActivityAuth = useCallback(async (payload: AuthStateSyncPayload) => {
    const token = readUnknownString(payload.token);
    const origin = readUnknownString(payload.apiOrigin);
    const next = payload.loggedIn === true && token && origin && origin === hybridApiOrigin
      ? { token, origin } : null;
    const previous = focusAuthIdentityRef.current;
    if (previous?.token !== next?.token || previous?.origin !== next?.origin) {
      focusAuthGenerationRef.current++;
      focusAuthReadyRef.current = false;
      pendingFocusLiveActivityControlEventRef.current = null;
      pendingFocusRollbackRef.current = null;
      lastFocusLiveActivitySnapshotKeyRef.current = null;
      focusLiveActivitySnapshotRefreshUntilRef.current = 0;
    }
    focusAuthIdentityRef.current = next;
    const generation = focusAuthGenerationRef.current;
    const result = await callFocusLiveActivityModule("configure", next ? payload : { loggedIn: false });
    if (generation !== focusAuthGenerationRef.current) return result;
    focusAuthReadyRef.current = Boolean(next && readUnknownRecord(result)?.configured);
    if (focusAuthReadyRef.current) {
      if (supportsNativeFlow()) dispatchNativeBridgeEvent({
        type: "RN_FLOW_LIVE_ACTIVITY_READY", payload: { ownerId: payload.ownerId, homeWidget: supportsHomeWidget() },
      });
      void consumeAndDispatchPendingFocusLiveActivityControlEvent();
      void dispatchCurrentFocusLiveActivitySnapshot({ force: true });
    }
    return result;
  }, [consumeAndDispatchPendingFocusLiveActivityControlEvent, dispatchCurrentFocusLiveActivitySnapshot, dispatchNativeBridgeEvent, hybridApiOrigin]);

  const sendBridgeResult = useCallback(
    (message: { type: string; requestId?: string | null; payload?: unknown }) => {
      if (!recovery.isCurrent(webViewGeneration)) return;
      webViewRef.current?.injectJavaScript(
        `window.dispatchEvent(new CustomEvent('focus-hybrid-native-bridge', { detail: ${JSON.stringify(message)} })); true;`
      );
    },
    [recovery, webViewGeneration]
  );

  const bridgeDeps = useMemo<RouteWebViewBridgeDeps>(
    () => ({
      sync: {
        handleTodoViewSync,
        applyWeatherSettingsSync,
        refreshNativeWeatherSnapshot,
        dispatchCurrentWeatherVisualState,
        syncFocusLiveActivityAuth,
      },
      notification: {
        sendBridgeResult,
        requestRestNotificationPermission: async () => {
          await requestRestNotificationPermission();
        },
        getRestNotificationPermissionSnapshot,
        getRestExpoPushTokenSnapshot,
        openAppSettings: async () => {
          await Linking.openSettings().catch((error) => {
            console.log("Failed to open settings from web bridge:", error);
          });
        },
      },
      location: createNativeLocationBridgeDeps(sendBridgeResult),
      version: createNativeVersionBridgeDeps({
        sendBridgeResult,
        webUiReleaseChannel,
        platform: nativePlatform,
      }),
      focusLiveActivity: createNativeFocusLiveActivityBridgeDeps(
        ackPendingFocusLiveActivityControlEvent
      ),
      syncStyle,
      haptics: handleHapticBridge,
    }),
    [
      ackPendingFocusLiveActivityControlEvent,
      applyWeatherSettingsSync,
      getRestExpoPushTokenSnapshot,
      getRestNotificationPermissionSnapshot,
      syncStyle,
      handleHapticBridge,
      handleTodoViewSync,
      nativePlatform,
      refreshNativeWeatherSnapshot,
      dispatchCurrentWeatherVisualState,
      syncFocusLiveActivityAuth,
      requestRestNotificationPermission,
      sendBridgeResult,
      webUiReleaseChannel,
    ]
  );

  const handleMessage = async (event: WebViewMessageEvent) => {
    if (!recovery.isCurrent(webViewGeneration)) return;
    const { data } = event.nativeEvent;

    try {
      const parsedData = JSON.parse(data);
      if (parsedData?.type === "DAYLO_WEBVIEW_AWAKE") {
        if (authDocument.capture(event.nativeEvent.url)) recovery.acknowledged(parsedData.id);
        return;
      }
      if (parsedData?.type === "DAYLO_ROUTE_APPLIED") {
        if (authDocument.capture(event.nativeEvent.url)) pendingRoute.acknowledge(parsedData.id);
        return;
      }
      if (parsedData?.__wvDebug) {
        if (__DEV__ && ["window-error", "unhandledrejection", "bridge-ready"].includes(parsedData.type)) {
          console.log("[WebView debug]", parsedData.type);
        }
        return;
      }
      const type = readUnknownString(parsedData?.type);
      if (type === "REST_AUTH_STATE_SYNC" || type === "REST_FLOW_LIVE_ACTIVITY_SYNC" ||
          type === "REST_HOME_WIDGET_SYNC" ||
          type.startsWith("REST_FOCUS_LIVE_ACTIVITY_")) {
        const sender = event.nativeEvent.url;
        if (!authDocument.capture(sender)) {
          // 첫 로드가 확정되기 전에 도착한 인증은 동일 엔트리의 onLoad까지 보류한다.
          if (type === "REST_AUTH_STATE_SYNC" && !isWebViewReadyRef.current && webUiEntryUri &&
              sender.split("#", 1)[0] === webUiEntryUri.split("#", 1)[0]) {
            pendingDocumentAuth.current = readUnknownRecord(parsedData.payload);
          }
          return;
        }
        if (type === "REST_AUTH_STATE_SYNC") pendingDocumentAuth.current = null;
      }
      // 인증 전용 송신자는 요청을 받은 시점에만 만들고 다른 브릿지 동작에는 적용하지 않는다.
      const isLogin = parsedData?.type === "REST_AUTH_GOOGLE_LOGIN_REQUEST" ||
        parsedData?.type === "REST_AUTH_APPLE_LOGIN_REQUEST";
      const sendAuthResult = isLogin ? authDocument.capture(event.nativeEvent.url) : null;
      if (isLogin && !sendAuthResult) return;
      const isHandledBridgeMessage = await routeWebViewBridgeMessage(parsedData, sendAuthResult
        ? { ...bridgeDeps, auth: createNativeAuthBridgeDeps({ sendBridgeResult: sendAuthResult, hybridApiOrigin }) }
        : bridgeDeps);
      if (isHandledBridgeMessage) {
        return;
      }

      const isHandledNotificationBridgeMessage = await handleRestNotificationBridgeMessage(parsedData);
      if (isHandledNotificationBridgeMessage) {
        return;
      }
      // 처리하지 않는 새 메시지는 구 브릿지와 호환되도록 무시한다.
    } catch {
      console.log("Failed to handle web bridge message");
    }
  };

  const showPermissionIntro =
    !isCheckingNativeVersion &&
    !isNativeUpdateRequired &&
    isPermissionIntroReady &&
    isPermissionIntroVisible;
  const isLaunchDestinationReady = isNativeUpdateRequired || showPermissionIntro || hasInitialWebViewLoaded;

  const retryLaunch = useCallback(() => {
    recovery.retry();
    setLaunchFailure(undefined);
    if (!hasShownFatalStartupAlertRef.current) return;
    hasShownFatalStartupAlertRef.current = false;
    setIsCheckingNativeVersion(true);
    setLaunchAttempt(value => value + 1);
  }, [recovery]);
  const shouldShowLaunchOverlay =
    isCheckingNativeVersion ||
    !overlayReady ||
    Boolean(launchFailure) ||
    FORCE_LAUNCH_OVERLAY_FOR_TEST ||
    isPreparingLocalFile ||
    !isLaunchDestinationReady;
  const handleLaunchOverlayExitComplete = useCallback(() => {
    setHasLaunchOverlayExited(true);
  }, []);

  return (
    <View style={styles.container}>
      <StatusBar style={hasLaunchOverlayExited ? statusBar : "light"} />
      {!hasLaunchOverlayExited ? (
        <FocusLaunchOverlay
          statusMessage={isCheckingNativeVersion ? "버전 체크중..." : launchStatusMessage}
          onOverlayReady={handleOverlayReady}
          errorMessage={launchFailure}
          onRetry={retryLaunch}
          isReady={!shouldShowLaunchOverlay}
          onExitComplete={handleLaunchOverlayExitComplete}
        />
      ) : null}
      <SafeAreaView style={[styles.container, canvas]} edges={["top"]}>
        {styleReady && source && !isCheckingNativeVersion && !showPermissionIntro && !isNativeUpdateRequired ? (
          <View ref={webViewContainerRef} collapsable={false} style={[styles.webViewContainer, canvas, { paddingBottom: keyboardInset }]}>
            <WebView
              key={webViewGeneration}
              ref={webViewRef}
              style={[styles.webView, canvas]}
              source={source}
              originWhitelist={["*"]}
              javaScriptEnabled
              domStorageEnabled
              hideKeyboardAccessoryView
              allowsBackForwardNavigationGestures={isExternalNavigation}
              scrollEnabled={!managesKeyboard}
              bounces={false}
              overScrollMode="never"
              injectedJavaScriptBeforeContentLoaded={injectedBeforeContentLoaded}
              allowingReadAccessToURL={`${FileSystem.cacheDirectory}web-ui/`}
              allowFileAccess
              allowFileAccessFromFileURLs
              allowUniversalAccessFromFileURLs
              onShouldStartLoadWithRequest={(request) => {
                if (!recovery.isCurrent(webViewGeneration)) return false;
                if (hasNativeAppProtocol(request.url, nativeAppScheme)) {
                  const nativeRoutePath = resolveNativeRoutePathFromUrl(request.url, nativeAppScheme);
                  if (nativeRoutePath) {
                    navigateWebViewByTargetPath(nativeRoutePath);
                  }
                  return false;
                }

                if (
                  isMainFrameWebViewRequest(request) &&
                  shouldOpenUrlOutsideWebView(request.url, [webUiEntryUri, localFileUri])
                ) {
                  void openUrlOutsideWebView(request.url);
                  return false;
                }

                return true;
              }}
              onLoadStart={() => {
                if (recovery.isCurrent(webViewGeneration)) recovery.loadStarted();
              }}
              onLoad={event => {
                // onLoadEnd는 로드 실패 때도 호출되므로 성공한 문서만 준비 상태로 바꾼다.
                if (!recovery.isCurrent(webViewGeneration)) return;
                recovery.loadSucceeded();
                authDocument.loaded(event.nativeEvent.url, webUiEntryUri);
                isWebViewReadyRef.current = true;
                const pendingAuth = pendingDocumentAuth.current;
                pendingDocumentAuth.current = null;
                if (pendingAuth && webUiEntryUri && authDocument.capture(webUiEntryUri)) {
                  void syncFocusLiveActivityAuth(pendingAuth).catch(() => {});
                }
                setHasInitialWebViewLoaded(true);
                if (webViewRef.current) {
                  webViewRef.current.injectJavaScript(applyScaleScript);
                }
                void refreshNativeWeatherSnapshot();
                dispatchCurrentWeatherVisualState();
                void consumeAndDispatchPendingFocusLiveActivityControlEvent();
                void dispatchCurrentFocusLiveActivitySnapshot({ force: true });
                dispatchPendingRoute();
              }}
              onLoadProgress={(event) => {
                console.log("WebView load progress:", event.nativeEvent.progress);
              }}
              onNavigationStateChange={(navState) => {
                if (!recovery.isCurrent(webViewGeneration)) return;
                setCanGoBack(navState.canGoBack);
                const nextUrl = navState.url ?? "";
                if (webUiEntryUri && nextUrl.split("#", 1)[0] === webUiEntryUri) {
                  lastLocalUri.current = nextUrl;
                }
                setIsExternalNavigation(!nextUrl.startsWith("file://"));
                nativeTodoViewRef.current = parseTodoViewSnapshotFromWebViewUrl(nextUrl);
              }}
              onMessage={handleMessage}
              onHttpError={(event) => {
                if (!recovery.isCurrent(webViewGeneration)) return;
                console.log("WebView HTTP error:", event.nativeEvent.statusCode);
              }}
              onRenderProcessGone={() => {
                if (recovery.isCurrent(webViewGeneration)) recovery.terminated();
              }}
              onContentProcessDidTerminate={() => {
                if (recovery.isCurrent(webViewGeneration)) recovery.terminated();
              }}
              onError={() => {
                if (!recovery.isCurrent(webViewGeneration)) return;
                // 캐시가 사라진 경우에는 수동 재시도 시 번들 준비부터 다시 수행한다.
                hasPreparedEmbeddedWebUiRef.current = false;
                hasShownFatalStartupAlertRef.current = true;
                setWebViewUri(null);
                recovery.loadFailed();
              }}
            />
          </View>
        ) : null}
        {showPermissionIntro ? (
          <PermissionIntroModal
            palette={palette}
            isRequestingNotificationPermission={isRequestingNotificationPermission}
            onRequestNotificationPermission={handleRequestNotificationPermission}
          />
        ) : null}
        {isNativeUpdateRequired ? (
          <NativeUpdateRequiredModal
            palette={palette}
            onUpdatePress={() => {
              void openNativeAppMarket(nativeUpdateStoreUrl).catch((openError) => {
                console.log("Failed to open app market:", openError);
              });
            }}
          />
        ) : null}
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  webViewContainer: {
    flex: 1,
  },
  webView: {
    flex: 1,
    zIndex: 1,
  },
});
