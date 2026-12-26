import { afterEach, describe, expect, it, vi } from "vitest";
import { logout } from "./authApi";
import { useAuthStore } from "../stores/useAuthStore";
import { confirm, actionSheet, useConfirmStore, useActionSheetStore } from "../stores";
import { queryClient } from "../queryClient";
import { assertCurrentAuthSession, captureAuthSession, isCurrentAuthSession } from "./authSession";
import { fetchWithBackendStatus, subscribeAuthExpired } from "./backendConnectivity";

afterEach(() => { useAuthStore.getState().clearAuth(); vi.unstubAllGlobals(); queryClient.clear(); });

describe("로그인 세대 격리", () => {
  it("비-null 계정 전환 때 캐시를 폐기하고, 이전 토큰으로 돌아와도 이전 요청을 거부한다", () => {
    useAuthStore.getState().setAuthToken("test-a");
    const first = captureAuthSession();
    queryClient.setQueryData(["daily-log-by-date", "2026-12-11"], { secret: "fixture-account-a" });
    useAuthStore.getState().setAuthToken("test-b");
    expect(queryClient.getQueryData(["daily-log-by-date", "2026-12-11"])).toBeUndefined();
    expect(isCurrentAuthSession(first)).toBe(false);
    useAuthStore.getState().setAuthToken("test-a");
    expect(() => assertCurrentAuthSession(first)).toThrow("Login session changed");
  });
  it("계정 전환 시 이전 계정 확인 및 작업 메뉴를 취소한다", async () => {
    useAuthStore.getState().setAuthToken("test-a");
    const pendingConfirm=confirm({title:"fixture-account-a",buttons:[{label:"확인",value:"ok"}]});
    const pendingSheet=actionSheet({title:"fixture-account-a",items:[{label:"삭제",value:"delete"}]});
    useAuthStore.getState().setAuthToken("test-b");
    expect(useConfirmStore.getState().active).toBeNull();
    expect(useActionSheetStore.getState().active).toBeNull();
    expect(await pendingConfirm).toBeNull();expect(await pendingSheet).toBeNull();
  });
  it("화면 구독 전에도 현재 토큰의 401은 세션을 즉시 종료한다", async () => {
    useAuthStore.getState().setAuthToken("expired");
    vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }));
    await fetchWithBackendStatus("/graphql", { headers: { Authorization: "Bearer expired" } });
    expect(useAuthStore.getState().token).toBeNull();
  });

  it("동시 401은 한 번만 알리고 바로 이어진 새 세션의 만료도 처리한다", async () => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }));
    const expired = vi.fn();
    const unsubscribe = subscribeAuthExpired(expired);
    try {
      for (const token of ["test-a", "test-b"]) {
        useAuthStore.getState().setAuthToken(token);
        const send = () => fetchWithBackendStatus("/graphql", { headers: { Authorization: `Bearer ${token}` } });
        await Promise.all([send(), send()]);
      }
      expect(expired).toHaveBeenCalledTimes(2);
      expect(useAuthStore.getState().token).toBeNull();
    } finally { unsubscribe(); }
  });

  it("인증 헤더가 없는 요청의 401은 로그인 세션을 종료하지 않는다", async () => {
    useAuthStore.getState().setAuthToken("test-a");
    vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }));
    await fetchWithBackendStatus("/public");
    expect(useAuthStore.getState().token).toBe("test-a");
  });

  it("이전 계정의 401 응답으로 현재 계정의 인증 종료 이벤트를 발행하지 않는다", async () => {
    useAuthStore.getState().setAuthToken("test-a");
    let resolve!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(r => resolve = r)));
    const expired = vi.fn(); const unsubscribe = subscribeAuthExpired(expired);
    try {
      const response = fetchWithBackendStatus("/graphql", { headers: { Authorization: "Bearer test-a" } });
      useAuthStore.getState().setAuthToken("test-b");
      resolve(new Response(null, { status: 401 })); await response;
      expect(expired).not.toHaveBeenCalled();
      expect(useAuthStore.getState().token).toBe("test-b");
    } finally { unsubscribe(); }
  });
});

describe("로그아웃 확인", () => {
  it("서버에 도달하지 못하면 재시도를 요청하고 폐기를 확인한 뒤 로컬 세션을 닫는다", async () => {
    useAuthStore.getState().setAuthToken("fixture");
    vi.stubGlobal("fetch", async () => { throw new TypeError("Failed to fetch"); });
    expect(await logout()).toBe("retry");
    expect(useAuthStore.getState().token).toBe("fixture");
    vi.stubGlobal("fetch", async () => Response.json({ ok: false }));
    expect(await logout()).toBe("retry");
    expect(useAuthStore.getState().token).toBe("fixture");
    vi.stubGlobal("fetch", async () => Response.json({ ok: true }));
    expect(await logout()).toBe("complete");
    expect(useAuthStore.getState().token).toBeNull();
  });

  it("이전 계정의 로그아웃 응답으로 새 로그인 상태를 지우지 않는다", async () => {
    useAuthStore.getState().setAuthToken("first");
    let resolve!: (response: Response) => void;
    vi.stubGlobal("fetch", () => new Promise<Response>(done => { resolve = done; }));
    const pending = logout();
    useAuthStore.getState().setAuthToken("second");
    resolve(Response.json({ ok: true }));
    expect(await pending).toBe("changed");
    expect(useAuthStore.getState().token).toBe("second");
  });
});
