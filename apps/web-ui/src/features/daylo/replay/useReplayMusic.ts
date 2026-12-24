import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { lengths, tracks, type Track } from "./replayScore";

const preference = "daylo.replay.music.v1";

function prefersMusic() {
  try { return localStorage.getItem(preference) === "on"; }
  catch { return false; }
}

/** 음원 재생 위치를 모든 장면의 기준으로 쓰고 음소거·재생 거절 시 같은 위치에서 무음으로 이어간다. */
export function useReplayMusic(
  track: Track, running: boolean, start: string, onTime: (seconds: number) => void,
) {
  const replayLength = lengths[track];
  const unavailable = typeof Audio === "undefined";
  const [enabled, setEnabled] = useState(() => !unavailable && prefersMusic());
  const notify = useRef(onTime);
  const seconds = useRef(0);
  const player = useRef<HTMLAudioElement | null>(null);
  const anchor = useRef(0);
  const lastAdvance = useRef(0);
  useLayoutEffect(() => { notify.current = onTime; }, [onTime]);

  const toggle = useCallback(() => {
    if (unavailable) return;
    try { localStorage.setItem(preference, enabled ? "off" : "on"); }
    catch { /* 저장이 차단되어도 현재 회고에서는 변경한다. */ }
    setEnabled(!enabled);
  }, [enabled, unavailable]);

  // 장면 이동과 다시 보기에서는 다음 프레임까지 기다리지 않고 소리와 화면을 함께 옮긴다.
  const seek = useCallback((time: number) => {
    const position = Math.min(replayLength, Math.max(0, time));
    seconds.current = position;
    lastAdvance.current = performance.now();
    anchor.current = lastAdvance.current - position * 1000;
    if (player.current) player.current.currentTime = position;
    notify.current(position);
  }, [replayLength]);

  useLayoutEffect(() => {
    seconds.current = 0;
    notify.current(0);
  }, [start, track]);

  useLayoutEffect(() => {
    if (!enabled) return;
    const audio = new Audio(tracks[track]);
    player.current = audio;
    return () => {
      player.current = null;
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    };
  }, [track, enabled]);

  useLayoutEffect(() => {
    if (!running || document.hidden) return;
    const audio = player.current;
    let frame = 0;
    let disposed = false;
    lastAdvance.current = performance.now();
    anchor.current = lastAdvance.current - seconds.current * 1000;

    // 자동재생 정책이나 파일 오류로 막히면 현재 재생만 끈다. 사용자가 다시 눌러 재시도할 수 있다.
    function fallback() {
      if (!disposed) setEnabled(false);
    }

    function tick() {
      if (disposed) return;
      const now = performance.now();
      let time = (now - anchor.current) / 1000;
      if (audio) {
        time = audio.ended ? replayLength : Math.max(seconds.current, audio.currentTime);
        if (time > seconds.current) lastAdvance.current = now;
        if (now - lastAdvance.current > 2500) {
          fallback();
          return;
        }
        // 원곡의 여운을 유지하고 마지막 1초는 음량을 부드럽게 줄인다.
        audio.volume = Math.max(0, Math.min(1, replayLength - time));
      }
      seconds.current = Math.min(time, replayLength);
      notify.current(seconds.current);
      if (seconds.current < replayLength) frame = requestAnimationFrame(tick);
      else audio?.pause();
    }

    if (audio) {
      audio.addEventListener("error", fallback);
      try {
        audio.currentTime = seconds.current;
        audio.volume = Math.min(1, replayLength - seconds.current);
        void audio.play().catch(fallback);
      } catch { fallback(); }
    }
    frame = requestAnimationFrame(tick);
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      audio?.removeEventListener("error", fallback);
      audio?.pause();
    };
  }, [enabled, running, start, track, replayLength]);

  return { enabled, toggle, unavailable, seek };
}
