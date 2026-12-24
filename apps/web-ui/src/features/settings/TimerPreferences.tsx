import { useState } from "react";
import { MAX_MINUTES, readTimerDefaults, setTimerDefault, useTimerPreferences } from "./timerDefaults";
import { requestDayloHaptic } from "../../utils/nativeBridge";
import { TimerStepButton } from "./TimerStepButton";
import { useTimerMotion } from "./useTimerMotion";
import "./timerPreferences.css";

const timers = [
  { key: "focus", title: "집중", presets: [15, 25, 45, 60] },
  { key: "rest", title: "휴식", presets: [5, 10, 15, 25] },
] as const;

function TimerControl({ timer, minutes, onFailure }: {
  timer: typeof timers[number];
  minutes: number | null;
  onFailure: (failed: boolean) => void;
}) {
  const { key, title, presets } = timer;
  const options: (number | null)[] = [null, ...presets];
  const { root, layer, fromPresetRef } = useTimerMotion(minutes, options.indexOf(minutes), key === "rest");

  function choose(value: number | null, preset: boolean, repeat = false) {
    fromPresetRef.current = preset;
    const saved = setTimerDefault(key, value);
    onFailure(!saved);
    if (saved && !repeat && (!preset || minutes !== value)) requestDayloHaptic("selection");
    return saved;
  }

  // 길게 누르는 동안에도 처음 누른 시점이 아닌 직전 저장값에서 한 분씩 이동한다.
  function step(delta: number, repeat: boolean) {
    const next = (readTimerDefaults()[key] ?? 0) + delta;
    return next >= 1 && next <= MAX_MINUTES && choose(next, false, repeat);
  }

  return <div className="pref-timer">
    <h2 className="pref-label" id={key + "-time"}>{title} 시간</h2>
    <section className="pref-group" aria-labelledby={key + "-time"}>
      <div className="pref-block" ref={root}>
        <div className="timer-stepper">
          <TimerStepButton title={title} increase={false} disabled={!minutes || minutes <= 1}
            step={repeat => step(-1, repeat)} />
          <output aria-label={title + " 시간"}>
            {minutes ? <><strong className="pref-number">
              <span className="timer-reels" ref={layer} aria-hidden="true" />
              <span>{minutes}</span>
            </strong>분</> : "미설정"}
          </output>
          <TimerStepButton title={title} increase disabled={minutes === MAX_MINUTES}
            step={repeat => step(1, repeat)} />
        </div>
        <div className="timer-presets">
          {options.map(n => <button key={n ?? "none"} aria-label={title + (n ? " " + n + "분" : " 기본값 해제")}
            aria-pressed={minutes === n} onClick={() => choose(n, true)}>
            {minutes === n && <span className="timer-pill" aria-hidden="true" />}
            {n ? <><span className="pref-number">{n}</span>분</> : "없음"}
          </button>)}
        </div>
      </div>
    </section>
  </div>;
}

/** 개별 목표가 없는 할 일과 새 휴식에 제안할 시간을 분 단위로 정한다. */
export function TimerPreferences() {
  const values = useTimerPreferences();
  const [failed, setFailed] = useState(false);
  return <>
    {timers.map(timer => <TimerControl key={timer.key} timer={timer} minutes={values[timer.key]} onFailure={setFailed} />)}
    <p className="timer-note">이 기기에서 목표가 없는 할 일의 집중 시간을 정하거나 휴식을 시작할 때 먼저 제안해요.</p>
    {failed && <p role="alert">시간을 저장하지 못했어요. 다시 시도해 주세요.</p>}
  </>;
}
