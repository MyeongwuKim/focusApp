import type { WebBrowserAuthSessionResult } from "expo-web-browser";

type GoogleLoginDeps = {
  apiOrigin: string;
  clientId: string;
  openAuthSessionAsync: (url: string, redirect: string) => Promise<WebBrowserAuthSessionResult>;
  dismissAuthSession: () => void;
  fetch: typeof fetch;
};

const GOOGLE_TIMEOUT_MS = 120_000;
const FAILED = "GOOGLE_NATIVE_LOGIN_FAILED";

export function googleRedirectUri(clientId: string) {
  const app = /^(\d+-[a-z0-9-]+)\.apps\.googleusercontent\.com$/.exec(clientId)?.[1];
  return app ? `com.googleusercontent.apps.${app}:/oauthredirect` : null;
}

/** iOS 세션에 등록한 scheme·경로와 이번 요청의 state가 일치하는 코드만 교환한다. */
function readAuthorizationCode(result: WebBrowserAuthSessionResult, redirect: string, state: string) {
  if (result.type === "cancel" || result.type === "dismiss") throw new Error("GOOGLE_NATIVE_LOGIN_CANCELLED");
  if (result.type !== "success" || !result.url.startsWith(redirect + "?") || result.url.includes("#")) {
    throw new Error(FAILED);
  }
  const query = new URLSearchParams(result.url.slice(redirect.length + 1));
  if (query.getAll("state").length !== 1 || query.get("state") !== state) throw new Error(FAILED);
  if (query.get("error") === "access_denied") throw new Error("GOOGLE_NATIVE_LOGIN_CANCELLED");
  const code = query.get("code");
  if (query.has("error") || !code || query.getAll("code").length !== 1) throw new Error(FAILED);
  return code;
}

/** 브라우저에는 challenge만 보내고 verifier는 토큰 교환 시 Google에만 제공한다. */
async function authorize(deps: GoogleLoginDeps, signal: AbortSignal) {
  const {clientId, apiOrigin} = deps;
  const redirect = googleRedirectUri(clientId);
  if (!redirect) throw new Error(FAILED);
  const challenge = await deps.fetch(apiOrigin + "/auth/google/challenge", {
    headers: { "Cache-Control": "no-store" }, signal,
  });
  if (!challenge.ok) throw new Error(FAILED);
  const {state, nonce, codeVerifier, codeChallenge} = await challenge.json();
  if (signal.aborted || ![state, nonce, codeVerifier, codeChallenge].every(value =>
    typeof value === "string" && /^[a-zA-Z0-9_-]{43}$/.test(value)
  )) throw new Error(FAILED);

  const query = new URLSearchParams({
    client_id: clientId, redirect_uri: redirect, response_type: "code",
    scope: "openid email profile", prompt: "select_account", state, nonce,
    code_challenge: codeChallenge, code_challenge_method: "S256",
  });
  const dismiss = () => {
    try { deps.dismissAuthSession(); } catch { /* iOS가 이미 닫은 세션 */ }
  };
  signal.addEventListener("abort", dismiss);
  const result = await deps.openAuthSessionAsync(
    "https://accounts.google.com/o/oauth2/v2/auth?" + query, redirect,
  ).finally(() => signal.removeEventListener("abort", dismiss));
  if (signal.aborted) throw new Error(FAILED);
  const code = readAuthorizationCode(result, redirect, state);
  const token = await deps.fetch("https://oauth2.googleapis.com/token", {
    method: "POST", signal, headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId, code, code_verifier: codeVerifier, redirect_uri: redirect, grant_type: "authorization_code",
    }).toString(),
  });
  if (!token.ok) throw new Error(FAILED);
  const {id_token: identityToken} = await token.json();
  if (signal.aborted || typeof identityToken !== "string" || !identityToken.trim()) throw new Error(FAILED);
  const response = await deps.fetch(apiOrigin + "/auth/google/native", {
    method: "POST", signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({identityToken, nonce}),
  });
  if (response.status === 409) throw new Error("ACCOUNT_LINK_REQUIRED");
  if (!response.ok) throw new Error(FAILED);
  const session = await response.json();
  if (typeof session.token !== "string" || !session.token.trim() ||
      typeof session.userId !== "string" || !session.userId.trim()) throw new Error(FAILED);
  return {token: session.token as string, userId: session.userId as string};
}

/** 브라우저 응답이 지연되어도 웹의 요청 제한 시간 전에 네트워크와 iOS 세션을 함께 정리한다. */
export async function signInWithGoogle(deps: GoogleLoginDeps) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error("GOOGLE_NATIVE_LOGIN_TIMEOUT"));
      controller.abort();
    }, GOOGLE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([authorize(deps, controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
