import { DayloPetals } from "../daylo/DayloPetals";
import { useState } from "react";
import { FiCheck } from "react-icons/fi";
import { setDayloStyle, useDayloStyle } from "../daylo/styleStore";
import { styleNames } from "./menu";
import "./stylePicker.css";

const modes = { light: "라이트", dark: "다크", system: "시스템" } as const;
const captions = {
  original: "Electric Iris",
  studio: "선명한 모노톤",
  soft: "부드러운 곡선",
  folio: "따뜻한 종이 질감",
} as const;

type Preset = keyof typeof styleNames;
type Mode = keyof typeof modes;

/** 같은 날짜와 예시 목록으로 네 가지 스타일을 비교한다. 실제 기록이나 홈 제스처는 연결하지 않는다. */
function HomePreview({ preset, scheme }: { preset: Preset; scheme: "light" | "dark" }) {
  return (
    <span className="style-mini" data-preset={preset} data-scheme={scheme} aria-hidden="true">
      <span className="style-mini-head">
        <span><b>12.12</b>토요일 · 오늘</span>
        <span className="style-mini-progress">2/3<i /></span>
      </span>
      <span className="style-mini-stack">
        <span className="style-mini-page">
          <span className="style-mini-number"><b>01</b>2/3</span>
          {["아침 산책", "책 읽기", "저녁 운동"].map((title, i) => (
            <span className="style-mini-task" key={title}>
              <span>{i < 2 && <FiCheck />}</span>{title}
            </span>
          ))}
          <span className="style-mini-pop">
            <svg viewBox="0 0 36 36" fill="currentColor">
              <DayloPetals />
            </svg>
          </span>
        </span>
      </span>
      <span className="style-mini-dots" />
    </span>
  );
}

/** 화면 밝기와 프리셋은 독립적으로 변경하고, 선택 상태는 앱 전체와 같은 저장소에서 읽는다. */
export function StylePicker() {
  const { preset, mode, resolved } = useDayloStyle();
  const [failed, setFailed] = useState(false);
  function choose(change: { preset: Preset } | { mode: Mode }) {
    setFailed(!setDayloStyle(change));
  }

  return (
    <div className="style-picker">
      <h2 className="pref-label">화면 모드</h2>
      <div className="style-modes" role="group" aria-label="화면 모드">
        {(Object.keys(modes) as Mode[]).map(key => (
          <button type="button" key={key} aria-pressed={mode === key} onClick={() => choose({ mode: key })}>
            {modes[key]}
          </button>
        ))}
      </div>
      <h2 className="pref-label">스타일 프리셋</h2>
      {failed && <p role="alert">이 기기에 설정을 저장하지 못했어요.</p>}
      <div className="style-gallery" role="group" aria-label="스타일 프리셋">
        {(Object.keys(styleNames) as Preset[]).map(key => (
          <button type="button" key={key} aria-pressed={preset === key} aria-label={styleNames[key]}
            onClick={() => choose({ preset: key })}>
            <HomePreview preset={key} scheme={resolved} />
            <span className="style-caption">
              <strong>{styleNames[key]}</strong>
              {preset === key && <FiCheck aria-hidden="true" />}
              <span>{captions[key]}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
