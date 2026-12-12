import {
  readBridgeRequestId,
  readBridgeType,
  type ParsedBridgeMessage,
  type SendBridgeResult,
} from "../types";

type NativeSessionResult = { token: string; userId: string };

export type AuthBridgeHandlerDeps = {
  sendBridgeResult: SendBridgeResult;
  signInApple: () => Promise<NativeSessionResult>;
  signInGoogle: () => Promise<NativeSessionResult>;
};

// iOS 인증 창은 하나만 열 수 있으므로 WebView나 브릿지 객체가 다시 만들어져도 잠금을 유지한다.
let activeRequestId: string | null = null;

/** 인증 코드나 공급자 오류 원문은 네이티브에만 남기고 앱 세션 또는 정해진 오류 코드만 반환한다. */
export async function handleAuthBridgeMessage(
  parsedData: ParsedBridgeMessage,
  deps: AuthBridgeHandlerDeps
): Promise<boolean> {
  const messageType = readBridgeType(parsedData);
  if (messageType !== "REST_AUTH_APPLE_LOGIN_REQUEST" && messageType !== "REST_AUTH_GOOGLE_LOGIN_REQUEST") {
    return false;
  }
  const requestId = readBridgeRequestId(parsedData);
  if (!requestId || activeRequestId === requestId) return true;

  const provider = messageType === "REST_AUTH_APPLE_LOGIN_REQUEST" ? "APPLE" : "GOOGLE";
  const type = `REST_AUTH_${provider}_LOGIN_RESULT`;
  if (activeRequestId !== null) {
    deps.sendBridgeResult({ type, requestId, payload: { ok: false, error: "NATIVE_LOGIN_BUSY" } });
    return true;
  }

  activeRequestId = requestId;
  try {
    const session = await (provider === "APPLE" ? deps.signInApple() : deps.signInGoogle());
    deps.sendBridgeResult({ type, requestId, payload: { ok: true, token: session.token, userId: session.userId } });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    const safe = [`${provider}_NATIVE_LOGIN_CANCELLED`, `${provider}_NATIVE_LOGIN_TIMEOUT`, "ACCOUNT_LINK_REQUIRED"];
    deps.sendBridgeResult({
      type,
      requestId,
      payload: { ok: false, error: safe.includes(code) ? code : `${provider}_NATIVE_LOGIN_FAILED` },
    });
  } finally {
    activeRequestId = null;
  }
  return true;
}
