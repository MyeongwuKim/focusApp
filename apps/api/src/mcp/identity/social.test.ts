import { createHash, generateKeyPairSync } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { afterEach, expect, it, vi } from "vitest";
import { begin, exchange, type Provider } from "./social.js";

const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const apple = generateKeyPairSync("ec", { namedCurve: "P-256" });
const cfg = {
  origin: "https://mcp.example.test",
  google: { clientId: "google-web", clientSecret: "fixture" },
  apple: {
    clientId: "apple-web", teamId: "team", keyId: "key",
    privateKey: apple.privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
  },
};

afterEach(() => vi.unstubAllGlobals());

function fixture(provider: Provider, overrides: Record<string, unknown> = {}) {
  const { url, challenge } = begin(cfg, provider);
  const params = new URL(url).searchParams;
  const issuer = provider === "apple" ? "https://appleid.apple.com" : "https://accounts.google.com";
  let sent = new URLSearchParams();
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit) => {
    if (init.method === "GET") {
      return Response.json({ keys: [{ ...rsa.publicKey.export({ format: "jwk" }), kid: provider }] });
    }
    sent = init.body as URLSearchParams;
    const jwt = await new SignJWT({
      sub: "subject", email: "sample@example.test", email_verified: true,
      nonce: params.get("nonce"), aud: cfg[provider].clientId, iss: issuer,
      iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300, ...overrides,
    }).setProtectedHeader({ kid: provider, alg: "RS256" }).sign(rsa.privateKey);
    return Response.json({ id_token: jwt });
  });
  return { params, exchangeCode: () => exchange(cfg, challenge, "code"), sent: () => sent };
}

it("Google 웹 client 전용 nonce와 S256 PKCE를 결합하고 미검증 이메일은 사용하지 않는다", async () => {
  const { params, exchangeCode, sent } = fixture("google", { email_verified: false });
  expect(await exchangeCode()).toEqual({ sub: "subject", provider: "google", email: null });
  expect(params.get("code_challenge_method")).toBe("S256");
  expect(params.get("code_challenge")).toBe(createHash("sha256").update(sent().get("code_verifier")!).digest("base64url"));
  expect(sent().get("redirect_uri")).toBe(cfg.origin + "/account/callback/google");
});

it("Apple form_post와 Services ID용 서명된 client secret을 사용한다", async () => {
  const { params, exchangeCode, sent } = fixture("apple");
  expect(params.get("response_mode")).toBe("form_post");
  expect((await exchangeCode()).provider).toBe("apple");
  await jwtVerify(sent().get("client_secret")!, apple.publicKey, {
    subject: cfg.apple.clientId, audience: "https://appleid.apple.com", issuer: cfg.apple.teamId,
    algorithms: ["ES256"], requiredClaims: ["exp", "iat"],
  });
});

it.each([
  { aud: "google-native" }, { azp: "other" }, { exp: 1 }, { nonce: "wrong" },
  { iss: "https://appleid.apple.com" }, { aud: ["google-web", "google-native"] },
])("서명이 맞아도 잘못된 Google claim은 거부한다 (%j)", async claims => {
  await expect(fixture("google", claims).exchangeCode()).rejects.toThrow();
});
