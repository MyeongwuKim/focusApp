import { createHash, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { MongoServerError, ObjectId, type Db } from "mongodb";
import { deletionCollection, deletionKey, guardDuration } from "../issuer/account-data.js";
import { random, type Profile } from "./social.js";

// 신규 dev DB에 Prisma 고유 인덱스가 빠져 있다면 가입 경쟁뿐 아니라 기존 계정 조회도 신뢰할 수 없다.
async function requireUnique(db: Db, name: string, keys: string[]) {
  const indexes = await db.collection(name).listIndexes().toArray();
  const found = indexes.some(index => index.unique && !index.partialFilterExpression && !index.sparse &&
    Object.keys(index.key).length === keys.length && keys.every(key => index.key[key] === 1));
  if (!found) throw new Error("Missing identity index");
}

/** Prisma의 User·Account 컬렉션 계약만 공유한다. 모바일용 Prisma 초기화에서 불러오는 환경 및 키와 분리한다. */
export async function resolveAccount(db: Db, profile: Profile, signup: boolean) {
  await Promise.all([requireUnique(db, "User", ["email"]), requireUnique(db, "Account", ["provider", "providerUserId"])]);
  const { provider, sub: providerUserId } = profile;
  const key = { provider, providerUserId };
  const users = db.collection("User");
  const accounts = db.collection<{ userId: ObjectId; provider: string; providerUserId: string; createdAt: Date; updatedAt: Date }>("Account");
  const email = profile.email ?? `${provider}-${providerUserId}@oauth.local`;
  // 이전 계정이 삭제되기 전 시작한 인증으로 재가입하거나 새 소유자의 세션을 발급하지 않는다.
  async function assertFresh(session?: import("mongodb").ClientSession) {
    const startedAt = Math.min(profile.startedAt ?? 0, (profile.iat ?? 0) * 1000);
    const deleted = await db.collection<{ _id: string; expiresAt: Date }>(deletionCollection).findOne({
      _id: deletionKey(provider, providerUserId),
      expiresAt: { $gt: new Date(Math.max(Date.now(), startedAt + guardDuration - 1)) },
    }, { session });
    if (deleted) throw new Error("Sign in again");
  }
  const session = db.client.startSession();
  try {
    return await session.withTransaction(async () => {
      await assertFresh(session);
      const existing = await accounts.findOne(key, { session });
      if (existing) return existing.userId.toHexString();
      if (await users.findOne({ email }, { session, projection: { _id: 1 } })) {
        throw new Error("Account link required");
      }
      if (!signup) return null;
      const createdAt = new Date();
      const { insertedId: userId } = await users.insertOne({ email, createdAt, updatedAt: createdAt }, { session });
      await accounts.insertOne({ ...key, userId, createdAt, updatedAt: createdAt }, { session });
      return userId.toHexString();
    }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" }, timeoutMS: 6000 });
  } catch (error) {
    // 앱 또는 다른 웹 요청과 경쟁한 경우 동일 provider+sub로 확정된 승자만 선택한다.
    if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
    const winner = await accounts.findOne(key);
    if (!winner) throw error;
    await assertFresh();
    return winner.userId.toHexString();
  } finally {
    await session.endSession();
  }
}

type Reviewer = { _id: string; username: string; salt: string; digest: string; enabled: boolean };
type Counter = { _id: string; attempts: number; expiresAt: Date };
export type WebSession = { label: string; _id: string; accountId: string; expiresAt: Date };

const reviewers = (db: Db) => db.collection<Reviewer>("McpReviewer");
const counters = (db: Db) => db.collection<Counter>("McpReviewerAttempts");
export const sessions = (db: Db) => db.collection<WebSession>("McpWebSession");
export const reviewerName = /^[a-zA-Z0-9._-]{3,80}$/;

export async function prepareIdentity(db: Db) {
  await db.collection(deletionCollection).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await reviewers(db).createIndex({ username: 1 }, { unique: true });
  await counters(db).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await sessions(db).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
}

function passwordDigest(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
      (error, key) => error ? reject(error) : resolve(key));
  });
}

/** 운영자 전용 오프라인 등록. 심사 자격은 일반 User·Account와 일치할 수 없다. */
export async function provisionReviewer(db: Db, username: string, password: string) {
  if (!reviewerName.test(username) || password.length < 16 || password.length > 256) {
    throw new Error("Invalid reviewer credentials");
  }
  const salt = random();
  const digest = (await passwordDigest(password, salt)).toString("base64url");
  const _id = "demo:" + randomUUID();
  await reviewers(db).createIndex({ username: 1 }, { unique: true });
  await reviewers(db).insertOne({ _id, username, salt, digest, enabled: true });
  return _id;
}

/** 철회 전 먼저 계정을 닫는다. 외부 정리 작업이 실패해도 active 검사에서 차단한다. */
export async function disableReviewer(db: Db, accountId: string, revoke: (accountId: string) => Promise<void>) {
  if (!accountId.startsWith("demo:")) throw new Error("Not a reviewer");
  const result = await reviewers(db).updateOne({ _id: accountId }, { $set: { enabled: false } });
  if (!result.matchedCount) throw new Error("Not a reviewer");
  await sessions(db).deleteMany({ accountId });
  await revoke(accountId);
}

/** 기존 세션과 발급된 grant도 매 요청에 현재 개발 계정 허용 목록을 적용한다. */
export async function isActive(db: Db, accountId: string, allowed: (profile: Profile) => boolean, reviewerEnabled = false) {
  if (accountId.startsWith("demo:")) {
    return reviewerEnabled && !!await reviewers(db).findOne({ _id: accountId, enabled: true }, { projection: { _id: 1 } });
  }
  if (!/^[a-f0-9]{24}$/.test(accountId)) return false;
  const userId = new ObjectId(accountId);
  const [user, accounts] = await Promise.all([
    db.collection("User").findOne({ _id: userId }, { projection: { _id: 1 } }),
    db.collection("Account").find({ userId }, { projection: { provider: 1, providerUserId: 1 } }).limit(2).toArray(),
  ]);
  // P1에는 복수 제공자 병합이 없으므로 계정 소유자가 모호하면 연결을 열지 않는다.
  if (!user || accounts.length !== 1) return false;
  const { provider, providerUserId } = accounts[0];
  return (provider === "google" || provider === "apple") && typeof providerUserId === "string" &&
    allowed({ provider, sub: providerUserId, email: null });
}

// 5분별 공통 상한으로 계정명 변경에 의한 고비용 검증 반복도 제한한다.
async function allowed(db: Db, bucket: string, max: number) {
  const window = Math.floor(Date.now() / 300_000);
  const _id = createHash("sha256").update(window + ":" + bucket).digest("hex");
  const count = await counters(db).findOneAndUpdate({ _id }, {
    $inc: { attempts: 1 }, $setOnInsert: { expiresAt: new Date((window + 2) * 300_000) },
  }, { upsert: true, returnDocument: "after" });
  return !!count && count.attempts <= max;
}

let verifying = 0;

/** 심사자 전용 저장소의 개별 자격만 허용하고 미등록 계정도 동일한 비용으로 검증한다. */
export async function verifyReviewer(db: Db, username: string, password: string) {
  if (!await allowed(db, "all", 60) || !await allowed(db, "id:" + username, 8)) return null;
  const account = await reviewers(db).findOne({ username, enabled: true });
  if (verifying >= 2) return null;
  verifying++;
  try {
    const actual = await passwordDigest(password, account?.salt ?? random());
    const expected = Buffer.from(account?.digest ?? random(), "base64url");
    return timingSafeEqual(actual, expected) && account ? account._id : null;
  } finally {
    verifying--;
  }
}
