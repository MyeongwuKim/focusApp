import { useLayoutEffect, useRef, useState } from "react";
import { animateFlowFlight } from "./flowFlight";
import "./loginFlow.css";

const examples = [
  { intro: "집에 가서 ", phrases: ["밥 먹고", "책 읽다가", "자야지"], titles: ["밥 먹기", "책 읽기", "잠자기"] },
  { intro: "아침에 ", phrases: ["물 마시고", "산책하고", "장 봐야지"], titles: ["물 마시기", "산책하기", "장 보기"] },
];

function letters(text: string) {
  return Array.from(text, (char, i) => <span className="login-flow-char" key={i}>{char}</span>);
}

/** 정적인 행을 먼저 배치해 로그인 버튼과 독립된 좌표 안에서만 원문을 이동한다. */
function playExample(body: HTMLElement) {
  const all = (name: string) => Array.from(body.querySelectorAll<HTMLElement>(".login-flow-" + name));
  const animations: Animation[] = [];
  const animate = (element: HTMLElement, frames: Keyframe[], delay: number, duration: number) =>
    animations.push(element.animate(frames, { delay, duration, fill: "both", easing: "ease-out" }));

  body.dataset.playing = "";
  const titles = all("title");
  const checks = all("check");
  const flights = all("phrase").map((source, i) => {
    const from = source.getBoundingClientRect();
    const to = titles[i].getBoundingClientRect();
    return { source, target: titles[i], checkbox: checks[i], dx: to.left - from.left, dy: to.top - from.top };
  });
  all("char").forEach((char, i) => animate(char, [{ opacity: 0 }, { opacity: 1 }], i * 86, 100));
  all("context").forEach(el => animate(el, [
    { opacity: 1, filter: "blur(0px)" }, { opacity: 0, filter: "blur(4px)" },
  ], 3110, 330));
  flights.forEach((flight, i) => {
    animate(flight.source, [
      { backgroundColor: "transparent", color: "var(--daylo-text)" },
      { backgroundColor: "var(--daylo-accent)", color: "var(--daylo-primary-ink)" },
    ], 2060 + i * 270, 260);
    animations.push(...animateFlowFlight({
      ...flight, clone: flight.source, delay: 3490 + i * 145, duration: 800,
    }));
  });
  all("divider").forEach(el => animate(el, [{ opacity: 0 }, { opacity: 1 }], 4330, 380));
  animate(body, [{ opacity: 1 }, { opacity: 0 }], 7440, 530);

  return () => {
    animations.forEach(animation => animation.cancel());
    delete body.dataset.playing;
  };
}

/** 로그인용 로컬 예시. 화면이 비활성화되면 완성된 체크리스트만 남긴다. */
export function LoginFlow({ paused }: { paused: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [nativeActive, setNativeActive] = useState(true);
  const [index, setIndex] = useState(0);
  const { intro, phrases, titles } = examples[index];

  // 인증을 기다리는 동안에도 백그라운드 전환을 놓치지 않도록 별도로 구독한다.
  useLayoutEffect(() => {
    function onAppState(event: Event) {
      const { detail } = event as CustomEvent<{
        type?: string;
        payload?: { isActive?: boolean; state?: string };
      }>;
      if (detail?.type !== "RN_APP_STATE_CHANGED") return;
      const { isActive, state } = detail.payload ?? {};
      if (typeof isActive === "boolean") setNativeActive(isActive);
      else if (state) setNativeActive(state === "active");
    }
    window.addEventListener("focus-hybrid-native-bridge", onAppState);
    return () => window.removeEventListener("focus-hybrid-native-bridge", onAppState);
  }, []);

  useLayoutEffect(() => {
    const body = ref.current;
    if (!body || !nativeActive || paused || !body.animate || !window.matchMedia) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let stop: (() => void) | undefined;
    function reset() {
      stop?.();
      stop = undefined;
    }
    function sync() {
      reset();
      if (!body || document.hidden || motion.matches) return;
      const cancel = playExample(body);
      const timer = window.setTimeout(() => setIndex(i => (i + 1) % examples.length), 8000);
      stop = () => {
        window.clearTimeout(timer);
        cancel();
      };
    }
    sync();
    motion.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("pagehide", reset);
    window.addEventListener("pageshow", sync);
    return () => {
      reset();
      motion.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("pagehide", reset);
      window.removeEventListener("pageshow", sync);
    };
  }, [nativeActive, paused, index]);

  return (
    <div className="login-flow" role="img" aria-label="생각을 할 일 목록으로 정리하는 예시">
      <div className="login-flow-page" aria-hidden="true">
        <div className="login-flow-heading"><span>01</span><span>0/3</span></div>
        <div className="login-flow-body" ref={ref}>
          <div className="login-flow-source">
            <span className="login-flow-context">{letters(intro)}</span>
            <span className="login-flow-phrase">{letters(phrases[0])}</span>{" "}<br />
            <span className="login-flow-phrase">{letters(phrases[1])}</span>{" "}
            <span className="login-flow-phrase">{letters(phrases[2])}</span>
            <span className="login-flow-context">{letters(".")}</span>
          </div>
          {titles.map((title, i) => (
            <div className="login-flow-row" key={title}>
              <span className="login-flow-check" />
              <span className="login-flow-title">{title}</span>
              {i < titles.length - 1 && <span className="login-flow-divider" />}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
