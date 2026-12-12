import { act, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AnimatedExample } from "./AnimatedExample";

const first = "집에 가서 밥 먹고, 빨래하고 책 읽어야겠다.";

function mount(reduced = false) {
  vi.useFakeTimers();
  const media = Object.assign(new EventTarget(), { matches: reduced });
  vi.stubGlobal("matchMedia", () => media);
  return { ...render(<AnimatedExample />), media };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("예시를 한 글자씩 표시하고 완성 후 잠시 유지한 뒤 다음 문장으로 넘어간다", () => {
  const { container, unmount } = mount();
  expect(container.firstChild).toHaveAttribute("aria-hidden", "true");
  expect(container.textContent).toBe("집");
  act(() => vi.advanceTimersByTime(100));
  expect(container.textContent).toBe("집에");
  act(() => vi.advanceTimersByTime(2000));
  expect(container.textContent).toBe(first);
  act(() => vi.advanceTimersByTime(2000));
  expect(container.textContent).toBe(first);
  act(() => vi.advanceTimersByTime(500));
  expect(container.textContent).toMatch(/^내/);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it("동작 줄이기를 바꾸면 즉시 타이머를 정리하고 정적인 문장으로 전환한다", () => {
  const { container, media, unmount } = mount(true);
  expect(container.textContent).toBe(first);
  expect(vi.getTimerCount()).toBe(0);
  act(() => {
    media.matches = false;
    media.dispatchEvent(new Event("change"));
  });
  expect(container.textContent).toBe("집");
  act(() => {
    media.matches = true;
    media.dispatchEvent(new Event("change"));
  });
  expect(container.textContent).toBe(first);
  expect(vi.getTimerCount()).toBe(0);
  unmount();
});
