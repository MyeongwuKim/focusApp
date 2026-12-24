import { useEffect, useRef } from "react";
import { FiMinus, FiPlus } from "react-icons/fi";

type Props = {
  title: string;
  increase: boolean;
  disabled: boolean;
  step: (repeat: boolean) => boolean;
};

/** 짧은 탭과 키보드는 click으로 처리하고, 길게 누른 뒤의 click은 중복 적용하지 않는다. */
export function TimerStepButton({ title, increase, disabled, step }: Props) {
  const timer = useRef<number | undefined>(undefined);
  const held = useRef(false);
  const stop = () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  };
  useEffect(() => {
    window.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", stop);
    return () => {
      stop();
      window.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", stop);
    };
  }, []);

  return <button type="button" disabled={disabled} aria-label={title + (increase ? " 1분 늘리기" : " 1분 줄이기")}
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0) return;
      const button = event.currentTarget;
      button.setPointerCapture(event.pointerId);
      held.current = false;
      let delay = 185;
      function repeat() {
        const repeated = held.current;
        held.current = true;
        if (button.disabled || !step(repeated)) return stop();
        timer.current = window.setTimeout(repeat, delay);
        delay = Math.max(65, delay - 18);
      }
      stop();
      timer.current = window.setTimeout(repeat, 390);
    }}
    onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop}
    onPointerMove={event => {
      if (timer.current === undefined) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right ||
          event.clientY < rect.top || event.clientY > rect.bottom) {
        held.current = true;
        stop();
      }
    }}
    onClick={event => {
      if (!held.current || !event.detail) step(false);
      held.current = false;
    }}>
    {increase ? <FiPlus /> : <FiMinus />}
  </button>;
}
