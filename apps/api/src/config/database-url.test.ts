import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { readDatabaseUrl } from "./database-url.js";

const root = mkdtempSync(join(tmpdir(), "daylo-env-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

it("선택한 파일의 DB 주소만 읽고 다른 설정과 기본 DB를 건드리지 않는다", () => {
  const port = process.env.PORT;
  for (const mode of ["local", "development"]) {
    writeFileSync(join(root, ".env." + mode), `DATABASE_URL=mongodb://localhost/${mode}\nPORT=1111`);
    expect(readDatabaseUrl(root, mode)).toBe(`mongodb://localhost/${mode}`);
    expect(process.env.PORT).toBe(port);
  }
});

it("선택한 환경이나 주소가 없으면 다른 DB로 연결하지 않는다", () => {
  expect(() => readDatabaseUrl(root, undefined)).toThrow("local");
  expect(() => readDatabaseUrl(join(root, "missing"), "local")).toThrow(".env.local");
  writeFileSync(join(root, ".env.development"), "DATABASE_URL=  ");
  expect(() => readDatabaseUrl(root, "development")).toThrow(".env.development");
});
