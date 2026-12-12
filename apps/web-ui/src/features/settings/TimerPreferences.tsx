import { FiMinus, FiPlus } from "react-icons/fi";
import { useState } from "react";
import { MAX_MINUTES, setTimerDefault, useTimerPreferences } from "./timerDefaults";
import "./timerPreferences.css";


const timers = [
  { key: "focus", title: "집중", presets: [15, 25, 45, 60] },
  { key: "rest", title: "휴식", presets: [5, 10, 15, 25] },
] as const;

/** 개별 목표가 없는 할 일과 새 휴식에 제안할 시간을 분 단위로 정한다. */
export function TimerPreferences() {
  const values = useTimerPreferences();
  const [failed, setFailed] = useState(false);
  return <>
    {timers.map(({ key, title, presets }) => {
      const minutes = values[key];
      const choose = (value: number | null) => setFailed(!setTimerDefault(key, value));
      return <div key={key} className="pref-timer">
        <h2 className="pref-label" id={key + "-time"}>{title} 시간</h2>
        <section className="pref-group" aria-labelledby={key + "-time"}>
          <div className="pref-block">
            <div className="timer-stepper">
              <button aria-label={title + " 1분 줄이기"} disabled={!minutes || minutes <= 1}
                onClick={() => minutes && choose(minutes - 1)}><FiMinus /></button>
              <output aria-label={title + " 시간"}>
                {minutes ? <><strong className="pref-number">{minutes}</strong>분</> : "미설정"}
              </output>
              <button aria-label={title + " 1분 늘리기"} disabled={minutes === MAX_MINUTES}
                onClick={() => choose((minutes ?? 0) + 1)}><FiPlus /></button>
            </div>
            <div className="timer-presets">
              <button aria-label={title + " 기본값 해제"} aria-pressed={minutes === null} onClick={() => choose(null)}>없음</button>
              {presets.map(n => <button key={n} aria-label={title + " " + n + "분"} aria-pressed={minutes === n}
                onClick={() => choose(n)}><span className="pref-number">{n}</span>분</button>)}
            </div>
          </div>
        </section>
      </div>;
    })}
    <p className="timer-note">이 기기에서 목표가 없는 할 일의 집중 시간을 정하거나 휴식을 시작할 때 먼저 제안해요.</p>
    {failed && <p role="alert">시간을 저장하지 못했어요. 다시 시도해 주세요.</p>}
  </>;
}
