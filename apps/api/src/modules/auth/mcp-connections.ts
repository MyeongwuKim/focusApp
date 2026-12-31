import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { deletionCollection, deletionKey, guardDuration, mcpDeletionTargets, ownerTag } from "../../mcp/issuer/account-data.js";

const id = z.string().regex(/^[0-9a-f]{64}$/);
export const disconnectBody = z.strictObject({ id });
const response = z.object({ cursor: z.object({ firstBatch: z.array(z.object({
  id, createdAt: z.iso.datetime(), expiresAt: z.iso.datetime(), scopes: z.array(z.string()),
})) }) });

/** 앱은 OAuth 비밀 키나 토큰 본문 없이 현재 사용자에게 표시할 메타데이터만 받는다. */
export async function connections(db: Prisma.TransactionClient, userId: string) {
  const result = await db.$runCommandRaw({
    aggregate: "McpAuthorization", cursor: { batchSize: 1001 },
    pipeline: [
      { $match: { model: "Grant", ownerTag: ownerTag(userId), expires: { $gt: { $date: new Date().toISOString() } } } },
      { $sort: { createdAt: -1 } },
      { $limit: 1001 },
      { $project: { _id: 0, id: "$_id", createdAt: { $toString: "$createdAt" }, expiresAt: { $toString: "$expires" }, scopes: 1 } },
    ],
  });
  const rows = response.parse(result).cursor.firstBatch;
  if (rows.length > 1000) throw new Error("Connection list too large");
  return rows;
}

// MongoDB raw 명령이 일부 실패를 응답 본문으로 반환해도 탈퇴·철회 전체를 롤백한다.
async function remove(tx: Prisma.TransactionClient, collection: string, filter: Prisma.InputJsonObject) {
  const result = await tx.$runCommandRaw({ delete: collection, deletes: [{ q: filter, limit: 0 }] });
  if (result.ok !== 1 || typeof result.n !== "number" || result.writeErrors || result.writeConcernError) {
    throw new Error("Account cleanup failed");
  }
  return result.n;
}

export async function disconnect(tx: Prisma.TransactionClient, userId: string, family: string) {
  const tag = ownerTag(userId);
  const deleted = await remove(tx, "McpAuthorization", { _id: family, model: "Grant", ownerTag: tag });
  if (!deleted) return;
  await remove(tx, "McpAuthorization", { family, ownerTag: tag });
  await remove(tx, "McpIntent", { family, ownerTag: tag });
}

// 인덱스 생성은 로그인 경로·탈퇴 트랜잭션과 분리한다. 만료 판정은 TTL 정리를 기다리지 않는다.
export async function ensureDeletionIndex(db: Prisma.TransactionClient) {
  const result = await db.$runCommandRaw({ createIndexes: deletionCollection,
    indexes: [{ key: { expiresAt: 1 }, name: "expiresAt_1", expireAfterSeconds: 0 }] });
  if (result.ok !== 1) throw new Error("Deletion guard unavailable");
}

export async function isStaleLogin(tx: Prisma.TransactionClient, provider: string, sub: string, issuedAt: number) {
  const cutoff = new Date(Math.max(Date.now(), issuedAt + guardDuration - 1));
  const result = await tx.$runCommandRaw({ aggregate: deletionCollection, cursor: {}, pipeline: [
    { $match: { _id: deletionKey(provider, sub), expiresAt: { $gt: { $date: cutoff.toISOString() } } } },
    { $count: "matches" },
  ] });
  return !z.object({ ok: z.literal(1), cursor: z.object({ firstBatch: z.tuple([]) }) }).safeParse(result).success;
}

export async function deleteMcpAccount(tx: Prisma.TransactionClient, userId: string) {
  const accounts = await tx.account.findMany({ where: { userId }, select: { provider: true, providerUserId: true } });
  for (const account of accounts) {
    const result = await tx.$runCommandRaw({
      update: deletionCollection,
      updates: [{ q: { _id: deletionKey(account.provider, account.providerUserId) },
        u: { $set: { expiresAt: { $date: new Date(Date.now() + guardDuration).toISOString() } } }, upsert: true }],
    });
    if (result.ok !== 1 || result.n !== 1 || result.writeErrors || result.writeConcernError) throw new Error("Deletion guard failed");
  }
  for (const [name, filter] of mcpDeletionTargets(userId)) await remove(tx, name, filter);
}
