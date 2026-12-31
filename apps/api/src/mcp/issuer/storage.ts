import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from "node:crypto";
import type { ClientSession, Db } from "mongodb";
import { errors, type AdapterFactory, type AdapterPayload } from "oidc-provider";

interface Entry {
  _id: string;
  model: string;
  owner?: string;
  family?: string;
  expires: Date;
  sealed: string;
  consumed?: number;
  submitted?: boolean;
  timeZone?: string;
  writeFence?: string;
}

/**
 * 모바일 Session과 분리된 불투명 토큰 저장소다. 키와 검색 인덱스는 HMAC으로 대체하고
 * provider가 다시 읽어야 하는 원문은 레코드별 인증 암호화로 보관한다.
 */
export async function oauthStorage(db: Db, secret: Buffer, origin: string, timeZone?: string) {
  const records = db.collection<Entry>("McpAuthorization");
  await records.createIndex({ expires: 1 }, { expireAfterSeconds: 0 });
  await records.createIndex({ owner: 1 });
  await records.createIndex({ family: 1 });
  const key = (kind: string, id: string) => createHmac("sha256", secret)
    .update(JSON.stringify([origin, kind, id])).digest("hex");
  const encryptionKey = Buffer.from(key("encryption", "v1"), "hex");

  function seal(id: string, payload: AdapterPayload) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv);
    cipher.setAAD(Buffer.from(id));
    const data = Buffer.concat([cipher.update(JSON.stringify(payload)), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
  }

  function open(row: Entry) {
    const data = Buffer.from(row.sealed, "base64");
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey, data.subarray(0, 12));
    decipher.setAAD(Buffer.from(row._id));
    decipher.setAuthTag(data.subarray(12, 28));
    const body = Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]);
    const result: AdapterPayload = JSON.parse(body.toString());
    if (row.consumed) result.consumed = row.consumed;
    return result;
  }

  // Grant 삭제가 먼저 확정되면 이후에 늦게 생성된 토큰도 조회 단계에서 거부한다.
  async function revokeFamily(family: string) {
    await records.deleteOne({ _id: family });
    await records.deleteMany({ family });
  }

  const adapter: AdapterFactory = model => {
    const index = (id: string) => key(model, id);
    return {
      async upsert(id, payload, expiresIn) {
        // 로그인은 항상 Daylo 웹 세션으로 다시 확인한다. provider SSO는 유지하지 않는다.
        if (model === "Session") return;
        if (!expiresIn || expiresIn <= 0) throw new errors.InvalidGrant();
        const _id = index(id);
        const row: Entry = {
          ...(model === "Grant" && timeZone && { timeZone }),
          _id, model, sealed: seal(_id, payload),
          expires: new Date(Date.now() + expiresIn * 1000),
          ...(payload.accountId && { owner: key("account", payload.accountId) }),
          ...(payload.grantId && { family: key("Grant", payload.grantId) }),
        };
        if (model === "Interaction" && payload.result) {
          // 한 브라우저에서 거절과 동의가 경합해도 먼저 제출한 결과만 남긴다.
          row.submitted = true;
          const saved = await records.replaceOne({
            _id, submitted: { $ne: true }, expires: { $gt: new Date() },
          }, row);
          if (!saved.matchedCount) throw new errors.SessionNotFound("request expired");
          return;
        }
        // 코드·토큰·grant는 불변이다. 이미 소비한 자격을 덮어쓰지 않는다.
        await records.insertOne(row);
      },

      async find(id) {
        const row = await records.findOne({ _id: index(id), expires: { $gt: new Date() } });
        if (!row) return;
        if (row.family && !await records.findOne({
          _id: row.family, expires: { $gt: new Date() },
        }, { projection: { _id: 1 } })) return;
        return open(row);
      },

      // 기기 코드와 provider SSO 세션은 이 서버에서 제공하지 않는다.
      async findByUid() { return undefined; },
      async findByUserCode() { return undefined; },

      async consume(id) {
        const _id = index(id);
        const result = await records.updateOne({
          _id, consumed: { $exists: false }, expires: { $gt: new Date() },
        }, { $set: { consumed: Math.floor(Date.now() / 1000) } });
        if (result.matchedCount) return;
        const replay = await records.findOne({ _id });
        if (replay?.family) await revokeFamily(replay.family);
        throw new errors.InvalidGrant();
      },

      async destroy(id) {
        const result = await records.deleteOne({ _id: index(id) });
        if (model === "Interaction" && !result.deletedCount) throw new errors.SessionNotFound("request expired");
      },
      async revokeByGrantId(id) {
        await revokeFamily(key("Grant", id));
      },
    };
  };

  async function revoke(accountId: string) {
    const owner = key("account", accountId);
    await records.deleteMany({ owner, model: "Grant" });
    await records.deleteMany({ owner });
  }

  // 동의한 시간대와 grant를 함께 확인한다. 저장과 철회가 같은 문서를 갱신해야 경합이 직렬화된다.
  async function checkGrant(grantId: string, accountId: string, session?: ClientSession) {
    const filter = {
      _id: key("Grant", grantId), owner: key("account", accountId), model: "Grant",
      expires: { $gt: new Date() }, ...(timeZone && { timeZone }),
    };
    if (!session) return !!await records.findOne(filter, { projection: { _id: 1 } });
    return (await records.updateOne(filter, { $set: { writeFence: randomUUID() } }, { session })).matchedCount === 1;
  }

  return { adapter, revoke, checkGrant };
}
