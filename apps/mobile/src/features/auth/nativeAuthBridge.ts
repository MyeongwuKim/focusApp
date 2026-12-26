import Constants from "expo-constants";
import * as AppleAuthentication from "expo-apple-authentication";
import { fromByteArray } from "base64-js";
import { getRandomBytesAsync } from "expo-crypto";
import { Platform } from "react-native";
import * as WebBrowser from "expo-web-browser";
import { googleRedirectUri, signInWithGoogle } from "./googleLogin";
import type { AuthBridgeHandlerDeps } from "../bridge/handlers/authBridgeHandlers";
import type { SendBridgeResult } from "../bridge/types";
import { resolveNativeErrorSignals } from "../../shared/nativeErrors";
import { readUnknownRecord, readUnknownString } from "../../shared/nativeValues";

const NATIVE_PROVIDER_LOGIN_TIMEOUT_MS = 35000;
const googleIosClientId = readUnknownString(Constants.expoConfig?.extra?.googleIosClientId)
  || process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim() || "";

export const supportsGoogleLogin = Platform.OS === "ios" && !!googleRedirectUri(googleIosClientId);

type NativeAppleCredential = {
  identityToken: string;
  nonce: string;
  fullName: string | null;
};
type NativeSessionResult = {
  token: string;
  userId: string;
};

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, errorCode: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeoutId = setTimeout(() => reject(new Error(errorCode)), timeoutMs);
    promise
      .then((value) => {
        clearTimeout(timeoutId);
        resolve(value);
      })
      .catch((error) => {
        clearTimeout(timeoutId);
        reject(error);
      });
  });
}

function isNativeLoginCancelledError(error: unknown) {
  return resolveNativeErrorSignals(error).some(
    (signal) =>
      signal.includes("cancel") ||
      signal.includes("canceled") ||
      signal.includes("cancelled") ||
      signal.includes("usercancel")
  );
}

function formatAppleFullName(fullName: unknown) {
  const fullNameRecord = readUnknownRecord(fullName);
  if (!fullNameRecord) return null;

  const nickname = readUnknownString(fullNameRecord.nickname);
  if (nickname) return nickname;

  const parts = [
    readUnknownString(fullNameRecord.givenName),
    readUnknownString(fullNameRecord.middleName),
    readUnknownString(fullNameRecord.familyName),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" ") : null;
}

async function requestNativeAppleCredential(): Promise<NativeAppleCredential> {
  if (Platform.OS !== "ios") throw new Error("APPLE_NATIVE_UNSUPPORTED_PLATFORM");
  if (!(await AppleAuthentication.isAvailableAsync())) {
    throw new Error("APPLE_NATIVE_UNAVAILABLE");
  }

  try {
    // 매 로그인마다 새 nonce로 Apple의 ID 토큰과 API 검증 요청을 연결한다.
    const nonce = fromByteArray(await getRandomBytesAsync(32))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    const credential = await withTimeout(
      AppleAuthentication.signInAsync({
        nonce,
        requestedScopes: [
          AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
          AppleAuthentication.AppleAuthenticationScope.EMAIL,
        ],
      }),
      NATIVE_PROVIDER_LOGIN_TIMEOUT_MS,
      "APPLE_NATIVE_LOGIN_TIMEOUT"
    );
    const identityToken = credential.identityToken?.trim();
    if (!identityToken) throw new Error("APPLE_NATIVE_IDENTITY_TOKEN_MISSING");
    return { identityToken, nonce, fullName: formatAppleFullName(credential.fullName) };
  } catch (error) {
    if (isNativeLoginCancelledError(error)) {
      throw new Error("APPLE_NATIVE_LOGIN_CANCELLED");
    }
    throw error;
  }
}

async function signInApple(apiOrigin: string): Promise<NativeSessionResult> {
  const credential = await requestNativeAppleCredential();
  const response = await fetch(apiOrigin + "/auth/apple/native", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(credential),
  });
  if (response.status === 409) throw new Error("ACCOUNT_LINK_REQUIRED");
  if (!response.ok) throw new Error("APPLE_NATIVE_LOGIN_FAILED");
  const { token, userId } = await response.json();
  if (typeof token !== "string" || !token || typeof userId !== "string" || !userId) {
    throw new Error("APPLE_NATIVE_AUTH_INVALID_RESPONSE");
  }
  return { token, userId };
}

/** 인증 요청의 API 주소와 OAuth 클라이언트는 WebView 메시지 대신 설치된 앱 설정에서 읽는다. */
export function createNativeAuthBridgeDeps(input: {
  sendBridgeResult: SendBridgeResult;
  hybridApiOrigin: string;
}): AuthBridgeHandlerDeps {
  return {
    sendBridgeResult: input.sendBridgeResult,
    signInApple: () => withTimeout(signInApple(input.hybridApiOrigin), 55_000, "APPLE_NATIVE_LOGIN_TIMEOUT"),
    signInGoogle: async () => {
      if (!supportsGoogleLogin) throw new Error("GOOGLE_NATIVE_UNAVAILABLE");
      return signInWithGoogle({
        apiOrigin: input.hybridApiOrigin,
        clientId: googleIosClientId,
        fetch,
        openAuthSessionAsync: WebBrowser.openAuthSessionAsync,
        dismissAuthSession: WebBrowser.dismissAuthSession,
      });
    },
  };
}
