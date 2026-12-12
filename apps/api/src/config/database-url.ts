import { join } from "node:path";
import dotenv from "dotenv";

// API와 Prisma가 같은 DB를 선택하도록 공통 설정과 분리해 주소만 읽는다.
export function readDatabaseUrl(root: string, mode: string | undefined): string {
  if (mode !== "local" && mode !== "development") {
    throw new Error("DB 환경을 local 또는 development로 지정하세요.");
  }
  const file = ".env." + mode;
  const url = dotenv.config({ path: join(root, file), processEnv: {} }).parsed?.DATABASE_URL?.trim();
  if (!url) throw new Error(`${file}에 DATABASE_URL을 설정하세요.`);
  return url;
}
