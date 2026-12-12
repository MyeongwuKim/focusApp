import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LoginPage } from "./LoginPage";
import { useAuthStore } from "../stores/useAuthStore";
import { useToastStore } from "../stores/useToastStore";

const postMessage = vi.hoisted(() => vi.fn());
vi.mock("../utils/runtimeEnvironment", () => ({
  getNativePlatform: () => "ios",
  isNativeWebViewRuntime: () => true,
  getNativeWebViewBridge: () => ({ postMessage }),
}));

beforeEach(() => {
  vi.stubGlobal("__HYBRID_GOOGLE_LOGIN__", true);
  useAuthStore.getState().clearAuth();
  useToastStore.getState().clearToasts();
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

function send(type: string, requestId: string, payload: unknown) {
  window.dispatchEvent(new CustomEvent("focus-hybrid-native-bridge", { detail: { type, requestId, payload } }));
}

it.each(["Google", "Apple"])("%s 로그인은 요청과 일치하는 네이티브 응답만 저장한다", async name => {
  render(<LoginPage />);
  expect(screen.getAllByRole("button")).toHaveLength(2);
  expect(screen.queryByRole("link")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: name + "로 로그인" }));
  screen.getAllByRole("button").forEach(button => expect(button).toBeDisabled());
  const { requestId, type } = JSON.parse(postMessage.mock.calls[0][0]);
  expect(type).toBe("REST_AUTH_" + name.toUpperCase() + "_LOGIN_REQUEST");
  const result = type.replace("REQUEST", "RESULT");
  const payload = { ok: true, token: "test-session" };
  await act(async () => send(result, "old", payload));
  expect(useAuthStore.getState().token).toBeNull();
  await act(async () => send(result, requestId, payload));
  expect(useAuthStore.getState().provider).toBe(name.toLowerCase());
  expect(useAuthStore.getState().token).toBeTruthy();
  expect(location.hash).toBe("");
});

it("앱 복귀 후에도 결과를 기다리고 계정 충돌 시 재시도할 수 있다", async () => {
  vi.useFakeTimers();
  render(<LoginPage />);
  fireEvent.click(screen.getByRole("button", { name: "Google로 로그인" }));
  const { requestId } = JSON.parse(postMessage.mock.calls[0][0]);
  send("RN_APP_STATE_CHANGED", "", { state:"active", previousState:"inactive" });
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  await act(async () => send("REST_AUTH_GOOGLE_LOGIN_RESULT", requestId, { ok: false, error: "ACCOUNT_LINK_REQUIRED" }));
  expect(useToastStore.getState().toasts[0]?.message).toMatch(/기존 계정/);
  expect(screen.getByRole("button", { name: "Google로 로그인" })).toBeEnabled();
  expect(useAuthStore.getState().token).toBeNull();
});

it("구버전 iOS에서는 Apple을 유지하고 Google은 업데이트를 안내한다", () => {
  vi.stubGlobal("__HYBRID_GOOGLE_LOGIN__", undefined);
  render(<LoginPage />);
  expect(screen.queryByRole("button", { name: /Google/ })).toBeNull();
  expect(screen.getByText(/업데이트/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Apple로 로그인" })).toBeEnabled();
});

it("로컬 프리뷰가 표시되고 연속 탭해도 한 번만 인증을 요청한다", () => {
  postMessage.mockClear();
  const { container } = render(<LoginPage />);
  expect(screen.queryByText("계정을 선택해 주세요")).toBeNull();
  expect(container.querySelector(".login-flow")).toBeInTheDocument();
  expect(postMessage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Apple로 로그인" }));
  fireEvent.click(screen.getByRole("button", { name: "Google로 로그인" }));
  expect(postMessage).toHaveBeenCalledTimes(1);
});
