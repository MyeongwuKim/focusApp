import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { tracks } from "./replayScore";
import { useReplayMusic } from "./useReplayMusic";

class TestAudio extends EventTarget {
  src: string;
  currentTime = 0;
  volume = 1;
  play = vi.fn(async () => undefined);
  pause = vi.fn();
  removeAttribute = vi.fn();
  load = vi.fn();
  constructor(url: string) {
    super();
    this.src = url;
    players.push(this);
  }
}

const players: TestAudio[] = [];
const next = () => act(() => vi.advanceTimersToNextFrame());
beforeEach(() => {
  players.length = 0;
  localStorage.clear();
  vi.useFakeTimers();
  vi.stubGlobal("Audio", TestAudio);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("테마별 음원을 선택하고 음악을 켜면 실제 재생 시간으로 동기화한다", () => {
  const time = vi.fn();
  const { result, rerender, unmount } = renderHook(({ playing, start }) =>
    useReplayMusic("swiss", playing, start, value => time(value)),
  { initialProps: { playing: true, start: "week-one" } });
  expect(new Set(Object.values(tracks)).size).toBe(9);
  next();
  expect(players).toHaveLength(0);
  expect(time.mock.lastCall?.[0]).toBeGreaterThan(0);
  act(() => result.current.toggle());
  const player = players[0];
  expect(player.src).toBe(tracks.swiss);
  expect(player.currentTime).toBe(time.mock.lastCall?.[0]);
  player.currentTime = 3.25;
  next();
  expect(time).toHaveBeenLastCalledWith(3.25);
  rerender({ playing: true, start: "week-one" });
  expect(player.play).toHaveBeenCalledOnce();
  rerender({ playing: false, start: "week-one" });
  expect(player.pause).toHaveBeenCalledOnce();
  act(() => result.current.seek(11));
  expect(player.currentTime).toBe(11);
  rerender({ playing: true, start: "week-one" });
  expect(player.currentTime).toBe(11);
  rerender({ playing: true, start: "week-two" });
  expect(player.currentTime).toBe(0);
  unmount();
  expect(player.removeAttribute).toHaveBeenCalledWith("src");
  expect(player.load).toHaveBeenCalledOnce();
});

it("음악 설정을 기억하고 마지막 1초는 감쇠한 뒤 24초에서 끝낸다", () => {
  const time = vi.fn();
  const open = () => renderHook(() => useReplayMusic("kinetic", true, "month", time));
  const first = open();
  act(() => first.result.current.toggle());
  first.unmount();
  const second = open();
  expect(second.result.current.enabled).toBe(true);
  const player = players[1];
  player.currentTime = 23.5;
  next();
  expect(player.volume).toBe(.5);
  player.currentTime = 24.01;
  next();
  expect(time).toHaveBeenLastCalledWith(24);
  expect(player.pause).toHaveBeenCalledOnce();
  second.unmount();
});

it("재생이 거절되어도 마지막 위치에서 무음으로 진행한다", async () => {
  const time = vi.fn();
  const hook = renderHook(({ running }) => useReplayMusic("editorial", running, "month", time),
    { initialProps: { running: false } });
  act(() => hook.result.current.toggle());
  act(() => hook.result.current.seek(7));
  players[0].play.mockRejectedValueOnce(new Error("denied"));
  await act(async () => hook.rerender({ running: true }));
  expect(hook.result.current.enabled).toBe(false);
  next();
  expect(time.mock.lastCall?.[0]).toBeGreaterThan(7);
  hook.unmount();
});

it("이전 테마의 늦은 거절은 무시하고 새 곡 재생이 멎으면 무음으로 복구한다", async () => {
  const time = vi.fn();
  const hook = renderHook(({ theme, running }: { theme: "kinetic" | "midnight"; running: boolean }) =>
    useReplayMusic(theme, running, theme, time),
  { initialProps: { theme: "kinetic" as "kinetic" | "midnight", running: false } });
  act(() => hook.result.current.toggle());
  let reject!: (failure: Error) => void;
  players[0].play.mockImplementationOnce(() => new Promise<undefined>((_, fail) => { reject = fail; }));
  hook.rerender({ theme: "kinetic", running: true });
  hook.rerender({ theme: "midnight", running: true });
  await act(async () => reject(new Error("cancelled")));
  expect(hook.result.current.enabled).toBe(true);
  expect(players[1].src).toBe(tracks.midnight);
  players[1].currentTime = 4;
  next();
  act(() => vi.advanceTimersByTime(2600));
  expect(hook.result.current.enabled).toBe(false);
  next();
  expect(time.mock.lastCall?.[0]).toBeGreaterThan(4);
  hook.unmount();
});
