import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // 실제 Mongo 통합 테스트는 별도 DAYLO_TEST_MONGO_URL을 사용한다.
    env: { DATABASE_URL: "mongodb://127.0.0.1:1/daylo_unit_test" },
    include: ["src/**/*.test.ts"],
    clearMocks: true,
    mockReset: true,
    restoreMocks: true,
  },
});
