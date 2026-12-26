import * as SecureStore from "expo-secure-store";
import * as FileSystem from "expo-file-system/legacy";
import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";
import type { ParsedBridgeMessage, SendBridgeResult } from "../bridge/types";

const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
let pending = Promise.resolve();

/** 기기 재설치 후 남은 Keychain 항목은 앱 저장소의 설치 표시 없이 복원하지 않는다. */
async function accessSession(action: string, apiOrigin: string, value: unknown) {
  if (!FileSystem.documentDirectory) throw new Error("STORAGE_UNAVAILABLE");
  const scope = await digestStringAsync(CryptoDigestAlgorithm.SHA256, apiOrigin);
  const key = "daylo.session.v1." + scope;
  const marker = FileSystem.documentDirectory + key;
  if (action === "GET") {
    const installed = (await FileSystem.getInfoAsync(marker)).exists;
    return { ok: true, value: installed ? await SecureStore.getItemAsync(key, options) : null };
  }
  if (action === "DELETE") {
    // 두 저장소 중 하나만 지워져도 다음 실행에서 이전 토큰을 복원할 수 없다.
    try {
      await FileSystem.deleteAsync(marker, { idempotent: true });
    } finally {
      await SecureStore.deleteItemAsync(key, options);
    }
    return { ok: true };
  }
  if (typeof value !== "string" || !value || value.length > 8192) return { ok: false };
  // 계정 변경 중 저장이 실패해도 이전 계정으로 돌아가지 않게 설치 표시를 먼저 해제한다.
  await FileSystem.deleteAsync(marker, { idempotent: true });
  await SecureStore.setItemAsync(key, value, options);
  await FileSystem.writeAsStringAsync(marker, "1");
  return { ok: true };
}

/** 앱이 지정한 API 범위에서만 세션을 읽고 변경한다. WebView 교체 중에도 수신 순서를 보존한다. */
export async function handleSecureSession(
  message: ParsedBridgeMessage, apiOrigin: string, send: SendBridgeResult
) {
  if (typeof message.type !== "string") return false;
  const action = /^REST_SECURE_SESSION_(GET|SET|DELETE)_REQUEST$/.exec(message.type)?.[1];
  if (!action) return false;
  const { requestId, payload } = message;
  if (typeof requestId !== "string" || !requestId.trim()) return true;
  const type = `REST_SECURE_SESSION_${action}_RESULT`;
  const input = payload as { apiOrigin?: unknown; value?: unknown } | undefined;
  if (!apiOrigin || input?.apiOrigin !== apiOrigin) {
    send({ type, requestId, payload: { ok: false } });
    return true;
  }
  const operation = pending.then(() => accessSession(action, apiOrigin, input.value))
    .catch(() => ({ ok: false }));
  pending = operation.then(() => {});
  send({ type, requestId, payload: await operation });
  return true;
}
