import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, importPKCS8, jwtVerify, SignJWT } from "jose";
import { z } from "zod";

export type Provider = "google" | "apple";
export type SocialConfig = {
  origin: string;
  google?: { clientId: string; clientSecret: string };
  apple?: { clientId: string; teamId: string; keyId: string; privateKey: string };
};
export type Profile = { startedAt?: number; iat?: number; provider: Provider; sub: string; email: string | null };
export type Challenge = { startedAt: number; provider: Provider; state: string; nonce: string; verifier: string };

export const random = () => randomBytes(32).toString("base64url");

const endpoints = {
  google: {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    issuer: ["https://accounts.google.com", "accounts.google.com"],
    keys: createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs")),
  },
  apple: {
    authorize: "https://appleid.apple.com/auth/authorize",
    token: "https://appleid.apple.com/auth/token",
    issuer: ["https://appleid.apple.com"],
    keys: createRemoteJWKSet(new URL("https://appleid.apple.com/auth/keys")),
  },
};

function callback(config: SocialConfig, provider: Provider) {
  return config.origin + "/account/callback/" + provider;
}

/** 소셜 로그인은 ChatGPT 인가 요청과 다른 state, nonce, callback을 사용한다. */
export function begin(config: SocialConfig, provider: Provider, requireFresh = false) {
  const client = config[provider];
  if (!client) throw new Error("Provider unavailable");
  const challenge = { startedAt: Date.now(), provider, state: random(), nonce: random(), verifier: random() };
  const url = new URL(endpoints[provider].authorize);
  url.search = new URLSearchParams({
    client_id: client.clientId, redirect_uri: callback(config, provider),
    state: challenge.state, nonce: challenge.nonce, response_type: "code",
    scope: provider === "google" ? "openid email" : "email",
  }).toString();
  if (provider === "google") {
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("code_challenge", createHash("sha256").update(challenge.verifier).digest("base64url"));
    url.searchParams.set("prompt", "select_account");
  } else {
    url.searchParams.set("response_mode", "form_post");
  }
  if (requireFresh) url.searchParams.set("max_age", "0");
  return { url: url.href, challenge };
}

async function appleSecret(client: NonNullable<SocialConfig["apple"]>) {
  const key = await importPKCS8(client.privateKey, "ES256");
  return new SignJWT({}).setProtectedHeader({ alg: "ES256", kid: client.keyId })
    .setIssuedAt().setExpirationTime("5m").setIssuer(client.teamId)
    .setAudience("https://appleid.apple.com").setSubject(client.clientId).sign(key);
}

export type AppleCredential = { token: string; hint: "refresh_token" | "access_token" };

/** 삭제를 위한 재인증에서만 단기 철회 자격을 가져온다. 일반 로그인·가입에는 전달하지 않는다. */
export async function reauthenticate(config: SocialConfig, challenge: Challenge, code: string) {
  let credential: AppleCredential | undefined;
  const profile = await exchange(config, challenge, code, value => { credential = value; });
  return { profile, credential };
}

/** 로컬 삭제를 먼저 확정한 후 Apple 일시 장애만 한 번 재시도한다. 자격을 별도 큐에 남기지 않는다. */
export async function revokeApple(config: SocialConfig, credential?: AppleCredential) {
  if (!credential || !config.apple) return false;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const body = new URLSearchParams({
        client_id: config.apple.clientId, client_secret: await appleSecret(config.apple),
        token: credential.token, token_type_hint: credential.hint,
      });
      const response = await fetch("https://appleid.apple.com/auth/revoke", {
        method: "POST", body, redirect: "error", signal: AbortSignal.timeout(3000),
      });
      if (response.status === 200) return true;
      if (response.status < 500) return false;
    } catch {
      // 자격·외부 응답은 기록하지 않고 최종 실패 시 사용자에게 수동 해제를 안내한다.
    }
  }
  return false;
}

/** 앱용 audience를 허용하지 않는다. 이메일은 검증된 연락처로만 쓰고 계정은 sub로 식별한다. */
export async function exchange(config: SocialConfig, challenge: Challenge, code: string, capture?: (credential: AppleCredential) => void): Promise<Profile> {
  const { provider, nonce, verifier } = challenge;
  const client = config[provider];
  if (!client) throw new Error("Provider unavailable");
  const body = new URLSearchParams({
    grant_type: "authorization_code", code, client_id: client.clientId, redirect_uri: callback(config, provider),
    client_secret: provider === "google" ? config.google!.clientSecret : await appleSecret(config.apple!),
  });
  if (provider === "google") body.set("code_verifier", verifier);
  const endpoint = endpoints[provider];
  const response = await fetch(endpoint.token, {
    method: "POST", body, signal: AbortSignal.timeout(6000), redirect: "error",
  });
  if (!response.ok) throw new Error("Social login failed");
  const tokens = await response.json();
  const { id_token } = z.object({ id_token: z.string().max(16_384) }).parse(tokens);
  const { payload } = await jwtVerify(id_token, endpoint.keys, {
    issuer: endpoint.issuer, audience: client.clientId, algorithms: ["RS256"],
    requiredClaims: ["exp", "iat", "sub", "nonce"], maxTokenAge: 300,
  });
  if (payload.aud !== client.clientId || payload.nonce !== nonce ||
      (payload.azp !== undefined && payload.azp !== client.clientId)) throw new Error("Invalid identity");
  // 탈퇴에는 새 토큰 발급 시각만으로 부족하다. 서명된 사용자 인증 시각이 없거나 요청보다 이르면 중단한다.
  if (capture) {
    const authTime = z.int().nonnegative().parse(payload.auth_time);
    if (!Number.isSafeInteger(challenge.startedAt) || authTime < Math.floor(challenge.startedAt / 1000) ||
        authTime > Math.floor(Date.now() / 1000) || authTime > payload.iat!) {
      throw new Error("Fresh authentication required");
    }
  }
  const sub = z.string().max(255).regex(/^\S+$/).parse(payload.sub);
  const verified = payload.email_verified === true || payload.email_verified === "true";
  const email = verified && payload.email ? z.email().max(320).parse(payload.email).toLowerCase() : null;
  if (provider === "apple" && capture) {
    for (const hint of ["refresh_token", "access_token"] as const) {
      const token = z.string().min(1).max(16_384).safeParse(tokens[hint]);
      if (token.success) {
        capture({ token: token.data, hint });
        break;
      }
    }
  }
  return { provider, sub, email, startedAt: challenge.startedAt, iat: payload.iat };
}
