import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { MongoServerError, type ClientSession, type MongoClient } from "mongodb";
import { ownerTag } from "../issuer/account-data.js";
import type { Access, Draft } from "./contracts.js";
import { appendTasks, snapshotTasks, type Snapshot } from "./tasks.js";
import { saveNote } from "./notes.js";

type CardRequest = { access: Access; proof: string };
type Options = {
  cardMode?: "off" | "dry-run" | "local";
  mongo: MongoClient;
  secret: Buffer;
  origin: string;
  clientId: string;
  active(access: Access): Promise<boolean>;
  family(grantId: string): string;
  fence(session: ClientSession, access: Access, stage: "prepare" | "confirm"): Promise<void>;
};

type Candidate = { draft: Draft; ids: string[]; snapshot: Snapshot };
type Selection = { selected: string[]; includeNote: boolean };
type Ref = { id: string; expiresAt: string };
export type Preview = Ref & Candidate & { receipt?: undefined };
export type Review = Preview & Selection & { proof: string };
export type Receipt = { taskIds: string[]; noteId?: string };
export type Completed = Ref & { receipt: Receipt };
export type Intents = Awaited<ReturnType<typeof createIntents>>;

type Payload = { access: Access } & (
  | { candidate: Candidate; decision?: Selection & { digest: string } }
  | { receipt: Receipt; digest: string }
);
type Row = { ownerTag?: string; family?: string; _id: string; id: string; fingerprint: string; expiresAt: Date; sealed: string };

const pendingMs = 10 * 60_000;
const receiptMs = 24 * 60 * 60_000;
const invalid = () => new Error("INVALID_INTENT");

// 신규·빈 일지는 첫 페이지를 확정할 때 만든다. 계속 비어 있으면 먼저 준비한 ID를 유지한다.
function sameSnapshot(previous: Snapshot, next: Snapshot) {
  return previous.duplicates.every((duplicate, i) => duplicate === next.duplicates[i]) &&
    Object.entries(previous.dates).every(([date, old]) => {
      const value = next.dates[date];
      return value?.logId === old.logId && value.revision === old.revision &&
        value.createPage === old.createPage && (old.createPage || value.pageId === old.pageId);
    });
}

function requireScopes(access: Access, draft: Draft) {
  if ((!draft.tasks.length && !draft.note) ||
      (draft.tasks.length && !access.scopes.includes("tasks:create")) ||
      (draft.note && !access.scopes.includes("notes:write"))) throw invalid();
}

/**
 * _id는 동일한 준비 요청을 직렬화하는 키다. 웹에는 버전마다 바뀌는 id만 노출한다.
 * 확정 시 같은 문서 안에서 암호화한 초안을 영수증으로 대체해 별도 소비 기록과의 불일치를 막는다.
 */
export async function createIntents({ cardMode = "off", mongo, secret, origin, clientId, active, fence, family }: Options) {
  const db = mongo.db();
  const records = db.collection<Row>("McpIntent");
  await records.createIndex({ id: 1 }, { unique: true });
  await records.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await records.createIndex({ ownerTag: 1, family: 1 });
  await records.createIndex({ family: 1 });
  const digest = (...parts: unknown[]) => createHmac("sha256", secret)
    .update(JSON.stringify([origin, clientId, ...parts])).digest("hex");
  const key = Buffer.from(digest("intent-encryption-v1"), "hex");
  const aad = (row: Omit<Row, "sealed">) =>
    Buffer.from(JSON.stringify([row._id, row.id, row.fingerprint, row.expiresAt.getTime()]));

  function seal(row: Omit<Row, "sealed">, data: Payload): Row {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(aad(row));
    const body = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()]);
    return { ...row, sealed: Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64") };
  }

  function open(row: Row): Payload {
    const bytes = Buffer.from(row.sealed, "base64");
    const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
    cipher.setAAD(aad(row));
    cipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString());
  }

  // 이전 버전의 암호화 문서에 삭제용 색인을 보완한다. 인증 판단에는 복호화한 원본만 사용한다.
  const tags = (access: Access) => ({ ownerTag: ownerTag(access.accountId), family: family(access.grantId) });
  for await (const row of records.find({ ownerTag: { $exists: false }, expiresAt: { $gt: new Date() } })) {
    let access: Access;
    try { access = open(row).access; } catch { continue; }
    await records.updateOne({ _id: row._id, sealed: row.sealed }, { $set: tags(access) });
  }

  async function read(accountId: string, id: string, session?: ClientSession) {
    if (typeof id !== "string") throw invalid();
    const row = await records.findOne({ id, expiresAt: { $gt: new Date() } }, { session });
    if (!row) throw invalid();
    const data = open(row);
    if (data.access.accountId !== accountId || !await active(data.access)) throw invalid();
    return { row, data };
  }

  function preview(row: Row, data: Payload): Preview | Completed {
    const ref = { id: row.id, expiresAt: row.expiresAt.toISOString() };
    return "receipt" in data ? { ...ref, receipt: data.receipt } : { ...ref, ...data.candidate };
  }

  async function load(accountId: string, id: string) {
    const { row, data } = await read(accountId, id);
    return preview(row, data);
  }

  async function prepare(access: Access, draft: Draft, repeatOf?: string): Promise<Preview | Completed> {
    requireScopes(access, draft);
    if (!await active(access)) throw invalid();
    // 배열 순서와 제목 중복은 유지하되 입력 객체의 속성 순서에는 의존하지 않는다.
    const fingerprint = digest("draft", access.accountId, access.grantId, draft.timeZone,
      draft.tasks.map(t => [t.date, t.title, t.time, t.scheduledAt]),
      draft.note && [draft.note.date, draft.note.text]);
    if (repeatOf !== undefined) {
      const prior = await read(access.accountId, repeatOf);
      if (prior.row.fingerprint !== fingerprint || !("receipt" in prior.data)) throw invalid();
    }
    const _id = digest("prepare", fingerprint, repeatOf);
    for (let attempt = 0; attempt < 4; attempt++) {
      const previous = await records.findOne({ _id });
      const current = previous && previous.expiresAt.getTime() > Date.now() ? open(previous) : null;
      if (previous && current && "receipt" in current) return preview(previous, current);
      const snapshot = await snapshotTasks(db, access.accountId, draft.tasks);
      if (previous && current && "candidate" in current &&
          sameSnapshot(current.candidate.snapshot, snapshot)) return preview(previous, current);

      // 만료됐거나 앱이 대상 일지를 변경했다면 새 버전으로 교체한다. 기존 링크와 확인값은 무효다.
      const data: Payload = { access, candidate: { draft, ids: draft.tasks.map(() => randomUUID()), snapshot } };
      const next = seal({ _id, ...tags(access), fingerprint, id: randomUUID(), expiresAt: new Date(Date.now() + pendingMs) }, data);
      // 탈퇴·연결 해제와 같은 문서를 갱신해 폐기 후 늦게 도착한 준비 요청을 차단한다.
      try {
        const saved = await mongo.withSession(session => session.withTransaction(async () => {
          await fence(session, access, "prepare");
          if (previous) {
            return (await records.replaceOne({ _id, sealed: previous.sealed }, next, { session })).matchedCount;
          }
          await records.insertOne(next, { session });
          return 1;
        }, { timeoutMS: 10_000 }));
        if (saved) return preview(next, data);
      } catch (error) {
        if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
      }
    }
    throw invalid();
  }

  // 최초 확인값은 암호화한 문서 버전에 묶인다. 웹 또는 카드 검토로 문서가 바뀌면 무효다.
  const initial = (row: Row) => Buffer.from(digest("card-preview", cardMode, row.id, row.sealed), "hex").toString("base64url");
  function checkCard(access: Access, data: Payload) {
    if (cardMode === "off" || access.accountId !== data.access.accountId ||
        access.grantId !== data.access.grantId) throw invalid();
    if ("candidate" in data) requireScopes(access, data.candidate.draft);
    else if ((data.receipt.taskIds.length && !access.scopes.includes("tasks:create")) ||
             (data.receipt.noteId && !access.scopes.includes("notes:write"))) throw invalid();
  }
  async function startCard(access: Access, id: string) {
    const { row, data } = await read(access.accountId, id);
    checkCard(access, data);
    if (!("candidate" in data)) throw invalid();
    return initial(row);
  }

  // 검토 화면이 바뀔 때마다 이전 난수를 폐기한다. 최종 POST에서는 선택값을 다시 받지 않는다.
  async function review(accountId: string, id: string, ids: string[], includeNote: boolean, card?: CardRequest): Promise<Review> {
    const { row, data } = await read(accountId, id);
    if (!("candidate" in data) || !Array.isArray(ids) || typeof includeNote !== "boolean") throw invalid();
    if (card) {
      checkCard(card.access, data);
      if (initial(row) !== card.proof) throw invalid();
    }
    const candidate = data.candidate;
    const selected = candidate.ids.filter(item => ids.includes(item));
    if (selected.length !== ids.length || (candidate.ids.length > 0 && !selected.length) ||
        (includeNote && !candidate.draft.note) || (!selected.length && !includeNote)) throw invalid();
    const proof = randomBytes(32).toString("base64url");
    const decision = { selected, includeNote, digest: digest(card ? "card-" + cardMode : "web", id, proof) };
    const result = await records.replaceOne({ id, sealed: row.sealed, expiresAt: { $gt: new Date() } },
      seal(row, { ...data, decision }));
    if (!result.matchedCount) throw invalid();
    return { id, expiresAt: row.expiresAt.toISOString(), ...candidate, selected, includeNote, proof };
  }

  async function cancel(accountId: string, id: string, card?: CardRequest) {
    const { row, data } = await read(accountId, id);
    if (card) {
      checkCard(card.access, data);
      if (!("candidate" in data) || (initial(row) !== card.proof &&
          data.decision?.digest !== digest("card-" + cardMode, id, card.proof))) throw invalid();
    }
    if (!("candidate" in data) || !(await records.deleteOne({ id, sealed: row.sealed })).deletedCount) throw invalid();
  }

  async function confirm(accountId: string, id: string, proof: string, cardAccess?: Access, disconnected?: () => boolean): Promise<Receipt> {
    if (typeof proof !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(proof)) throw invalid();
    const expected = digest(cardAccess ? "card-" + cardMode : "web", id, proof);
    return mongo.withSession(session => session.withTransaction(async () => {
      const { row, data } = await read(accountId, id, session);
      if (cardAccess) checkCard(cardAccess, data);
      const stored = "receipt" in data ? data.digest : data.decision?.digest;
      if (!stored || !timingSafeEqual(Buffer.from(stored), Buffer.from(expected))) throw invalid();
      if ("receipt" in data) return data.receipt;
      if (!data.decision || disconnected?.()) throw invalid();

      const { draft, ids, snapshot } = data.candidate;
      const { selected, includeNote } = data.decision;
      requireScopes(data.access, draft);
      // 무저장 검증은 선택 검증까지만 반복 가능하며 웹 확인 링크를 유지한다.
      if (cardAccess && cardMode === "dry-run") return { taskIds: [] };
      await fence(session, data.access, "confirm");
      const tasks = draft.tasks.filter((_, i) => selected.includes(ids[i]));
      const taskIds = tasks.length ? await appendTasks(db, session, accountId, tasks, snapshot) : [];
      if (taskIds.length !== selected.length || new Set(taskIds).size !== taskIds.length) throw invalid();
      const receipt: Receipt = { taskIds };
      if (includeNote && draft.note) receipt.noteId = await saveNote(db, session, accountId, draft.note, id, draft.timeZone);

      // 철회·취소·재검토와 경합하면 쓰기 충돌로 전체 롤백한다. 재시도는 이미 확정한 영수증을 읽는다.
      const done = seal({ ...row, expiresAt: new Date(Date.now() + receiptMs) },
        { access: data.access, receipt, digest: expected });
      const result = await records.replaceOne({ id, sealed: row.sealed, expiresAt: { $gt: new Date() } }, done, { session });
      // 응답 연결이 이미 끊겼다면 커밋 전까지만 롤백한다. 커밋 이후에는 같은 영수증으로 확인한다.
      if (!result.matchedCount || disconnected?.()) throw invalid();
      return receipt;
    }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" }, timeoutMS: 10_000 }));
  }

  return { prepare, load, review, cancel, confirm, startCard, cardMode };
}
