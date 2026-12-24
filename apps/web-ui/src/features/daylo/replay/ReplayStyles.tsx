import type { ReplayTheme } from "./replayScore";
import { themes, type Edition } from "./story";
import "./replayStyles.css";

const names = { pulse: "Pulse", archive: "Archive", rewind: "Rewind", kinetic: "Kinetic", editorial: "Editorial", swiss: "Swiss", midnight: "Midnight" };

/** 표지에서만 스타일을 선택한다. 추천 표시는 다른 스타일을 고른 뒤에도 원래 위치에 남는다. */
export function ReplayStyles({ theme, recommended, start, onChoose }: {
  theme: ReplayTheme;
  recommended: Edition;
  start: string;
  onChoose: (theme: ReplayTheme) => void;
}) {
  return <div className="rp-styles" role="group" aria-label="리플레이 스타일">
    {[recommended, ...themes].map(style => <button type="button" key={style} aria-pressed={theme === style}
      aria-description={recommended === style ? "이 기간의 추천 스타일" : undefined}
      onClick={() => onChoose(style)}>
      <span className="rp-album" data-style={style} aria-hidden="true">
        {style === "pulse" && <b>PULSE</b>}
        {style === "archive" && <b>Archive</b>}
        {style === "rewind" && <b>{start.slice(0, 4)}</b>}
        {style === "kinetic" && <b>Replay<br />Replay<br />Replay</b>}
        {style === "editorial" && <b>Replay</b>}
        {style === "swiss" && <b>{start.slice(5, 7)}</b>}
        {style === "midnight" && <b>00<br />24</b>}
      </span>
      <span>{names[style]}</span>
      {style === recommended && <span className="rp-recommended" aria-hidden="true">추천</span>}
    </button>)}
  </div>;
}
