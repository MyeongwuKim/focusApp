import type { PersistStorage, StorageValue } from "zustand/middleware";
import { getApiSessionScope } from "../api/graphqlEndpoint";
import { getNativeWebViewBridge } from "../utils/runtimeEnvironment";
import type { AuthProvider } from "./useAuthStore";

declare global {
  interface Window {
    __DAYLO_SECURE_SESSION__?: boolean;
  }
}

type StoredSession = {
  token: string | null;
  provider: AuthProvider | null;
  apiOrigin: string | null;
};

type SecureResponse = {
  type?: string;
  requestId?: string;
  payload?: { ok?: boolean; value?: unknown };
};

/** 키체인 응답은 요청별로 구분하고 브리지가 끊겨도 앱 시작을 계속한다. */
function secureRequest(action: "GET" | "SET" | "DELETE", value?: string) {
  return new Promise<string | null>((resolve, reject) => {
    const bridge = getNativeWebViewBridge();
    const type = "REST_SECURE_SESSION_" + action;
    const requestId = crypto.getRandomValues(new Uint32Array(4)).join("-");
    const timer = window.setTimeout(fail, 5000);
    function cleanup() {
      window.clearTimeout(timer);
      window.removeEventListener("focus-hybrid-native-bridge", receive);
    }
    function fail() {
      cleanup();
      reject(new Error("SECURE_SESSION_UNAVAILABLE"));
    }
    function receive(event: Event) {
      const result = (event as CustomEvent<SecureResponse>).detail;
      if (result?.type !== type + "_RESULT" || result.requestId !== requestId) return;
      const payload = result.payload;
      if (payload?.ok !== true) return fail();
      if (action === "GET" && payload.value !== null && typeof payload.value !== "string") return fail();
      cleanup();
      resolve(typeof payload.value === "string" ? payload.value : null);
    }
    if (!bridge) return fail();
    window.addEventListener("focus-hybrid-native-bridge", receive);
    try {
      bridge.postMessage(JSON.stringify({
        type: type + "_REQUEST", requestId, payload: { apiOrigin: getApiSessionScope(), value },
      }));
    } catch { fail(); }
  });
}

/** 이전 버전의 사용자 객체와 임의 필드는 버리고 동일 API의 세션 후보만 Me 검증에 넘긴다. */
function parseSession(raw: string | null): StorageValue<StoredSession> | null {
  if (!raw) return null;
  try {
    const state = JSON.parse(raw)?.state;
    if (typeof state?.token !== "string" || !state.token.trim() || state.apiOrigin !== getApiSessionScope()) return null;
    const provider = state.provider === "apple" || state.provider === "google" ? state.provider : null;
    return { state: { token: state.token, provider, apiOrigin: state.apiOrigin }, version: 0 };
  } catch { return null; }
}

function readAndRemove(storage: "sessionStorage" | "localStorage", name: string) {
  try {
    const raw = window[storage].getItem(name);
    window[storage].removeItem(name);
    return parseSession(raw);
  } catch { return null; }
}

// 저장 중 로그아웃하거나 바로 다른 계정으로 로그인해도 기기에는 마지막 요청만 남긴다.
let pending = Promise.resolve();
function saveSession(name: string, session: StorageValue<StoredSession> | null) {
  if (typeof window === "undefined") return;
  const value = session?.state.token ? JSON.stringify(session) : null;
  if (window.__DAYLO_SECURE_SESSION__ === true) {
    pending = pending.then(async () => {
      await (value ? secureRequest("SET", value) : secureRequest("DELETE"));
    }).catch(() => { /* 보안 저장소 오류 시 웹 저장소에 토큰을 복제하지 않는다. */ });
    return pending;
  }
  try {
    if (value) window.sessionStorage.setItem(name, value);
    else window.sessionStorage.removeItem(name);
  } catch { /* 저장소 접근이 차단된 경우 현재 화면 메모리에서만 로그인 유지 */ }
}

/** 신규 앱은 보안 저장소, 구버전·브라우저는 현재 탭만 사용한다. 기존 평문 세션은 최초 복원 시 이전한다. */
export const authStorage: PersistStorage<StoredSession> = {
  getItem(name) {
    if (typeof window === "undefined") return null;
    const previous = readAndRemove("localStorage", name);
    const fallback = readAndRemove("sessionStorage", name) ?? previous;
    if (window.__DAYLO_SECURE_SESSION__ !== true) {
      if (fallback) saveSession(name, fallback);
      return fallback;
    }
    return pending.then(async () => {
      const raw = await secureRequest("GET");
      if (raw !== null) return parseSession(raw);
      if (fallback) await saveSession(name, fallback);
      return fallback;
    }).catch(() => null);
  },
  setItem: saveSession,
  removeItem: name => saveSession(name, null),
};
