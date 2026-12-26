import { afterEach, describe, expect, it, vi } from "vitest";
import { getApiSessionScope } from "../api/graphqlEndpoint";
import { authStorage } from "./authStorage";
import { useAuthStore } from "./useAuthStore";

const name = "focus-web-auth";
const state = { token: "fixture", provider: "apple" as const, apiOrigin: getApiSessionScope() };
const legacy = JSON.stringify({ state: { ...state, user: { email: "private@example.test" } }, version: 0 });

function installBridge(value: string | null, ok = true) {
  vi.stubGlobal("__DAYLO_SECURE_SESSION__", true);
  const calls: string[] = [];
  vi.stubGlobal("ReactNativeWebView", {
    postMessage(message: string) {
      const { type, requestId, payload } = JSON.parse(message);
      expect(payload.apiOrigin).toBe(getApiSessionScope());
      calls.push(type);
      if (type === "REST_SECURE_SESSION_SET_REQUEST") value = payload.value;
      if (type === "REST_SECURE_SESSION_DELETE_REQUEST") value = null;
      const respond = (id: string, body: string | null) => window.dispatchEvent(new CustomEvent(
        "focus-hybrid-native-bridge",
        { detail: { type: type.replace("_REQUEST", "_RESULT"), requestId: id, payload: { ok, value: body } } },
      ));
      respond("unrelated", null);
      respond(requestId, value);
    },
  });
  return { calls, read: () => value };
}

afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.getState().clearAuth();
  localStorage.clear();
  sessionStorage.clear();
});

describe("로그인 저장소", () => {
  it("이전 앱의 동일 환경 세션만 이전하며 사용자 객체는 저장하지 않는다", async () => {
    const bridge = installBridge(null);
    localStorage.setItem(name, legacy);
    await useAuthStore.persist.rehydrate();
    expect(useAuthStore.getState().token).toBe("fixture");
    expect(useAuthStore.getState().user).toBeNull();
    expect(JSON.parse(bridge.read()!)).toEqual({ state, version: 0 });
    expect(sessionStorage.getItem(name)).toBeNull();
    expect(localStorage.getItem(name)).toBeNull();
  });

  it("기기 저장 값을 먼저 복원하고 늦은 쓰기보다 마지막 삭제가 우선한다", async () => {
    const bridge = installBridge(legacy);
    expect((await authStorage.getItem(name))?.state).toEqual(state);
    const save = authStorage.setItem(name, { state });
    await authStorage.removeItem(name);
    await save;
    expect(bridge.calls).toEqual([
      "REST_SECURE_SESSION_GET_REQUEST", "REST_SECURE_SESSION_SET_REQUEST", "REST_SECURE_SESSION_DELETE_REQUEST",
    ]);
    expect(bridge.read()).toBeNull();
  });

  it("보안 저장소가 실패해도 평문으로 전환하지 않는다", async () => {
    installBridge(null, false);
    await authStorage.setItem(name, { state });
    expect(await authStorage.getItem(name)).toBeNull();
    expect(sessionStorage.getItem(name)).toBeNull();
    expect(localStorage.getItem(name)).toBeNull();
  });

  it("구버전은 탭에만 저장하며 환경이 다른 기존 토큰을 폐기한다", async () => {
    localStorage.setItem(name, JSON.stringify({ state: { ...state, apiOrigin: "https://other.invalid" } }));
    expect(await authStorage.getItem(name)).toBeNull();
    localStorage.setItem(name, legacy);
    expect((await authStorage.getItem(name))?.state).toEqual(state);
    expect(localStorage.getItem(name)).toBeNull();
    expect(sessionStorage.getItem(name)).not.toContain("private@example.test");
    expect(sessionStorage.getItem(name)).toContain("fixture");
    await authStorage.removeItem(name);
    expect(sessionStorage.getItem(name)).toBeNull();
  });
});
