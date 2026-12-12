import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { toast, useAuthStore, useToastStore, useConfirmStore, useActionSheetStore } from "./stores";
import { getUserFacingErrorMessage } from "./utils/errorMessage";
import { getSentryEnabled, Sentry } from "./sentry";
import { retainLatestDailyLog, retainLatestMonthlyLogs } from "./queries/daily-log/revision";
import { isBackendAvailabilityError } from "./api/backendConnectivity";

type GlobalErrorMeta = {
  skipGlobalErrorToast?: boolean;
  globalErrorTitle?: string;
};

function isAuthExpiredLikeError(error: unknown) {
  if (!(error instanceof Error)) {
    return false;
  }

  const message = error.message.toLowerCase();
  return message.includes("401") || message.includes("로그인") || message.includes("세션");
}

function isExpectedClientInputError(error: unknown) {
  if (!(error instanceof Error)) {
    return false;
  }
  const message = error.message.toLowerCase();
  return message.includes("400") || message.includes("bad_user_input");
}

function captureFrontendError(error: unknown, context: { source: "query" | "mutation"; key: unknown }) {
  if (!getSentryEnabled()) {
    return;
  }
  if (isAuthExpiredLikeError(error) || isExpectedClientInputError(error)) {
    return;
  }
  if (isBackendAvailabilityError(error)) {
    return;
  }

  Sentry.withScope((scope) => {
    scope.setTag("error_source", context.source);
    scope.setContext("react_query", {
      source: context.source,
      key: context.key,
    });
    Sentry.captureException(error);
  });
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      const meta = (query.meta ?? {}) as GlobalErrorMeta;
      captureFrontendError(error, { source: "query", key: query.queryKey });
      if (meta.skipGlobalErrorToast) {
        return;
      }
      if (isAuthExpiredLikeError(error)) {
        return;
      }
      if (isBackendAvailabilityError(error)) {
        return;
      }
      if (!useAuthStore.getState().token) {
        return;
      }

      toast.error(getUserFacingErrorMessage(error), meta.globalErrorTitle ?? "요청 실패");
    },
  }),
  mutationCache: new MutationCache({
    onError: (error, _variables, _context, mutation) => {
      const meta = (mutation.meta ?? {}) as GlobalErrorMeta & { useGlobalErrorToast?: boolean };
      captureFrontendError(error, { source: "mutation", key: mutation.options.mutationKey ?? "unknown" });
      if (!meta.useGlobalErrorToast || meta.skipGlobalErrorToast) {
        return;
      }
      if (isAuthExpiredLikeError(error)) {
        return;
      }
      if (isBackendAvailabilityError(error)) {
        return;
      }
      if (!useAuthStore.getState().token) {
        return;
      }

      toast.error(getUserFacingErrorMessage(error), meta.globalErrorTitle ?? "요청 실패");
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 10 * 60 * 1000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

// 페이지/AI mutation 직후 오래된 조회가 도착해도 날짜와 월 요약의 revision이 감소하지 않는다.
queryClient.setQueryDefaults(["daily-log-by-date"],{structuralSharing:retainLatestDailyLog});
queryClient.setQueryDefaults(["stats-daily-detail"],{structuralSharing:retainLatestDailyLog});
queryClient.setQueryDefaults(["daily-logs"],{structuralSharing:retainLatestMonthlyLogs});

// 로그인 세대가 바뀌는 즉시 이전 계정의 조회·mutation 캐시를 폐기한다.
// 화면 effect보다 먼저 실행되어 새 화면이 과거 계정 데이터를 읽지 못한다.
useAuthStore.subscribe((next, previous) => {
  if (next.token === previous.token && next.apiOrigin === previous.apiOrigin) return;
  void queryClient.cancelQueries();
  queryClient.clear();
  useToastStore.getState().clearToasts();
  useConfirmStore.getState().clearRequests();
  useActionSheetStore.getState().clearRequests();
});
