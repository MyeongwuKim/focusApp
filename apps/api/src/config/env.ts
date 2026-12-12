import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { readDatabaseUrl } from "./database-url.js";

const envFileDir = path.dirname(fileURLToPath(import.meta.url));
const apiRootDir = path.resolve(envFileDir, "../../");
const databaseMode = process.env.DAYLO_DB_ENV;
const injectedGoogleClientId = process.env.GOOGLE_CLIENT_ID;

dotenv.config({ path: path.join(apiRootDir, ".env") });
// 실행 명령에서 선택한 주소를 Prisma와 API 환경 검증에 함께 적용한다.
if (databaseMode !== undefined) {
  process.env.DATABASE_URL = readDatabaseUrl(apiRootDir, databaseMode);
}

// 로컬과 개발은 같은 Google 앱을 사용하고 운영은 배포 환경에서 주입한 ID를 우선한다.
const googleMode = process.env.NODE_ENV;
const googleIosDefaults = {
  development: "113352245460-fo2mjbu37d6jn6sp7m2qpqosgda68b2g.apps.googleusercontent.com",
  production: "113352245460-i9tg9rt4luv49ebh0p69oh75c12qgpcc.apps.googleusercontent.com",
};
const googleClientId = googleMode === "development" || googleMode === "production"
  ? (googleMode === "production" && injectedGoogleClientId?.trim()) ||
    dotenv.config({ path: path.join(apiRootDir, ".env." + googleMode), processEnv: {} }).parsed?.GOOGLE_CLIENT_ID?.trim() ||
    googleIosDefaults[googleMode]
  : undefined;

const envSchema = z.object({
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().min(1),
  WEB_UI_ORIGIN: z.url().default("http://localhost:5173"),
  CORS_ALLOWED_ORIGINS: z
    .string()
    .optional()
    .transform((value) =>
      value
        ? value
            .split(",")
            .map((origin) => origin.trim())
            .filter((origin) => origin.length > 0)
        : []
    ),
  CORS_ALLOW_NULL_ORIGIN: z
    .enum(["true", "false"])
    .default("true")
    .transform((value) => value === "true"),
  AUTH_SESSION_TTL_DAYS: z.coerce.number().int().positive().default(30),
  AUTH_SESSION_REFRESH_WINDOW_DAYS: z.coerce.number().int().positive().default(7),
  GOOGLE_CLIENT_ID: z.string().trim().optional().transform(value => value || undefined),
  APPLE_CLIENT_IDS: z
    .string()
    .default("com.myeongwu.focushybrid,com.myeongwu.focushybrid.t")
    .transform((value) =>
      value
        .split(",")
        .map((clientId) => clientId.trim())
        .filter((clientId) => clientId.length > 0)
    ),
  OPENAI_API_KEY: z.string().min(1).optional(),
  OPENAI_MODEL: z.string().min(1).default("gpt-4.1-mini"),
  OPENAI_HANDWRITING_MODEL: z.string().min(1).default("gpt-4.1"),
  // 로컬·개발 서버에서만 Luna를 먼저 사용하고 운영은 기존 모델 선택을 유지한다.
  OPENAI_THOUGHT_MODEL: z.string().trim().min(1).optional()
    .transform(model => model ?? (process.env.NODE_ENV === "development" ? "gpt-6-luna" : undefined)),
  DAYLO_RENEWAL_ENABLED: z.enum(["true", "false"])
    .default(process.env.NODE_ENV === "production" ? "false" : "true")
    .transform((value) => value === "true"),
  THOUGHT_DAILY_LIMIT: z.coerce.number().int().min(1).max(500).default(30),
  THOUGHT_RECORD_DAILY_LIMIT: z.coerce.number().int().min(1).max(1000).default(120),
  BATCH_API_SECRET: z.string().min(1).optional(),
  NOTIFICATION_BATCH_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  NOTIFICATION_BATCH_INTERVAL_SECONDS: z.coerce.number().int().positive().default(60),
  NOTIFICATION_BATCH_TIMEZONE: z.string().min(1).default("Asia/Seoul"),
  EXPO_ACCESS_TOKEN: z.string().min(1).optional(),
  SENTRY_DSN: z.url().optional(),
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0),
});

const parsed = envSchema.safeParse({ ...process.env, GOOGLE_CLIENT_ID: googleClientId });

if (!parsed.success) {
  console.error("Invalid environment variables", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
