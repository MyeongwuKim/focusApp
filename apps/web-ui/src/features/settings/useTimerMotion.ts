import { useLayoutEffect, useRef } from "react";

const spring = "cubic-bezier(.22,.88,.33,1.35)";
const glide = "cubic-bezier(.44,0,.18,1)";

/** 각 자리의 중간 숫자는 화면에만 그려 저장값과 스크린 리더에는 최종 시간만 전달한다. */
function roll(layer: HTMLElement, from: number, to: number, duration: number, soft: boolean) {
  const steps = Math.min(6, Math.abs(to - from));
  const digits = String(Math.max(from, to)).length;
  const frames = Array.from({ length: steps + 1 }, (_, i) =>
    String(Math.round(from + (to - from) * i / steps)).padStart(digits, "\u00a0"));
  if (to < from) frames.reverse();
  const animations: Animation[] = [];
  for (let i = 0; i < digits; i++) {
    const reel = document.createElement("span");
    const column = frames.map(frame => frame[i]);
    const moving = column.some(digit => digit !== column[0]);
    reel.textContent = moving ? column.join("\n") : column[0];
    layer.append(reel);
    if (!moving) continue;
    const positions = ["translateY(0)", `translateY(-${steps * 100}%)`];
    if (to < from) positions.reverse();
    animations.push(reel.animate({ transform: positions }, {
      duration, easing: steps > 1 || soft ? glide : spring, fill: "both",
    }));
  }
  const clear = () => layer.replaceChildren();
  animations[0].onfinish = clear;
  return () => {
    animations.forEach(animation => animation.cancel());
    clear();
  };
}

/** 값 변경마다 이전 모션을 정리하고, 선택 배경과 숫자에 같은 재생 시간을 적용한다. */
export function useTimerMotion(minutes: number | null, index: number, soft: boolean) {
  const root = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLSpanElement>(null);
  const fromPresetRef = useRef(false);
  const last = useRef({ minutes, index });
  useLayoutEffect(() => {
    const old = last.current;
    last.current = { minutes, index };
    const block = root.current!;
    if (old.minutes === minutes || !block.animate || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const delta = (minutes ?? 0) - (old.minutes ?? 0);
    const jump = fromPresetRef.current || Math.abs(delta) > 1 || minutes === null;
    const duration = jump ? (soft ? 610 : 455) : (soft ? 260 : 185);
    const animations: Animation[] = [];
    const output = block.querySelector("output")!;
    const clear = old.minutes && minutes && layer.current
      ? roll(layer.current, old.minutes, minutes, duration, soft) : undefined;
    if (jump || !clear) {
      animations.push(output.animate([
        { transform: clear ? "scale(1)" : "scale(.82)" },
        { transform: "scale(1.07)", offset: .78 },
        { transform: "scale(1)" },
      ], { duration, easing: "ease-out" }));
    }
    const buttons = block.querySelectorAll<HTMLElement>(".timer-presets button");
    const pill = block.querySelector<HTMLElement>(".timer-pill");
    if (pill) {
      const distance = old.index < 0 ? 0 : buttons[old.index].offsetLeft - buttons[index].offsetLeft;
      const stretch = 1 + .48 * Math.abs(distance) / (pill.offsetWidth || 1);
      animations.push(pill.animate(distance ? [
        { transform: `translateX(${distance}px)` },
        { transform: `translateX(${distance / 2}px) scale(${stretch},.86)`, offset: .45 },
        { transform: "scale(.97,1.06)", offset: .85 },
        { transform: "none" },
      ] : [{ transform: "scale(.65)" }, { transform: "none" }], { duration, easing: distance ? glide : spring }));
    }
    if (!jump) {
      const button = block.querySelectorAll("button")[delta > 0 ? 1 : 0];
      const timing = { duration: soft ? 420 : 290, easing: spring };
      animations.push(button.animate({ transform: ["scale(.84)", "scale(1)"] }, timing),
        button.querySelector("svg")!.animate({ transform: [delta > 0 ? "rotate(-90deg)" : "scaleX(1.6)", "none"] }, timing));
    }
    return () => {
      clear?.();
      animations.forEach(animation => animation.cancel());
    };
  }, [minutes, index, soft]);
  return { root, layer, fromPresetRef };
}
