import { randomBytes, randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { describe, expect, it, vi } from "vitest";
import { createLimits } from "./limits.js";

const uri = process.env.DAYLO_TEST_MONGO_URL;
const local = /^mongodb:\/\/127\.0\.0\.1:\d+\/daylo_test_[a-zA-Z0-9_-]+\?replicaSet=daylo-test-rs$/.test(uri ?? "");

describe.skipIf(!local)("MCP 요청 한도", () => {
  it("인스턴스 간 동시 조회를 원자적으로 합산하고 원본 식별자를 남기지 않는다", async () => {
    const mongo = new MongoClient(uri!);
    try {
      const db = mongo.db("daylo_test_" + randomUUID());
      const secret = randomBytes(32);
      const client = randomUUID();
      const first = await createLimits(db, secret, client);
      const second = await createLimits(db, secret, client);
      const access = { accountId: randomUUID(), grantId: randomUUID(), scopes: ["tasks:read"] };
      vi.useFakeTimers({ toFake: ["Date"] });
      const results = await Promise.all(Array.from({ length: 64 }, (_, i) =>
        (i % 2 ? first : second).tool(access, "list_tasks")));
      expect(results.filter(n => n === 0)).toHaveLength(60);
      expect(results.filter(n => n > 0 && n <= 60)).toHaveLength(4);
      const ip = "192.0.2.1";
      expect(await first.ingress(ip, "challenge")).toBe(0);
      const rows = await db.collection("McpRequestLimit").find().toArray();
      expect(rows).toHaveLength(3);
      for (const key of [access.accountId, access.grantId, ip, client]) expect(JSON.stringify(rows)).not.toContain(key);
      expect(rows.every(row => row.expiresAt instanceof Date)).toBe(true);
    } finally { vi.useRealTimers(); await mongo.close(); }
  });
});
