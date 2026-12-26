import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import "./index.css";
import App from "./App.tsx";
import { AppErrorFallback } from "./components/AppErrorFallback";
import { queryClient } from "./queryClient";
import { useAuthStore } from "./stores/useAuthStore";
import { initWebSentry, Sentry } from "./sentry";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";

import { startDayloStyle } from "./features/daylo/styleStore";

const stopStyle = startDayloStyle();
if (import.meta.hot) import.meta.hot.dispose(stopStyle);
const sentryEnabled = initWebSentry();
const rootElement = document.getElementById("root")!;
const root = createRoot(
  rootElement,
  sentryEnabled
    ? {
        onUncaughtError: Sentry.reactErrorHandler(),
        onCaughtError: Sentry.reactErrorHandler(),
        onRecoverableError: Sentry.reactErrorHandler(),
      }
    : undefined
);

const app = (
  <QueryClientProvider client={queryClient}>
    <Sentry.ErrorBoundary fallback={<AppErrorFallback />}>
      <HashRouter>
        <App />
      </HashRouter>
    </Sentry.ErrorBoundary>
    {/* 개발 도구는 명시적으로 켠 경우만 표시하여 홈의 Pop 버튼과 겹치지 않게 한다. */}
    {import.meta.env.DEV && import.meta.env.VITE_QUERY_DEVTOOLS === "true" && <ReactQueryDevtools initialIsOpen={false} />}
  </QueryClientProvider>
);

// 네이티브 저장소 복원 중 로그인 화면을 열거나 기존 Live Activity의 자격을 해제하지 않는다.
if (useAuthStore.persist.hasHydrated()) {
  root.render(app);
} else {
  const unsubscribe = useAuthStore.persist.onFinishHydration(() => {
    unsubscribe();
    root.render(app);
  });
}
