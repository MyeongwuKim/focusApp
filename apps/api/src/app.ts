import { ApolloServer } from "@apollo/server";
import type { ApolloServerPlugin, GraphQLRequestContextDidEncounterErrors } from "@apollo/server";
import fastifyApollo, { fastifyApolloDrainPlugin } from "@as-integrations/fastify";
import cors from "@fastify/cors";
import Fastify, { LogController } from "fastify";
import { env } from "./config/env.js";
import { buildContext, type GraphQLContext } from "./graphql/context.js";
import { resolvers, typeDefs } from "./graphql/schema.js";
import { registerAuthRoute } from "./modules/auth/auth.route.js";
import { registerHandwritingRecognitionRoute } from "./modules/handwriting/handwriting-recognition.route.js";
import { registerMotivationMessageRoute } from "./modules/motivation/motivation-message.route.js";
import { registerNotificationBatchRoute } from "./modules/notification-batch/notification-batch.route.js";
import { registerReplayRoute } from "./modules/replay/replay.route.js";
import { registerStatsCommentaryRoute } from "./modules/stats/stats-commentary.route.js";
import { getBearerToken, resolveUserIdFromSessionToken } from "./common/auth/session.js";
import { captureGraphQLError, captureServerError, resolveErrorCode } from "./common/observability/sentry.js";

const PROTECTED_ROUTE_PREFIXES = ["/graphql", "/api/"] as const;
const AUTH_EXEMPT_ROUTES = ["/api/notifications/batch/run"] as const;
const DEV_ALLOWED_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"] as const;
const requestStartedAtMap = new WeakMap<object, number>();
const authenticatedUserIdMap = new WeakMap<object, string>();

function normalizeOrigin(origin: string) {
  return origin.replace(/\/+$/, "");
}

function resolveCorsAllowlist() {
  const rawOrigins = [
    env.WEB_UI_ORIGIN,
    ...env.CORS_ALLOWED_ORIGINS,
    ...(process.env.NODE_ENV === "production" ? [] : DEV_ALLOWED_ORIGINS),
  ];

  return new Set(rawOrigins.map((origin) => normalizeOrigin(origin)));
}

function shouldProtectRequest(url: string, method: string) {
  if (method === "OPTIONS") {
    return false;
  }

  if (!PROTECTED_ROUTE_PREFIXES.some((prefix) => url.startsWith(prefix))) {
    return false;
  }

  if (AUTH_EXEMPT_ROUTES.some((route) => url === route)) {
    return false;
  }

  return true;
}

function createGraphqlSentryPlugin(): ApolloServerPlugin<GraphQLContext> {
  return {
    async requestDidStart() {
      return {
        async didEncounterErrors(context: GraphQLRequestContextDidEncounterErrors<GraphQLContext>) {
          const requestId = context.contextValue?.request.id ?? "unknown";
          const route = context.contextValue?.request.routeOptions.url ?? "/graphql";

          for (const error of context.errors) {
            captureGraphQLError(error, {
              requestId,
              route,
            });
          }
        },
      };
    },
  };
}

export async function createApp() {
  const app = Fastify({
    // 쿼리 문자열과 경로에 포함된 개인 정보가 남지 않도록 등록된 경로만 훅에서 기록한다.
    logController: new LogController({ disableRequestLogging: true }),
    logger: {
      transport:
        process.env.NODE_ENV === "production"
          ? undefined
          : {
              target: "pino-pretty",
              options: { translateTime: "SYS:standard", ignore: "pid,hostname" },
            },
    },
  });

  const apollo = new ApolloServer<GraphQLContext>({
    typeDefs,
    resolvers,
    plugins: [fastifyApolloDrainPlugin(app), createGraphqlSentryPlugin()],
  });
  const corsAllowlist = resolveCorsAllowlist();

  await apollo.start();

  await app.register(cors, {
    origin(origin, callback) {
      if (!origin) {
        callback(null, true);
        return;
      }

      const normalizedOrigin = normalizeOrigin(origin);
      if (normalizedOrigin === "null") {
        callback(null, env.CORS_ALLOW_NULL_ORIGIN);
        return;
      }

      callback(null, corsAllowlist.has(normalizedOrigin));
    },
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "x-batch-secret"],
    maxAge: 60 * 60 * 24,
  });

  app.addHook("onRequest", async (request) => {
    requestStartedAtMap.set(request, Date.now());
    request.log.info({
      requestId: request.id,
      method: request.method,
      route: request.routeOptions.url ?? "unmatched",
    }, "request_start");
  });

  app.addHook("preHandler", async (request, reply) => {
    if (!shouldProtectRequest(request.routeOptions.url ?? request.url, request.method)) {
      return;
    }

    const token = getBearerToken(request);
    if (!token) {
      request.log.warn({
        requestId: request.id,
        method: request.method,
        route: request.routeOptions.url ?? "unmatched",
        statusCode: 401,
        errorCode: "UNAUTHORIZED_MISSING_TOKEN",
      }, "request_unauthorized");
      return reply.code(401).send({
        message: "로그인이 필요해요.",
      });
    }

    const userId = await resolveUserIdFromSessionToken(token, {
      refreshExpiresAt: false,
    });

    if (!userId) {
      request.log.warn({
        requestId: request.id,
        method: request.method,
        route: request.routeOptions.url ?? "unmatched",
        statusCode: 401,
        errorCode: "UNAUTHORIZED_SESSION_EXPIRED",
      }, "request_unauthorized");
      return reply.code(401).send({
        message: "세션이 만료되었어요. 다시 로그인해 주세요.",
      });
    }

    authenticatedUserIdMap.set(request, userId);
  });

  app.setErrorHandler((error, request, reply) => {
    const statusCode = typeof (error as { statusCode?: unknown }).statusCode === "number"
      ? (error as { statusCode: number }).statusCode
      : 500;
    const route = request.routeOptions.url ?? "unmatched";
    const errorCode = resolveErrorCode(error);

    request.log.error({
      requestId: request.id,
      method: request.method,
      route,
      statusCode,
      errorCode,
    }, "request_error");

    captureServerError(error, {
      requestId: request.id,
      method: request.method,
      route,
      statusCode,
      errorCode,
    });

    if (statusCode >= 500) {
      return reply.status(statusCode).send({ message: "요청 처리 중 오류가 발생했어요." });
    }
    return reply.status(statusCode).send(error);
  });

  app.addHook("onResponse", async (request, reply) => {
    const startedAtMs = requestStartedAtMap.get(request);
    const latencyMs = startedAtMs ? Date.now() - startedAtMs : null;

    request.log.info({
      requestId: request.id,
      method: request.method,
      route: request.routeOptions.url ?? "unmatched",
      statusCode: reply.statusCode,
      latencyMs,
    }, "request_complete");
  });

  await app.register(fastifyApollo(apollo), {
    path: "/graphql",
    context: async (request, reply) => buildContext(request, reply),
  });

  await registerStatsCommentaryRoute(app, request => authenticatedUserIdMap.get(request));
  registerReplayRoute(app, request => authenticatedUserIdMap.get(request));
  await registerMotivationMessageRoute(app);
  await registerHandwritingRecognitionRoute(app);
  await registerNotificationBatchRoute(app);
  await registerAuthRoute(app);

  return app;
}
