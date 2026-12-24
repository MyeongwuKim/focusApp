import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { lengths, type Track } from "./replayScore";
import type { timelineFor } from "./story";
import { useReplayMusic } from "./useReplayMusic";

/** 소리와 화면은 같은 초 단위를 쓴다. 매 프레임에는 진행률과 현재 장면의 모션만 갱신한다. */
export function useReplayTimeline(track: Track, key: string, cues: ReturnType<typeof timelineFor>, ready: boolean, paused: boolean) {
  const replayLength = lengths[track];
  const [index, setIndex] = useState(0);
  const [finished, setFinished] = useState(false);
  const current = Math.min(index, cues.length - 1);
  const { at, chapter } = cues[current];
  const end = cues[current + 1]?.at ?? replayLength;
  const live = useRef<HTMLDivElement>(null);
  const progress = useRef<HTMLSpanElement>(null);
  const animations = useRef<Animation[]>([]);
  const position = useRef(0);
  const running = ready && !paused && !finished;

  const paint = useCallback((seconds: number) => {
    if (progress.current) {
      const fraction = Math.max(0, Math.min(1, (seconds - at) / (end - at)));
      progress.current.style.transform = "scaleX(" + fraction + ")";
    }
    if (live.current) live.current.dataset.time = String(Math.round(seconds * 1000));
    for (const animation of animations.current) animation.currentTime = Math.max(0, seconds - at) * 1000;
  }, [at, end]);

  function sync(seconds: number) {
    position.current = seconds;
    let next = 0;
    while (next + 1 < cues.length && seconds >= cues[next + 1].at) next++;
    if (next !== current) setIndex(next);
    else paint(seconds);
    if (seconds >= replayLength) setFinished(true);
  }
  const music = useReplayMusic(track, running, key, sync);

  // CSS 모션은 별도 시계로 진행하지 않는다. 프레임이 건너뛰어도 음원 위치로 바로 복구한다.
  useLayoutEffect(() => {
    const stage = ready ? live.current : null;
    animations.current = stage?.getAnimations?.({ subtree: true }) ?? [];
    for (const animation of animations.current) animation.pause();
    paint(position.current);
  }, [key, chapter, ready, paint]);

  function seek(i: number) {
    const next = Math.max(0, Math.min(i, cues.length - 1));
    const seconds = cues[next].at;
    position.current = seconds;
    setFinished(paused && next === cues.length - 1);
    setIndex(next);
    music.seek(seconds);
    if (next === current) paint(seconds);
  }

  return { current, finished, chapter, music, running, live, progress, seek };
}
