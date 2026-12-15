import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ActionSheet } from "../../components/ActionSheet";
import { useAuthStore } from "../../stores/useAuthStore";
import { useActionSheetStore } from "../../stores/useActionSheetStore";
import { requestActivityPreference } from "./activityPreference";
import { ActivityPrivacy } from "./components/ActivityPrivacy";

vi.mock("../../utils/nativeBridge", () => ({ supportsFlowLiveActivity: () => true, supportsHomeWidget: () => false }));

function signIn(id: string) {
  act(() => useAuthStore.setState({ token: id, user: { id, email: "test@example.invalid" } }));
}

afterEach(() => {
  act(() => {
    useActionSheetStore.getState().clearRequests();
    useAuthStore.getState().clearAuth();
  });
  localStorage.clear();
  vi.unstubAllEnvs();
});

it("첫 실행 선택을 닫으면 계속 숨기고, 표시를 고른 계정에서만 다시 묻지 않는다", async () => {
  signIn("first");
  render(<><ActionSheet /><ActivityPrivacy /></>);
  const toggle = screen.getByRole("switch", { name: "잠금화면에 할 일 제목 표시" });
  expect(toggle).toHaveAttribute("aria-checked", "false");
  let request!: Promise<boolean>;
  act(() => { request = requestActivityPreference(); });
  fireEvent.keyDown(document, { key: "Escape" });
  await expect(request).resolves.toBe(false);
  expect(toggle).toHaveAttribute("aria-checked", "false");

  act(() => { request = requestActivityPreference(); });
  fireEvent.click(screen.getByRole("button", { name: "표시하기" }));
  await act(async () => { await expect(request).resolves.toBe(true); });
  expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(requestActivityPreference()).resolves.toBe(true);
  vi.stubEnv("VITE_API_ORIGIN", "https://dev.example.invalid");
  signIn("first");
  expect(toggle).toHaveAttribute("aria-checked", "false");
  vi.unstubAllEnvs();
  signIn("second");
  expect(toggle).toHaveAttribute("aria-checked", "false");
  signIn("first");
  expect(toggle).toHaveAttribute("aria-checked", "true");
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(requestActivityPreference()).resolves.toBe(true);
});

it("제목 숨김 저장에 실패해도 기존 공개 선택을 계속 사용하지 않는다", () => {
  signIn("storage-error");
  render(<ActivityPrivacy />);
  const toggle = screen.getByRole("switch", {name:"잠금화면에 할 일 제목 표시"});
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-checked","true");
  const write = vi.spyOn(Storage.prototype,"setItem").mockImplementationOnce(() => { throw new Error("quota"); });
  try {
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked","false");
  } finally {
    write.mockRestore();
  }
});
