import { createHash, createPublicKey, verify, type JsonWebKey } from "node:crypto";
import { z } from "zod";
import { prisma } from "../../common/prisma.js";
import { env } from "../../config/env.js";

const issuers = {
  google: {
    urls: ["https://accounts.google.com", "accounts.google.com"],
    jwks: "https://www.googleapis.com/oauth2/v3/certs",
  },
  apple: {
    urls: ["https://appleid.apple.com"],
    jwks: "https://appleid.apple.com/auth/keys",
  },
};

export type OAuthProvider = keyof typeof issuers;
export class InvalidIdentity extends Error {}
export class KeyServiceUnavailable extends Error {}

type SigningKey = JsonWebKey & { kid: string };
type KeySet = { keys: SigningKey[]; expiresAt: number; refreshAfter: number };
const cache = new Map<OAuthProvider, KeySet>();
const pending = new Map<OAuthProvider, Promise<KeySet>>();

/** 검증 키는 공급자별로 분리하고 키 교체 시 재조회가 몰리지 않도록 갱신 요청을 공유한다. */
async function loadKeys(provider: OAuthProvider): Promise<KeySet> {
  try {
    const response = await fetch(issuers[provider].jwks, { signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new KeyServiceUnavailable();
    const data = await response.json() as { keys?: SigningKey[] };
    if (!Array.isArray(data.keys) || !data.keys.length) throw new KeyServiceUnavailable();
    const maxAge = response.headers.get("cache-control")?.match(/max-age=(\d+)/i)?.[1];
    const expiresAt = Date.now() + Math.min(Number(maxAge ?? 3600), 86400) * 1000;
    const entry = { keys: data.keys, expiresAt, refreshAfter: Date.now() + 30_000 };
    cache.set(provider, entry);
    return entry;
  } catch {
    throw new KeyServiceUnavailable();
  }
}

async function signingKey(provider: OAuthProvider, kid: string) {
  let entry = cache.get(provider);
  const now = Date.now();
  if (!entry || entry.expiresAt <= now ||
      (entry.refreshAfter <= now && !entry.keys.some(key => key.kid === kid))) {
    const next = pending.get(provider) ?? loadKeys(provider).finally(() => pending.delete(provider));
    pending.set(provider, next);
    entry = await next;
  }
  const key = entry.keys.find(key => key.kid === kid && key.kty === "RSA" &&
    (!key.use || key.use === "sig") && (!key.alg || key.alg === "RS256"));
  if (!key) throw new InvalidIdentity();
  return createPublicKey({ key, format: "jwk" });
}

const headerSchema = z.object({ kid: z.string().min(1), alg: z.literal("RS256") });
const claimsSchema = z.object({
  iss: z.string(), sub: z.string().min(1).max(255).regex(/^\S+$/),
  aud: z.union([z.string(), z.array(z.string())]),
  azp: z.string().optional(), iat: z.number().int(), exp: z.number().int(),
  nonce: z.string().optional(), email: z.string().optional(),
  email_verified: z.union([z.string(), z.boolean()]).optional(), name: z.string().optional(),
});

function parseSegment(value: string): unknown {
  try {
    return JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  } catch {
    throw new InvalidIdentity();
  }
}

/** Google 및 Apple ID 토큰의 발급자, 유효 기간, 대상별 조건과 공급자 서명을 확인한다. */
async function verifiedClaims(
  provider: OAuthProvider, token: string,
  checkAudience: (claims: z.infer<typeof claimsSchema>) => void,
) {
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some(part => !/^[A-Za-z0-9_-]+$/.test(part))) throw new InvalidIdentity();
  const [rawHeader, rawPayload, rawSignature] = parts;
  const header = headerSchema.safeParse(parseSegment(rawHeader));
  const payload = claimsSchema.safeParse(parseSegment(rawPayload));
  if (!header.success || !payload.success) throw new InvalidIdentity();

  const claims = payload.data;
  const now = Math.floor(Date.now() / 1000);
  if (!issuers[provider].urls.includes(claims.iss) || claims.exp <= now ||
      !claims.iat || claims.iat > now + 60) throw new InvalidIdentity();
  checkAudience(claims);
  const key = await signingKey(provider, header.data.kid);
  if (!verify("RSA-SHA256", Buffer.from(rawHeader + "." + rawPayload), key, Buffer.from(rawSignature, "base64url"))) {
    throw new InvalidIdentity();
  }

  return { claims, rawHeader, rawPayload };
}

/** 스케줄러의 서비스 계정 고유 ID와 호출 대상은 앱 로그인용 클라이언트와 분리한다. */
export async function verifySchedulerIdentity(token: string, subject: string, audience: string) {
  await verifiedClaims("google", token, claims => {
    if (claims.aud !== audience || claims.sub !== subject ||
        claims.iss !== "https://accounts.google.com" || claims.iat < Date.now() / 1000 - 3660) {
      throw new InvalidIdentity();
    }
  });
}

/** Apple의 기존 대상 목록과 별도로 Google은 현재 환경의 iOS 클라이언트 하나에만 발급된 토큰을 받는다. */
export async function verifyNativeIdentity(provider: OAuthProvider, token: string, nonce?: string) {
  const { claims, rawHeader, rawPayload } = await verifiedClaims(provider, token, identity => {
    if (identity.iat < Math.floor(Date.now() / 1000) - 300 || identity.nonce !== nonce) {
      throw new InvalidIdentity();
    }
    if (provider === "google") {
      if (!env.GOOGLE_CLIENT_ID || identity.aud !== env.GOOGLE_CLIENT_ID ||
          (identity.azp !== undefined && identity.azp !== env.GOOGLE_CLIENT_ID) || !nonce) {
        throw new InvalidIdentity();
      }
    } else {
      const audiences = Array.isArray(identity.aud) ? identity.aud : [identity.aud];
      if (!audiences.some(id => env.APPLE_CLIENT_IDS.includes(id))) throw new InvalidIdentity();
    }
  });

  // 구 Apple 앱은 nonce가 없어 서명으로 검증한 입력 전체를 한 번만 허용한다.
  // Google은 배포 전의 소비 기록도 계속 인식하도록 기존 식별값을 유지한다.
  const replayKey = provider === "apple"
    ? nonce ? `apple:nonce:${nonce}` : `apple:legacy:${rawHeader}.${rawPayload}`
    : nonce!;
  const id = createHash("sha256").update(replayKey).digest("hex");
  try {
    await prisma.oAuthNonce.create({ data: { id, expiresAt: new Date(claims.exp * 1000) } });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") throw new InvalidIdentity();
    throw error;
  }
  await prisma.oAuthNonce.deleteMany({ where: { expiresAt: { lte: new Date() } } });
  return {
    providerUserId: claims.sub, issuedAt: claims.iat * 1000,
    email: claims.email_verified === true || claims.email_verified === "true" ? claims.email?.trim().toLowerCase() || null : null,
    name: claims.name?.trim() || null,
  };
}
