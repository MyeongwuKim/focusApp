import { createHmac } from "node:crypto";
import type { Db } from "mongodb";
import type { Access } from "./core/contracts.js";

type Counter = { _id: string; expiresAt: Date; count: number };
export type Limits = Awaited<ReturnType<typeof createLimits>>;

/** 모든 인스턴스가 같은 분 단위 한도를 사용한다. 키에 원본 IP, 계정, 토큰을 기록하지 않는다. */
export async function createLimits(db: Db, key: Buffer, clientId: string) {
  const counters = db.collection<Counter>("McpRequestLimit");
  await counters.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  async function consume(limit: number, ...parts: string[]) {
    const now = Date.now();
    const next = now - now % 60_000 + 60_000;
    const _id = createHmac("sha256", key).update(JSON.stringify([clientId, next, ...parts])).digest("hex");
    const row = await counters.findOneAndUpdate({ _id }, {
      $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(next + 60_000) },
    }, { upsert: true, returnDocument: "after" });
    if (!row) throw new Error("Quota unavailable");
    return row.count > limit ? Math.ceil((next - now) / 1000) : 0;
  }
  return {
    ingress: (ip: string, group: "login" | "challenge" | "invalid") => consume(300, "ingress", group, ip),
    async tool(access: Access, name: unknown) {
      const prepare = name === "prepare_tasks" || name === "prepare_note";
      const group = prepare ? "prepare" : name === "list_tasks" ? "list" : "other";
      const limit = prepare ? 15 : 60;
      return await consume(limit, group, "user", access.accountId) ||
        await consume(limit, group, "grant", access.grantId);
    },
  };
}
