import type { AuthProvider } from "../stores/useAuthStore";
import { getNativeWebViewBridge } from "../utils/runtimeEnvironment";

type LoginResult = {
  type?: string;
  requestId?: string;
  payload?: { ok?: boolean; token?: string; error?: string };
};

/** 외부 로그인에서 앱으로 돌아와도 세션 교환을 기다린다. 현재 요청의 결과만 소비하고 URL에는 토큰을 남기지 않는다. */
export function requestNativeLogin(provider: AuthProvider, signal: AbortSignal) {
  const bridge = getNativeWebViewBridge();
  if (!bridge) throw new Error("NATIVE_BRIDGE_UNAVAILABLE");

  const prefix = `REST_AUTH_${provider.toUpperCase()}_LOGIN`;
  const requestId = crypto.getRandomValues(new Uint32Array(4)).join("-");
  return new Promise<string>((resolve, reject) => {
    const timeout = window.setTimeout(() => fail("TIMEOUT"), provider === "google" ? 130000 : 60000);

    function cleanup() {
      window.clearTimeout(timeout);
      window.removeEventListener("focus-hybrid-native-bridge", receive);
      signal.removeEventListener("abort", cancel);
    }
    function fail(code: string) {
      cleanup();
      reject(new Error(code));
    }
    function cancel() { fail("CANCEL"); }
    function receive(event: Event) {
      const result = (event as CustomEvent<LoginResult>).detail;
      if (result?.type !== prefix + "_RESULT" || result.requestId !== requestId) return;
      const data = result.payload;
      if (data?.ok !== true || typeof data.token !== "string" || !data.token.trim()) {
        fail(typeof data?.error === "string" ? data.error : "LOGIN_FAILED");
        return;
      }
      cleanup();
      resolve(data.token.trim());
    }

    if (signal.aborted) return cancel();
    signal.addEventListener("abort", cancel, { once: true });
    window.addEventListener("focus-hybrid-native-bridge", receive);
    try {
      bridge.postMessage(JSON.stringify({ type: prefix + "_REQUEST", requestId }));
    } catch {
      fail("NATIVE_BRIDGE_UNAVAILABLE");
    }
  });
}
