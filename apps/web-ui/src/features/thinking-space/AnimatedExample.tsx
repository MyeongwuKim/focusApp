import { useEffect, useState } from "react";
import { DayloPip } from "../daylo/DayloPip";
import "./animatedExample.css";

const examples = [
  "집에 가서 밥 먹고, 빨래하고 책 읽어야겠다.",
  "내일 운동도 하고 포트폴리오도 수정해야지.",
  "커피 한 잔 마시고 오늘 할 일을 정리하자.",
];
const fadeMs = 220;

/** 입력값과 분리된 예시를 표시하며 시트가 닫히거나 편집이 시작되면 예약된 단계를 버린다. */
export function AnimatedExample() {
  const [media] = useState(() => window.matchMedia?.("(prefers-reduced-motion: reduce)"));
  const [reduced, setReduced] = useState(media?.matches ?? true);

  useEffect(() => {
    if (!media) return;
    const update = () => setReduced(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [media]);

  return <>
    <DayloPip className="daylo-waiting-pip" />
    {reduced
      ? <div className="daylo-type-example" aria-hidden="true">{examples[0]}</div>
      : <TypingExample />}
  </>;
}

function TypingExample() {
  const [text, setText] = useState(examples[0][0]);
  const [fading, setFading] = useState(false);

  useEffect(() => {
    let sentence = 0;
    let count = 1;
    let timer: number;

    function advance() {
      const line = examples[sentence];
      count += 1;
      setText(line.slice(0, count));
      if (count < line.length) {
        timer = window.setTimeout(advance, line[count - 1] === " " ? 65 : 76);
        return;
      }
      timer = window.setTimeout(() => {
        setFading(true);
        timer = window.setTimeout(() => {
          setFading(false);
          sentence = (sentence + 1) % examples.length;
          count = 0;
          advance();
        }, fadeMs);
      }, 2400);
    }

    timer = window.setTimeout(advance, 76);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div aria-hidden="true" className="daylo-type-example" data-typing="" data-fading={fading || undefined}
      style={{ animationDuration: fadeMs + "ms" }}>
      {text}
    </div>
  );
}
