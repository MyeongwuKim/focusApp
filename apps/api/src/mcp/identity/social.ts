import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, importPKCS8, jwtVerify, SignJWT } from "jose";
import { z } from "zod";

export type Provider = "google" | "apple";
export type SocialConfig = {
  origin: string;
  google?: { clientId: string; clientSecret: string };
  apple?: { clientId: string; teamId: string; keyId: string; privateKey: string };
};
export type Profile = { provider: Provider; sub: string; email: string | null };
export type Challenge = { provider: Provider; state: string; nonce: string; verifier: string };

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
export function begin(config: SocialConfig, provider: Provider) {
  const client = config[provider];
  if (!client) throw new Error("Provider unavailable");
  const challenge = { provider, state: random(), nonce: random(), verifier: random() };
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
  return { url: url.href, challenge };
}

async function appleSecret(client: NonNullable<SocialConfig["apple"]>) {
  const key = await importPKCS8(client.privateKey, "ES256");
  return new SignJWT({}).setProtectedHeader({ alg: "ES256", kid: client.keyId })
    .setIssuedAt().setExpirationTime("5m").setIssuer(client.teamId)
    .setAudience("https://appleid.apple.com").setSubject(client.clientId).sign(key);
}

/** 앱용 audience를 허용하지 않는다. 이메일은 검증된 연락처로만 쓰고 계정은 sub로 식별한다. */
export async function exchange(config: SocialConfig, challenge: Challenge, code: string): Promise<Profile> {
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
  const { id_token } = z.object({ id_token: z.string().max(16_384) }).parse(await response.json());
  const { payload } = await jwtVerify(id_token, endpoint.keys, {
    issuer: endpoint.issuer, audience: client.clientId, algorithms: ["RS256"],
    requiredClaims: ["exp", "iat", "sub", "nonce"], maxTokenAge: 300,
  });
  if (payload.aud !== client.clientId || payload.nonce !== nonce ||
      (payload.azp !== undefined && payload.azp !== client.clientId)) throw new Error("Invalid identity");
  const sub = z.string().max(255).regex(/^\S+$/).parse(payload.sub);
  const verified = payload.email_verified === true || payload.email_verified === "true";
  const email = verified && payload.email ? z.email().max(320).parse(payload.email).toLowerCase() : null;
  return { provider, sub, email };
}
