import { socialFetch } from "./outbound.js";
import { readMcpConfig } from "./config.js";

// 기존 서버 진입점은 그대로 둔다. MCP 전용 설정 검증 후에만 DB 라이브러리를 로드한다.
async function start() {
  const config = readMcpConfig(process.env);
  globalThis.fetch = socialFetch(globalThis.fetch);
  const { createMcpApp } = await import("./app.js");
  if (process.env.OPENAI_API_KEY) throw new Error("Unexpected application credentials");
  const app = await createMcpApp(config);
  try {
    await app.listen({ host: config.local ? "127.0.0.1" : "0.0.0.0", port: config.port });
  } catch (error) {
    await app.close();
    throw error;
  }
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => void app.close());
  }
}

start().catch(() => {
  // 환경 파싱 오류와 연결 오류에는 원본 비밀값이 포함될 수 있다.
  console.error("MCP startup failed. Check isolated development settings.");
  process.exitCode = 1;
});
