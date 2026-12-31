import { generateKeyPairSync, randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { readMcpConfig } from "./config.js";
import { socialFetch } from "./outbound.js";

const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
const env = {
  MCP_ENV: "local", MCP_ORIGIN: "https://mcp.example.test",
  MCP_DATABASE_URL: "mongodb://127.0.0.1:27017/daylo_test_123?replicaSet=daylo-test-rs",
  MCP_SECRET: randomBytes(32).toString("hex"), MCP_CLIENT_ID: "client",
  MCP_REDIRECT_URI: "https://client.example.test/callback",
  MCP_CLIENT_SECRET: randomBytes(32).toString("hex"),
  MCP_JWKS: JSON.stringify({ keys: [{ ...privateKey.export({ format: "jwk" }), kid: "test" }] }),
};

describe("MCP 실행 경계", () => {
  it("공유 앱 자격이나 운영 환경이 주입되면 DB를 열기 전에 거부한다", () => {
    expect(readMcpConfig(env).coreEnabled).toBe(false);
    expect(readMcpConfig(env).cardMode).toBe("off");
    expect(readMcpConfig(env).deleteEnabled).toBe(false);
    expect(readMcpConfig(env).probe).toBe(false);
    expect(readMcpConfig(env).reviewerEnabled).toBe(false);
    for (const overrides of [
      { MCP_REVIEWER_ENABLED: "true" },
      { OPENAI_API_KEY: "dummy" }, { DAYLO_DB_ENV: "development" }, { DATABASE_URL: "other" },
      { MCP_ENV: "production" }, { MCP_ORIGIN: "http://untrusted.test" },
      { MCP_DATABASE_URL: env.MCP_DATABASE_URL.replace("daylo_test_123", "prod") },
      { MCP_APPLE_CLIENT_ID: "partial" },
    ]) expect(() => readMcpConfig({ ...env, ...overrides })).toThrow();
  });

  it("개발 DB의 명시적 host와 DB 이름을 모두 검증한다", () => {
    const dev = {
      ...env, MCP_ENV: "development", MCP_DEV_DB_HOST: "mongo.example.test",
      MCP_DEV_DB_NAME: "daylo_dev", MCP_DATABASE_URL: "mongodb+srv://mongo.example.test/daylo_dev",
    };
    expect(() => readMcpConfig({ ...dev, MCP_CARD_MODE: "local" })).toThrow();
    expect(() => readMcpConfig({ ...dev, MCP_CARD_MODE: "on" })).toThrow();
    expect(readMcpConfig({ ...dev, MCP_CARD_MODE: "dry-run" }).cardMode).toBe("dry-run");
    expect(readMcpConfig(dev).local).toBe(false);
    for (const uri of ["mongodb+srv://other.example.test/daylo_dev",
      "mongodb+srv://mongo.example.test/prod", dev.MCP_DATABASE_URL + "?tls=false",
      dev.MCP_DATABASE_URL + "?readPreference=secondary", dev.MCP_DATABASE_URL + "?w=0"]) {
      expect(() => readMcpConfig({ ...dev, MCP_DATABASE_URL: uri })).toThrow();
    }
  });

  it("모델·내부 API·배치 호출은 네트워크 전에 차단하고 소셜 인증 리디렉션을 금지한다", async () => {
    const send = vi.fn(async () => new Response());
    const restricted = socialFetch(send);
    for (const url of ["https://api.openai.com/v1/responses", "https://app.test/graphql",
      "https://app.test/api/notifications/batch/run", "https://oauth2.googleapis.com/token?x=1"]) {
      await expect(restricted(url, { method: "POST" })).rejects.toThrow("denied");
    }
    await expect(restricted("https://appleid.apple.com/auth/token")).rejects.toThrow("denied");
    await expect(restricted("https://www.googleapis.com/oauth2/v3/certs", { method: "POST" })).rejects.toThrow("denied");
    await expect(restricted("https://appleid.apple.com/auth/revoke")).rejects.toThrow("denied");
    await expect(restricted("https://appleid.apple.com/auth/revoke?x=1", { method: "POST" })).rejects.toThrow("denied");
    expect(send).not.toHaveBeenCalled();
    await restricted("https://appleid.apple.com/auth/revoke", { method: "POST" });
    expect(send).toHaveBeenCalledWith(expect.any(Request), { redirect: "error" });
    await restricted("https://appleid.apple.com/auth/keys");
    expect(send).toHaveBeenCalledWith(expect.any(Request), { redirect: "error" });
  });

  it("앱 환경 로더·AI·GraphQL·작업 큐가 전이 의존성으로 들어오지 않는다", () => {
    const root = dirname(fileURLToPath(import.meta.url));
    const shared = ["common/auth/session-token", "modules/daily-log/daily-log.pages",
      "modules/notification-batch/notification-reminder-schedule"].map(name => resolve(root, "../" + name + ".ts"));
    const packages = new Set(["node:crypto", "fastify", "@fastify/formbody", "mongodb", "jose",
      "oidc-provider", "zod", "@modelcontextprotocol/sdk/server/mcp.js", "@modelcontextprotocol/sdk/types.js",
      "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"]);
    const files = readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter(f => f.endsWith(".ts") && !f.endsWith(".test.ts")).map(f => resolve(root, f));
    for (const file of [...files, ...shared]) {
      const source = readFileSync(file, "utf8");
      const types = shared.includes(file) ? ts.createSourceFile(file, source, ts.ScriptTarget.Latest)
        .statements.filter(node => ts.isImportDeclaration(node) && node.importClause?.isTypeOnly) : [];
      for (const { fileName, pos } of ts.preProcessFile(source, true, true).importedFiles) {
        // 공유 모듈의 타입 참조는 런타임 의존성이 아니다. 값 import는 기존 경계를 그대로 검사한다.
        if (types.some(node => node.pos <= pos && pos < node.end)) continue;
        if (fileName.startsWith(".")) {
          const target = resolve(dirname(file), fileName.replace(/\.js$/, ".ts"));
          expect(shared.includes(target) || target.startsWith(root + sep), fileName).toBe(true);
        } else expect(packages.has(fileName), fileName).toBe(true);
      }
    }
  });
});
