import { afterEach, expect, it, vi } from "vitest";
import { useAuthStore } from "../stores/useAuthStore";
import { captureAuthSession } from "./authSession";
import { disconnect, listConnections } from "./mcpConnections";

afterEach(() => {
  useAuthStore.getState().clearAuth();
  vi.unstubAllGlobals();
});

it("계정이 바뀌면 이전 연결 목록 응답을 버리고 과거 확인창에서 해제 요청을 보내지 않는다", async () => {
  const send = vi.fn(async () => Response.json({ connections: [] }));
  vi.stubGlobal("fetch", send);
  useAuthStore.getState().setAuthToken("test-a");
  const session = captureAuthSession();
  const pending = listConnections(session, new AbortController().signal);
  useAuthStore.getState().setAuthToken("test-b");
  await expect(pending).rejects.toThrow("Login session changed");
  await expect(disconnect(session, "a".repeat(64))).rejects.toThrow("Login session changed");
  expect(send).toHaveBeenCalledTimes(1);
});

it("이전 API의 404만 미지원으로 처리하고 잘못된 응답은 민감 정보 없이 거절한다", async () => {
  useAuthStore.getState().setAuthToken("test-a");
  const read = () => listConnections(captureAuthSession(), new AbortController().signal);
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response("fixture-private-content"))
    .mockResolvedValueOnce(Response.json({ connections: [{ id: "demo" }] })));
  await expect(read()).resolves.toBeNull();
  await expect(read()).rejects.toThrow("INVALID_CONNECTION_RESPONSE");
  await expect(read()).rejects.toThrow("INVALID_CONNECTION_LIST");
});

it("해제 완료가 불확실한 응답에서 자동 재시도하지 않는다", async () => {
  useAuthStore.getState().setAuthToken("test-a");
  const send = vi.fn(async () => Response.json({ ok: false }));
  vi.stubGlobal("fetch", send);
  await expect(disconnect(captureAuthSession(), "a".repeat(64))).rejects.toThrow("DISCONNECT_NOT_CONFIRMED");
  expect(send).toHaveBeenCalledTimes(1);
});
