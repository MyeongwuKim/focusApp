import * as backend from "../../api/backendConnectivity";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useAuthStore } from "../../stores/useAuthStore";
import { useTimerPreferences } from "./timerDefaults";
import { TimerPreferences } from "./TimerPreferences";

function signIn(id: string) {
  act(() => useAuthStore.setState({ token: "test", user: { id, email: "test@example.invalid" } }));
}

afterEach(() => {
  act(() => useAuthStore.getState().clearAuth());
  localStorage.clear();
});

it("집중과 휴식 기본값을 선택한 계정에서만 다시 제안하고 각각 해제한다", () => {
  signIn("first");
  const { result } = renderHook(useTimerPreferences);
  render(<TimerPreferences />);
  expect(result.current).toEqual({ focus: null, rest: null });
  fireEvent.click(screen.getByRole("button", { name: "집중 25분" }));
  fireEvent.click(screen.getByRole("button", { name: "집중 1분 늘리기" }));
  fireEvent.click(screen.getByRole("button", { name: "휴식 10분" }));
  expect(result.current).toEqual({ focus: 26, rest: 10 });
  signIn("second");
  expect(result.current).toEqual({ focus: null, rest: null });
  signIn("first");
  expect(result.current).toEqual({ focus: 26, rest: 10 });
  fireEvent.click(screen.getByRole("button", { name: "집중 기본값 해제" }));
  expect(result.current).toEqual({ focus: null, rest: 10 });
});

it("계정 삭제 실패 시 제안을 유지하고 성공 시 해당 계정의 제안만 지운다", async () => {
  const { deleteAccount } = await import("../../api/authApi");
  const { setTimerDefault, readTimerDefaults } = await import("./timerDefaults");
  const request = vi.spyOn(backend, "fetchWithBackendStatus");
  try {
    signIn("other");
    setTimerDefault("rest", 11);
    signIn("removed");
    setTimerDefault("focus", 26);
    request.mockResolvedValueOnce(new Response(null, { status: 400 }));
    await expect(deleteAccount()).rejects.toThrow();
    expect(readTimerDefaults().focus).toBe(26);
    request.mockResolvedValueOnce(new Response(null, { status: 200 }));
    await deleteAccount();
    signIn("removed");
    expect(readTimerDefaults().focus).toBeNull();
    signIn("other");
    expect(readTimerDefaults().rest).toBe(11);
  } finally {
    request.mockRestore();
  }
});

it("미설정에서는 1분부터 시작하고 1분과 180분 경계에서 조절을 멈춘다", async () => {
  const { setTimerDefault, readTimerDefaults } = await import("./timerDefaults");
  signIn("bounds");
  render(<TimerPreferences />);
  const plus = screen.getByRole("button", { name: "집중 1분 늘리기" });
  const minus = screen.getByRole("button", { name: "집중 1분 줄이기" });
  fireEvent.click(plus);
  expect(readTimerDefaults().focus).toBe(1);
  expect(minus).toBeDisabled();
  act(() => { setTimerDefault("focus", 179); });
  fireEvent.click(plus);
  expect(plus).toBeDisabled();
  expect(readTimerDefaults().focus).toBe(180);
  fireEvent.click(minus);
  expect(readTimerDefaults().focus).toBe(179);
});
