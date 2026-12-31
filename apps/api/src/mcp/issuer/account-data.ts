import { createHash } from "node:crypto";
import { ObjectId, type ClientSession, type Db } from "mongodb";

/** 앱 API에 OAuth 키를 배포하지 않고 본인 연결과 삭제 대상만 조회하는 색인이다. 인가 증명으로 쓰지 않는다. */
export const ownerTag = (accountId: string) => createHash("sha256").update("mcp-owner-v1:" + accountId).digest("hex");

// 웹 인가와 가입 확인(각 5분), 앱 ID 토큰(5분) 및 시계 오차가 끝날 때까지만 향후 지연 요청을 판별한다.
export const deletionCollection = "McpDeletionGuard";
export const guardDuration = 11 * 60_000;
export const deletionKey = (provider: string, sub: string) => createHash("sha256")
  .update(JSON.stringify(["daylo-deletion-v1", provider, sub])).digest("hex");

export function mcpDeletionTargets(accountId: string) {
  const tag = ownerTag(accountId);
  return [
    ["McpAuthorization", { ownerTag: tag }],
    ["McpIntent", { ownerTag: tag }],
    ["McpSource", { userId: accountId }],
    ["McpWebSession", { accountId }],
    ["McpLoginFlow", { accountId }],
  ] as const;
}

/** 웹 재인증과 같은 트랜잭션에서만 호출한다. 앱과 같은 컬렉션을 각 BSON 소유자 타입으로 삭제한다. */
export async function deleteWebAccount(db: Db, session: ClientSession, accountId: string) {
  if (!session.inTransaction() || !/^[a-f0-9]{24}$/.test(accountId)) throw new Error("Invalid deletion");
  const _id = new ObjectId(accountId);
  const accounts = await db.collection("Account").find({ userId: _id }, {
    session, projection: { provider: 1, providerUserId: 1 },
  }).toArray();
  for (const account of accounts) {
    await db.collection<{ _id: string; expiresAt: Date }>(deletionCollection).updateOne({
      _id: deletionKey(account.provider, account.providerUserId),
    }, { $set: { expiresAt: new Date(Date.now() + guardDuration) } }, { session, upsert: true });
  }
  const deleted = await db.collection("User").deleteOne({ _id }, { session });
  if (deleted.deletedCount !== 1) throw new Error("Account unavailable");
  for (const [name, filter] of mcpDeletionTargets(accountId)) {
    await db.collection(name).deleteMany(filter, { session });
  }
  for (const name of [
    "AchievementEvent", "AchievementProgress", "PushDeviceToken", "NotificationSettings",
    "RoutineTemplateWeekdayAssignment", "RecurringOccurrence", "RecurringTodo", "RoutineTemplate",
    "DailyRecap", "ExecutionRequest", "BreakdownRequest", "TodoCarry", "ThoughtRecord", "ThoughtQuota",
    "PageCompletionEvent", "DailyLog", "TaskSuggestionCandidate", "Task", "TaskCollection",
  ]) {
    await db.collection(name).deleteMany({ userId: accountId }, { session });
  }
  await db.collection<{ _id: string }>("ActiveFlow").deleteOne({ _id: accountId }, { session });
  for (const name of ["Session", "Account"]) {
    await db.collection(name).deleteMany({ userId: _id }, { session });
  }
}
