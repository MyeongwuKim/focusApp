import { createHash, generateKeyPairSync } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { afterEach, expect, it, vi } from "vitest";
import { begin, exchange, reauthenticate, type Provider } from "./social.js";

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

function fixture(provider: Provider, overrides: Record<string, unknown> = {}, fresh = false) {
  const { url, challenge } = begin(cfg, provider, fresh);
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
  return { params, reauth: () => reauthenticate(cfg, challenge, "code"), exchangeCode: () => exchange(cfg, challenge, "code"), sent: () => sent };
}

it("Google 웹 client 전용 nonce와 S256 PKCE를 결합하고 미검증 이메일은 사용하지 않는다", async () => {
  const { params, exchangeCode, sent } = fixture("google", { email_verified: false });
  expect(await exchangeCode()).toEqual({ sub: "subject", provider: "google", email: null, startedAt: expect.any(Number), iat: expect.any(Number) });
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

it("Apple 철회는 비영구 오류를 한 번만 재시도하고 자격이 없으면 요청하지 않는다", async () => {
  const { revokeApple } = await import("./social.js");
  const send = vi.fn().mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(new Response());
  vi.stubGlobal("fetch", send);
  expect(await revokeApple(cfg)).toBe(false);
  expect(send).not.toHaveBeenCalled();
  const credential = { token: "fixture", hint: "refresh_token" as const };
  expect(await revokeApple(cfg, credential)).toBe(true);
  expect(send).toHaveBeenCalledTimes(2);
  const [url, req] = send.mock.calls[0];
  expect(url).toBe("https://appleid.apple.com/auth/revoke");
  expect(req.method).toBe("POST");
  expect(req.redirect).toBe("error");
  expect(req.body.get("token_type_hint")).toBe("refresh_token");
  send.mockReset().mockRejectedValue(new Error("network"));
  expect(await revokeApple(cfg, credential)).toBe(false);
  expect(send).toHaveBeenCalledTimes(2);
  send.mockReset().mockResolvedValue(new Response(null, { status: 400 }));
  expect(await revokeApple(cfg, credential)).toBe(false);
  expect(send).toHaveBeenCalledTimes(1);
});

it.each(["google", "apple"] as const)("%s 탈퇴는 요청 이후의 서명된 인증 시각을 요구한다", async provider => {
  expect(fixture(provider).params.has("max_age")).toBe(false);
  const missing = fixture(provider, {}, true);
  expect(missing.params.get("max_age")).toBe("0");
  await expect(missing.reauth()).rejects.toThrow();
  const now = Math.floor(Date.now() / 1000);
  for (const auth_time of [now - 60, now + 60]) {
    await expect(fixture(provider, { auth_time }, true).reauth()).rejects.toThrow();
  }
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(now * 1000);
    expect((await fixture(provider, { auth_time: now }, true).reauth()).profile.provider).toBe(provider);
  } finally { vi.useRealTimers(); }
});
