import * as Sentry from "@sentry/node";
import type { GraphQLError } from "graphql";
import { env } from "../../config/env.js";

const SAFE_GRAPHQL_ERROR_CODES = new Set([
  "BAD_USER_INPUT",
  "UNAUTHORIZED",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "GRAPHQL_PARSE_FAILED",
  "GRAPHQL_VALIDATION_FAILED",
  "PERSISTED_QUERY_NOT_FOUND",
  "PERSISTED_QUERY_NOT_SUPPORTED",
]);

export function initSentry() {
  if (!env.SENTRY_DSN) {
    return;
  }

  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: process.env.NODE_ENV ?? "development",
    tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE,
    sendDefaultPii: false,
    beforeBreadcrumb: () => null,
    beforeSend: sanitizeEvent,
    beforeSendTransaction(event) {
      // 트레이스의 요청 데이터와 하위 span에도 쿼리·인증 정보가 남지 않도록 한다.
      const trace = event.contexts?.trace;
      return {
        type: "transaction",
        event_id: event.event_id,
        start_timestamp: event.start_timestamp,
        timestamp: event.timestamp,
        transaction: "api",
        contexts: trace ? { trace: { trace_id: trace.trace_id, span_id: trace.span_id, op: trace.op } } : {},
        spans: [],
      };
    },
  });
}

type CaptureServerErrorInput = {
  requestId: string;
  method: string;
  route: string;
  statusCode: number;
  errorCode: string;
};

type CaptureGraphQLErrorInput = {
  requestId: string;
  route: string;
};

export function resolveErrorCode(error: unknown) {
  if (typeof error !== "object" || !error) {
    return "INTERNAL_ERROR";
  }

  const record = error as {
    code?: unknown;
    extensions?: {
      code?: unknown;
    };
  };

  if (typeof record.extensions?.code === "string" && record.extensions.code.length > 0) {
    return record.extensions.code;
  }
  if (typeof record.code === "string" && record.code.length > 0) {
    return record.code;
  }
  return "INTERNAL_ERROR";
}

function shouldCaptureServerError(statusCode: number) {
  return statusCode >= 500;
}

function shouldCaptureGraphQLError(errorCode: string) {
  if (SAFE_GRAPHQL_ERROR_CODES.has(errorCode)) {
    return false;
  }
  return true;
}

export function captureServerError(error: unknown, context: CaptureServerErrorInput) {
  if (!env.SENTRY_DSN) {
    return;
  }
  if (!shouldCaptureServerError(context.statusCode)) {
    return;
  }

  Sentry.withScope((scope) => {
    scope.setTag("request_id", context.requestId);
    scope.setTag("method", context.method);
    scope.setTag("route", context.route);
    scope.setTag("status_code", String(context.statusCode));
    scope.setTag("error_code", context.errorCode);
    Sentry.captureException(error);
  });
}

export function captureGraphQLError(error: GraphQLError, context: CaptureGraphQLErrorInput) {
  if (!env.SENTRY_DSN) {
    return;
  }

  const errorCode = resolveErrorCode(error);
  if (!shouldCaptureGraphQLError(errorCode)) {
    return;
  }

  Sentry.withScope((scope) => {
    scope.setTag("request_id", context.requestId);
    scope.setTag("method", "POST");
    scope.setTag("route", context.route);
    scope.setTag("error_code", errorCode);
    Sentry.captureException(error.originalError ?? error);
  });
}

export async function flushSentry(timeoutMs = 2000) {
  if (!env.SENTRY_DSN) {
    return;
  }
  await Sentry.flush(timeoutMs);
}

/** 자동 수집한 요청 본문과 예외 메시지에는 사용자 입력이 포함될 수 있어 진단 필드만 허용한다. */
export function sanitizeEvent(event: Sentry.ErrorEvent): Sentry.ErrorEvent {
  return {
    type: undefined,
    event_id: event.event_id,
    timestamp: event.timestamp,
    level: event.level,
    platform: event.platform,
    environment: event.environment,
    release: event.release,
    tags: {
      request_id: event.tags?.request_id,
      route: event.tags?.route,
      method: event.tags?.method,
      status_code: event.tags?.status_code,
      error_code: event.tags?.error_code,
    },
    exception: {
      values: event.exception?.values?.map(error => ({
        type: "Error",
        value: "[Filtered]",
        stacktrace: {
          frames: error.stacktrace?.frames?.map(frame => ({
            filename: frame.filename?.split(/[?#]/)[0].split("/").pop(),
            lineno: frame.lineno, colno: frame.colno, in_app: frame.in_app,
          })),
        },
      })),
    },
  };
}
