import * as Sentry from "@sentry/react";

const sentryDsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;
let sentryEnabled = false;

export function initWebSentry() {
  if (!sentryDsn) {
    return false;
  }

  Sentry.init({
    dsn: sentryDsn,
    environment: import.meta.env.MODE,
    sendDefaultPii: false,
    beforeBreadcrumb: () => null,
    beforeSend: sanitizeEvent,
  });

  sentryEnabled = true;
  return true;
}

export function getSentryEnabled() {
  return sentryEnabled;
}

/** 오류 위치와 분류만 전송한다. URL·쿼리 키·서버 문구·브리지 데이터는 식별자나 원문을 담을 수 있다. */
export function sanitizeEvent(event: Sentry.ErrorEvent): Sentry.ErrorEvent {
  const source = event.tags?.error_source;
  return {
    type: undefined,
    event_id: event.event_id,
    timestamp: event.timestamp,
    level: event.level,
    platform: event.platform,
    environment: event.environment,
    release: event.release,
    tags: source === "query" || source === "mutation" ? { error_source: source } : undefined,
    exception: {
      values: event.exception?.values?.map(error => ({
        type: /^(?:Type|Range|Reference|Syntax|URI|Eval)?Error$/.test(error.type ?? "") ? error.type : "Error",
        value: "[Filtered]",
        stacktrace: {
          frames: error.stacktrace?.frames?.map(frame => ({
            filename: frame.filename?.split(/[?#]/)[0].split("/").pop(),
            lineno: frame.lineno,
            colno: frame.colno,
            in_app: frame.in_app,
          })),
        },
      })),
    },
  };
}

export { Sentry };
