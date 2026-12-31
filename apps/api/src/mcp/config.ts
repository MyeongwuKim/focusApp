import { zone } from "./core/contracts.js";
import { z } from "zod";

// 기존 API의 dotenv 로딩이나 운영 DB 기본값을 상속하지 않는 P1 전용 설정이다.
const https = z.url({ protocol: /^https$/ }).refine(value => {
  const url = new URL(value);
  return !url.username && !url.password && !url.hash;
});
const schema = z.object({
  MCP_ENV: z.enum(["local", "development"]),
  MCP_ORIGIN: https.refine(value => new URL(value).origin === value),
  MCP_DATABASE_URL: z.string(),
  MCP_DEV_DB_HOST: z.string().optional(),
  MCP_DEV_DB_NAME: z.string().optional(),
  MCP_TEST_SUBJECTS: z.string().optional(),
  MCP_CLIENT_ID: z.string().min(1),
  MCP_CLIENT_SECRET: z.string().min(32),
  MCP_REDIRECT_URI: https,
  MCP_SECRET: z.string().regex(/^[a-f0-9]{64}$/i),
  MCP_JWKS: z.string(),
  MCP_REVIEWER_ENABLED: z.enum(["0", "1"]).default("0"),
  MCP_WEB_DELETE_ENABLED: z.enum(["0", "1"]).default("0"),
  MCP_CARD_MODE: z.enum(["off", "dry-run", "local"]).default("off"),
  MCP_CORE_ENABLED: z.enum(["0", "1"]).default("0"),
  MCP_TIME_ZONE: zone.default("Asia/Seoul"),
  MCP_PROBE: z.enum(["0", "1"]).default("0"),
  MCP_TERMS_URL: https.optional(),
  MCP_PRIVACY_URL: https.optional(),
  PORT: z.coerce.number().int().positive().max(65535).default(8080),
});
const keySet = z.object({
  keys: z.array(z.looseObject({
    kty: z.literal("RSA"), d: z.string().min(1), kid: z.string().min(1),
    n: z.string().min(342), e: z.string().min(1),
  })).min(1),
});
const google = z.object({ clientId: z.string().min(1), clientSecret: z.string().min(1) });
const apple = z.object({
  clientId: z.string().min(1), teamId: z.string().min(1),
  keyId: z.string().min(1), privateKey: z.string().min(1),
});

/** 로컬·개발 전용 DB 이름과 키 주입 여부를 연결 전에 확인한다. */
export function readMcpConfig(env: NodeJS.ProcessEnv) {
  if (env.OPENAI_API_KEY || env.DATABASE_URL || env.DAYLO_DB_ENV) {
    throw new Error("MCP cannot inherit application credentials");
  }
  const data = schema.parse(env);
  const local = data.MCP_ENV === "local";
  if (!local && data.MCP_CARD_MODE === "local") throw new Error("Card writes require isolated local Mongo");
  const uri = data.MCP_DATABASE_URL;
  if (local) {
    if (!/^mongodb:\/\/127\.0\.0\.1:\d+\/daylo_test_[a-zA-Z0-9_-]+\?replicaSet=daylo-test-rs$/.test(uri)) {
      throw new Error("Expected isolated local replica set");
    }
  } else {
    // 별도 개발 DB의 호스트와 이름을 배포 설정에 고정하고 URI가 일치할 때만 연결한다.
    const url = new URL(uri);
    const name = data.MCP_DEV_DB_NAME;
    if (url.protocol !== "mongodb+srv:" || url.hostname !== data.MCP_DEV_DB_HOST ||
        !name || !/^[a-zA-Z0-9_-]+$/.test(name) || !/dev|test/i.test(name) ||
        /prod/i.test(name) || url.pathname !== "/" + name || url.hash ||
        [...url.searchParams.keys()].some(k => !["appName", "retryWrites", "authSource"].includes(k))) {
      throw new Error("Expected configured development database");
    }
  }
  const testSubjects = new Set(z.array(z.string().regex(/^(apple|google):[a-f0-9]{64}$/))
    .parse(data.MCP_TEST_SUBJECTS?.split(",") ?? []));
  const uses = (prefix: string) => Object.keys(env).some(key => key.startsWith(prefix));
  return {
    deleteEnabled: data.MCP_WEB_DELETE_ENABLED === "1",
    cardMode: data.MCP_CARD_MODE,
    coreEnabled: data.MCP_CORE_ENABLED === "1", timeZone: data.MCP_TIME_ZONE,
    local, uri, testSubjects, origin: data.MCP_ORIGIN, port: data.PORT,
    clientId: data.MCP_CLIENT_ID, clientSecret: data.MCP_CLIENT_SECRET,
    reviewerEnabled: data.MCP_REVIEWER_ENABLED === "1",
    redirectUri: data.MCP_REDIRECT_URI, probe: data.MCP_PROBE === "1",
    secret: Buffer.from(data.MCP_SECRET, "hex"),
    jwks: keySet.parse(JSON.parse(data.MCP_JWKS)),
    termsUrl: data.MCP_TERMS_URL, privacyUrl: data.MCP_PRIVACY_URL,
    google: uses("MCP_GOOGLE_") ? google.parse({
      clientId: env.MCP_GOOGLE_CLIENT_ID, clientSecret: env.MCP_GOOGLE_CLIENT_SECRET,
    }) : undefined,
    apple: uses("MCP_APPLE_") ? apple.parse({
      clientId: env.MCP_APPLE_CLIENT_ID, teamId: env.MCP_APPLE_TEAM_ID,
      keyId: env.MCP_APPLE_KEY_ID, privateKey: env.MCP_APPLE_PRIVATE_KEY,
    }) : undefined,
  };
}

export type McpConfig = ReturnType<typeof readMcpConfig>;
