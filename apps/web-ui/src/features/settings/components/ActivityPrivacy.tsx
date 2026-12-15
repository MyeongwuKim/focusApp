import { setActivityTitles, useActivityPreference, useHomeWidgetPreference } from "../activityPreference";
import "./settings-notifications.css";

/** 잠금화면과 위젯을 구분하는 기기별 제목 표시 설정이다. */
export function ActivityPrivacy() {
  const { available, showTitles } = useActivityPreference();
  const widget = useHomeWidgetPreference();
  if (!available) return null;
  return <>
    <h2 className="pref-label">{widget.available ? "잠금화면 및 홈 화면" : "페이지 실행 및 집중"}</h2>
    <section className="pref-group">
      <button type="button" className="pref-row notification-switch" role="switch"
        aria-checked={showTitles} onClick={() => setActivityTitles(!showTitles)}>
        잠금화면에 할 일 제목 표시
        <span aria-hidden="true" />
      </button>
      {widget.available && (
        <button type="button" className="pref-row notification-switch" role="switch"
          aria-checked={widget.showTitles} onClick={() => setActivityTitles(!widget.showTitles, "widget")}>
          홈 화면 위젯에 할 일 제목 표시
          <span aria-hidden="true" />
        </button>
      )}
    </section>
  </>;
}
