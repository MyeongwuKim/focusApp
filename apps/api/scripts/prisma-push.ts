import { spawnSync } from "node:child_process";
import { readDatabaseUrl } from "../src/config/database-url.js";

// 스키마 변경은 대상 환경을 명시한 경우에만 실행한다.
const [mode, ...args] = process.argv.slice(2);
const databaseUrl = readDatabaseUrl(process.cwd(), mode);
const result = spawnSync("prisma", ["db", "push", ...args], {
  stdio: "inherit",
  env: { ...process.env, DATABASE_URL: databaseUrl },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
