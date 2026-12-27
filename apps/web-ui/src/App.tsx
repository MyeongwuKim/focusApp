import { settingsTitle } from "./features/settings/menu";
import { FiChevronLeft, FiSearch } from "react-icons/fi";
import { OfflineThoughtSync } from "./features/thinking-space/OfflineThoughtStatus";
import { CaptureProvider } from "./features/capture/CaptureProvider";
import { DayloHomeRootPage } from "./pages/DayloHomeRootPage";
import { ThinkingSpaceRoutePage } from "./pages/ThinkingSpaceRoutePage";
import { DayloPopMenu } from "./features/daylo/DayloPopMenu";
import { DayloCalendarPage } from "./features/daylo/DayloCalendarPage";
import { DayloActivityPage } from "./features/daylo/DayloActivityPage";
import { getAuthSessionGeneration } from "./api/authSession";
import { useHomeWidget } from "./features/daylo/useHomeWidget";
import { useFlowLiveActivity } from "./features/daylo/useFlowLiveActivity";
import { shouldReconcileFocusSnapshot } from "./features/daylo/nativeFocusPreview";
import { reconcileFocusSnapshot, reconcileLiveActivity, recoverFocusOperation, refreshExecutionOnReturn, retryFocusRecovery } from "./queries/reconcileLiveActivity";
import { ROUTE_LABEL } from "./routes/route-config";
import "./features/daylo/daylo.css";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { LoginPage } from "./pages/LoginPage";
import { Toast } from "./components/Toast";
import { ConfirmModal } from "./components/ConfirmModal";
import { ActionSheet } from "./components/ActionSheet";
import { BackendConnectionBanner } from "./components/BackendConnectionBanner";
import { AppNavigationProvider } from "./providers/AppNavigationProvider";
import { confirm, useAppStore, useAuthStore, useWeatherStore } from "./stores";
import type { RouteKey } from "./routes/types";
import {
  getNotificationPermissionStatus,
} from "./utils/notifications";
import {
  prepareDayloHaptics,
  getNativeExpoPushToken,
  markFlowLiveActivityReady,
  supportsHomeWidget,
  syncNativeAuthState,
  syncNativeTodoView,
  syncNativeWeatherSettings,
} from "./utils/nativeBridge";
import { registerPushDeviceToken } from "./api/pushDeviceTokenApi";
import { fetchNotificationSettings, updateNotificationSettings } from "./api/notificationSettingsApi";
import { queryClient } from "./queryClient";
import {
  dailyLogByDateQueryKey,
  dailyLogsByMonthQueryKey,
  statsDailyDetailQueryKey,
  type DailyLogDetailPayload,
} from "./queries";
import { getApiOrigin } from "./api/graphqlEndpoint";
import { useOverlayRouteNavigation } from "./hooks/useOverlayRouteNavigation";
import { useAuthSessionGuard } from "./hooks/useAuthSessionGuard";
import { isNativeWebViewRuntime } from "./utils/runtimeEnvironment";
import { formatDateKey } from "./utils/holidays";
import { RoutePageFallback } from "./components/route-loading/RoutePageFallback";
import {
  LazyLaterPage,
  LazyMemoArchiveRoutePage,
  LazySettingsPage,
} from "./routes/lazy-route-pages";

const SETTINGS_GUIDE_PROMPTED_KEY_PREFIX = "focus-settings-guide-prompted-v1";

// 시트·Pop의 자동 포커스가 터치 직후 버튼 테두리를 남기지 않도록 입력 방식을 구분한다.
const focusHandlers = {
  onPointerDownCapture: (event: React.PointerEvent<HTMLElement>) => { event.currentTarget.dataset.pointer = "true"; },
  onKeyDownCapture: (event: React.KeyboardEvent<HTMLElement>) => { delete event.currentTarget.dataset.pointer; },
};

function hasSeenSettingsGuidePrompt(userId: string) {
  if (typeof window === "undefined" || !userId) {
    return true;
  }
  try {
    return window.localStorage.getItem(`${SETTINGS_GUIDE_PROMPTED_KEY_PREFIX}:${userId}`) === "1";
  } catch {
    return true;
  }
}

function markSettingsGuidePromptSeen(userId: string) {
  if (typeof window === "undefined" || !userId) {
    return;
  }
  try {
    window.localStorage.setItem(`${SETTINGS_GUIDE_PROMPTED_KEY_PREFIX}:${userId}`, "1");
  } catch {
    // ignore local storage failures
  }
}

function readUnknownRecord(value: unknown) {
  if (!value || typeof value !== "object") {
    return null;
  }
  return value as Record<string, unknown>;
}

function readUnknownString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function isNativeDailyLogPayload(value: unknown): value is DailyLogDetailPayload {
  const record = readUnknownRecord(value);
  return Boolean(record && readUnknownString(record.dateKey) && Array.isArray(record.todos));
}

function resolveTodayTodoViewContext(input: {
  pathname: string;
  search: string;
  activeRoute: RouteKey;
  selectedDateKey: string | null;
}) {
  const todayKey = formatDateKey(new Date());
  const searchParams = new URLSearchParams(input.search);
  const routePath = `${input.pathname}${input.search}`;

  if (input.activeRoute === "dateTasks") {
    const dateKey = searchParams.get("date") ?? todayKey;
    return {
      isViewingTodayTodoSurface: dateKey === todayKey,
      source: "date-tasks" as const,
      dateKey,
      routePath,
    };
  }

  if (input.activeRoute === "calendar" && searchParams.get("sheet") === "1") {
    const dateKey = searchParams.get("date") ?? input.selectedDateKey ?? todayKey;
    return {
      isViewingTodayTodoSurface: dateKey === todayKey,
      source: "calendar-sheet" as const,
      dateKey,
      routePath,
    };
  }

  return {
    isViewingTodayTodoSurface: false,
    source: "none" as const,
    dateKey: null,
    routePath,
  };
}

function App() {
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const openMenu = useCallback(() => {
    setIsDrawerOpen(true);
  }, []);
  const closeMenu = useCallback(() => {
    setIsDrawerOpen(false);
  }, []);
  const {
    activeRoute,
    locationPathname,
    locationSearch,
    mainRoutePath,
    navigationActions,
    overlayRoute,
    overlayCurrentEntry,
    overlayRenderEntries,
    overlaySwipeState,
    isOverlayEntering,
    getOverlayEntryStyle,
    getOverlayTouchHandlers,
  } = useOverlayRouteNavigation({ openMenu, closeMenu });
  const goSettings = navigationActions.goSettings;
  const {
    authToken,
    isSessionVerified,
    isLoggedIn,
    isAuthCallbackRoute,
    hasAuthSessionScopeMismatch,
    backendBootState,
    backendBootError,
    retryBackendBoot,
  } = useAuthSessionGuard({
    activeRoute,
    mainRoutePath,
  });
  useFlowLiveActivity(isSessionVerified);
  const refreshWidget = useHomeWidget(isSessionVerified);
  const syncedNotificationAuthTokenRef = useRef<string | null>(null);
  const weatherMood = useWeatherStore((state) => state.weatherMood);
  const weatherParticleClarity = useWeatherStore((state) => state.weatherParticleClarity);
  const selectedDateKey = useAppStore((state) => state.selectedDateKey);
  // 이전 앱의 날짜·알림 링크에서도 선택한 날짜와 집중 대상을 유지한다.
  useEffect(() => {
    if (!isLoggedIn || isAuthCallbackRoute || hasAuthSessionScopeMismatch) return;
    const params = new URLSearchParams(locationSearch);
    const legacyDate = locationPathname.startsWith("/date-tasks/");
    const calendarSheet = activeRoute === "calendar" && params.get("sheet") === "1";
    if (!legacyDate && !calendarSheet && activeRoute !== "tasks" && activeRoute !== "routine") return;
    params.delete("sheet");
    if (!params.has("date")) params.set("date", formatDateKey(new Date()));
    const target = locationPathname === "/date-tasks/memo" ? "/memo" : "/date-tasks";
    navigationActions.goPage(target, { query: Object.fromEntries(params), replace: true });
  }, [activeRoute, locationPathname, locationSearch, navigationActions, isLoggedIn, isAuthCallbackRoute, hasAuthSessionScopeMismatch]);

  useEffect(() => {
    if (isLoggedIn) void prepareDayloHaptics();
  }, [isLoggedIn]);

  const nativeSessionSynced = useRef(false);
  useEffect(() => {
    // 콜드 시작에서는 검증을 기다리고, 계정 교체 중이면 이전 Native 자격부터 해제한다.
    if (isLoggedIn && !isSessionVerified && !nativeSessionSynced.current) return;
    nativeSessionSynced.current = isSessionVerified;
    function syncActivityAuth() {
      syncNativeAuthState({
        loggedIn: isSessionVerified,
        ownerId: isSessionVerified ? useAuthStore.getState().user?.id : undefined,
        token: isSessionVerified ? authToken : null,
        apiOrigin: getApiOrigin(),
      });
    }
    syncActivityAuth();
    // 기기를 잠근 사이 Keychain 구성이 실패한 경우 활성화 후 검증된 세션만 재전송한다.
    const retry = (event: Event) => {
      if ((event as CustomEvent).detail?.type === "RN_LIVE_ACTIVITY_AUTH_REQUEST" &&
          isSessionVerified && useAuthStore.getState().token === authToken) syncActivityAuth();
    };
    window.addEventListener("focus-hybrid-native-bridge", retry);
    return () => window.removeEventListener("focus-hybrid-native-bridge", retry);
  }, [authToken, isLoggedIn, isSessionVerified]);

  useEffect(() => {
    const context = resolveTodayTodoViewContext({
      pathname: locationPathname,
      search: locationSearch,
      activeRoute,
      selectedDateKey,
    });

    syncNativeTodoView({
      isViewingTodayTodoSurface: context.isViewingTodayTodoSurface,
      source: context.source,
      dateKey: context.dateKey,
      routePath: context.routePath,
    });
  }, [activeRoute, locationPathname, locationSearch, selectedDateKey]);

  useEffect(() => {
    const handleNativeAppStateChanged = (event: Event) => {
      const customEvent = event as CustomEvent<{
        type?: string;
        payload?: unknown;
      }>;
      const detail = customEvent.detail;
      if (detail?.type !== "RN_APP_STATE_CHANGED") {
        return;
      }

      const payload = readUnknownRecord(detail.payload);
      if (payload?.isActive !== true) {
        return;
      }

      void refreshExecutionOnReturn();
      const context = resolveTodayTodoViewContext({
        pathname: locationPathname,
        search: locationSearch,
        activeRoute,
        selectedDateKey,
      });
      // 다른 날짜나 설정에서 돌아와도 홈 위젯은 오늘 일지로 갱신한다.
      if (supportsHomeWidget()) {
        refreshWidget();
        const today = formatDateKey(new Date());
        if (context.dateKey !== today) {
          void queryClient.invalidateQueries({ queryKey: dailyLogByDateQueryKey(today), exact: true });
        }
      }
      if (!context.dateKey) {
        return;
      }

      void queryClient.invalidateQueries({
        queryKey: dailyLogByDateQueryKey(context.dateKey),
        exact: true,
        refetchType: "active",
      });
      void queryClient.invalidateQueries({
        queryKey: statsDailyDetailQueryKey(context.dateKey),
        exact: true,
        refetchType: "active",
      });
      void queryClient.invalidateQueries({
        queryKey: dailyLogsByMonthQueryKey(context.dateKey.slice(0, 7)),
        exact: false,
        refetchType: "active",
      });
    };

    window.addEventListener("focus-hybrid-native-bridge", handleNativeAppStateChanged as EventListener);

    return () => {
      window.removeEventListener("focus-hybrid-native-bridge", handleNativeAppStateChanged as EventListener);
    };
  }, [activeRoute, locationPathname, locationSearch, selectedDateKey, refreshWidget]);

  useEffect(() => {
    syncNativeWeatherSettings({
      enabled: false,
      mood: weatherMood,
      particleClarity: weatherParticleClarity,
    });
  }, [weatherMood, weatherParticleClarity]);

  useEffect(() => {
    const handleNativeFocusLiveActivityEvent = (event: Event) => {
      const customEvent = event as CustomEvent<{
        type?: string;
        payload?: unknown;
      }>;
      const detail = customEvent.detail;
      if (detail?.type === "RN_FLOW_LIVE_ACTIVITY_READY") {
        const owner = readUnknownString(readUnknownRecord(detail.payload)?.ownerId);
        if (owner && owner === useAuthStore.getState().user?.id && nativeSessionSynced.current) {
          markFlowLiveActivityReady(owner, readUnknownRecord(detail.payload)?.homeWidget === true);
          void refreshExecutionOnReturn();
        }
        return;
      }
      if (
        detail?.type !== "RN_FOCUS_LIVE_ACTIVITY_CONTROL_EVENT" &&
        detail?.type !== "RN_FOCUS_LIVE_ACTIVITY_SNAPSHOT"
      ) {
        return;
      }

      const payload = readUnknownRecord(detail.payload);
      if (!payload) {
        return;
      }

      const dateKey = readUnknownString(payload.dateKey);
      if (detail.type === "RN_FOCUS_LIVE_ACTIVITY_SNAPSHOT") {
        const todoId = readUnknownString(payload.todoId);
        if (!dateKey || !todoId || typeof payload.isPaused !== "boolean") {
          return;
        }

        if (nativeSessionSynced.current && shouldReconcileFocusSnapshot(payload, operationId => {
          void recoverFocusOperation(dateKey, todoId, operationId);
        })) {
          void reconcileFocusSnapshot(dateKey, todoId, payload.isPaused, payload.revision, payload.timerStartedAtMs);
        }
        return;
      }

      // 구 슬롯에 포함된 날짜 외에는 이벤트 본문을 서버 데이터로 사용하지 않는다.
      const dailyLog = payload.dailyLog;
      const target = dateKey || (isNativeDailyLogPayload(dailyLog) ? dailyLog.dateKey : "");
      if (nativeSessionSynced.current) void reconcileLiveActivity(target, payload);

    };

    window.addEventListener("online", retryFocusRecovery);
    window.addEventListener(
      "focus-hybrid-native-bridge",
      handleNativeFocusLiveActivityEvent as EventListener
    );

    return () => {
      window.removeEventListener("online", retryFocusRecovery);
      window.removeEventListener(
        "focus-hybrid-native-bridge",
        handleNativeFocusLiveActivityEvent as EventListener
      );
    };
  }, []);

  useEffect(() => {
    if (!isSessionVerified || !authToken || isAuthCallbackRoute) {
      syncedNotificationAuthTokenRef.current = null;
      return;
    }
    if (syncedNotificationAuthTokenRef.current === authToken) {
      return;
    }

    let cancelled = false;

    const syncNotificationPermissionAndToken = async () => {
      try {
        const permission = await getNotificationPermissionStatus();
        if (cancelled) {
          return;
        }

        try {
          const currentSettings = await fetchNotificationSettings();
          if (cancelled) {
            return;
          }

          const shouldPromptSettingsGuide =
            isNativeWebViewRuntime() && !hasSeenSettingsGuidePrompt(currentSettings.userId);
          if (shouldPromptSettingsGuide) {
            const result = await confirm({
              title: "알림 설정을 확인해볼까요?",
              message:
                "리마인드 알림은 설정에서 조정할 수 있어요. 지금 바로 이동할까요?",
              closeOnBackdrop: false,
              buttons: [
                { label: "다음에", value: "later" },
                { label: "설정으로 이동", value: "open", tone: "primary" },
              ],
            });
            if (cancelled) {
              return;
            }
            markSettingsGuidePromptSeen(currentSettings.userId);
            if (result === "open") {
              goSettings();
            }
          }
        } catch (error) {
          console.warn("Failed to fetch notification settings before settings guide prompt", error);
        }

        try {
          await updateNotificationSettings({
            systemPermission: permission.status,
          });
        } catch (error) {
          console.warn("Failed to update notification settings during permission sync", error);
        }

        if (!permission.granted) {
          syncedNotificationAuthTokenRef.current = authToken;
          return;
        }

        const snapshot = await getNativeExpoPushToken();
        if (cancelled) {
          return;
        }
        if (!snapshot.pushToken) {
          syncedNotificationAuthTokenRef.current = authToken;
          return;
        }

        await registerPushDeviceToken({
          pushToken: snapshot.pushToken,
          platform: snapshot.platform,
        });
        syncedNotificationAuthTokenRef.current = authToken;
      } catch (error) {
        console.warn("Failed to sync notification permission/token after login", error);
      }
    };

    void syncNotificationPermissionAndToken();

    return () => {
      cancelled = true;
    };
  }, [authToken, goSettings, isSessionVerified, isAuthCallbackRoute]);

  const renderOverlayBody = (
    route: RouteKey,
    options?: {
      forcedPathname?: string;
      forcedSearch?: string;
    }
  ) => {
    switch (route) {
      case "settings":
        return <LazySettingsPage forcedPathname={options?.forcedPathname} />;
      case "routine":
      case "dateTasks":
      case "tasks":
        return null;
      case "stats":
        return <DayloActivityPage forcedSearch={options?.forcedSearch} />;
      case "later":
        return <LazyLaterPage />;
      case "memo":
        return <LazyMemoArchiveRoutePage forcedSearch={options?.forcedSearch} />;
      case "thinking": {
        const params = new URLSearchParams(options?.forcedSearch);
        return <ThinkingSpaceRoutePage key={params.toString()} dateKey={params.get("date") ?? formatDateKey(new Date())}
          pageId={params.get("page")} recordId={params.get("recordId")} />;
      }
      case "calendar": {
        const params = new URLSearchParams(options?.forcedSearch);
        if (params.get("sheet") === "1") return null;
        return <DayloCalendarPage selectedDate={params.get("date") ?? formatDateKey(new Date())} />;
      }
      default: {
        const _exhaustive: never = route;
        return _exhaustive;
      }
    }
  };

  if ((!isLoggedIn || hasAuthSessionScopeMismatch) && !isAuthCallbackRoute) {
    return (
      <>
        <LoginPage />
        <Toast />
      </>
    );
  }

  if (isAuthCallbackRoute) {
    return (
      <>
        <main className="app-root daylo-root" {...focusHandlers}>
          <section className="app-shell daylo-shell">
            <p className="daylo-state" role="status">로그인 처리 중...</p>
          </section>
        </main>
        <Toast />
      </>
    );
  }

  if (!isSessionVerified) {
    return (
      <main className="app-root daylo-root" {...focusHandlers}>
        <section className="app-shell daylo-shell">
          {backendBootState === "error" ? (
            <div className="daylo-state">
              <p role="alert">{backendBootError ?? "로그인 정보를 확인할 수 없어요."}</p>
              <button className="ui-button ui-button-primary" onClick={retryBackendBoot}>다시 시도</button>
              <button className="ui-button ui-button-ghost" onClick={() => useAuthStore.getState().clearAuth()}>다시 로그인</button>
            </div>
          ) : (
            <p className="daylo-state" role="status">로그인 확인 중...</p>
          )}
        </section>
      </main>
    );
  }

  return (
    <AppNavigationProvider value={navigationActions}>
      <main className="app-root daylo-root" {...focusHandlers}>
        <BackendConnectionBanner
          state={backendBootState}
          errorMessage={backendBootError}
          onRetry={retryBackendBoot}
        />

        <CaptureProvider key={getAuthSessionGeneration()} thinking={activeRoute === "thinking"}>
        <OfflineThoughtSync />
        <section className="app-shell daylo-shell">
          <div className="daylo-home-wrap" inert={Boolean(overlayRoute) || isDrawerOpen}>
            <DayloHomeRootPage isActive={!overlayRoute && !isDrawerOpen} search={locationSearch} />
          </div>

          {overlayCurrentEntry ? (
            <>
              {overlayRenderEntries.map((entry) => {
                const isActiveEntry = entry.stackIndex === overlayCurrentEntry.stackIndex;
                if (overlayCurrentEntry.route === "thinking" && !isActiveEntry) return null;
                if (entry.route === "thinking") {
                  return isActiveEntry ? renderOverlayBody(entry.route, { forcedSearch: entry.search }) : null;
                }
                const calendarSheet = entry.route === "calendar";
                if (entry.route === "dateTasks" || entry.route === "routine" || entry.route === "tasks") return null;
                return (
                  <div
                    key={entry.stackIndex}
                    aria-hidden={!isActiveEntry}
                    inert={!isActiveEntry}
                    className={[
                      "daylo-overlay",
                      calendarSheet ? "daylo-calendar-overlay" : "",
                      isActiveEntry ? "daylo-overlay-active" : "daylo-overlay-inactive",
                      isActiveEntry && !calendarSheet && isOverlayEntering && overlaySwipeState === "idle" ? "overlay-enter" : "",
                    ].join(" ")}
                    style={getOverlayEntryStyle(isActiveEntry)}
                    {...getOverlayTouchHandlers(entry, isActiveEntry)}
                  >
                    {!calendarSheet && (
                      <header className="daylo-overlay-header">
                        <button type="button" className="daylo-icon-button" aria-label="뒤로 가기" onClick={() => navigationActions.goBack()}>
                          <FiChevronLeft />
                        </button>
                        <h1>{entry.route === "memo" ? "생각 보관함" : entry.route === "stats" ? "활동 기록" : entry.route === "settings" ? settingsTitle(entry.pathname) : ROUTE_LABEL[entry.route]}</h1>
                        {entry.route === "stats" ? <button type="button" className="daylo-icon-button" aria-label="통합 검색"
                          onClick={() => navigationActions.goPage("/memo", { query: { mode: "search" } })}>
                          <FiSearch aria-hidden="true" />
                        </button> : <span />}
                      </header>
                    )}
                    <div className="daylo-overlay-body">
                      <Suspense
                        fallback={
                          <RoutePageFallback
                            route={entry.route}
                            forcedPathname={entry.pathname}
                          />
                        }
                      >
                        {renderOverlayBody(entry.route, {
                          forcedPathname: entry.pathname,
                          forcedSearch: entry.search,
                        })}
                      </Suspense>
                    </div>
                  </div>
                );
              })}
            </>
          ) : null}
          {!overlayRoute && <DayloPopMenu open={isDrawerOpen} dateSearch={locationSearch}/> }
        </section>
        </CaptureProvider>

        <Toast />
        <ConfirmModal />
        <ActionSheet />
      </main>
    </AppNavigationProvider>
  );
}

export default App;
