import { useState } from "react";
import { setInsights, useInsightsConsent } from "./preference";

/** 기록 활용의 동의 범위와 철회 경로를 설정과 추천 화면에서 같은 문구로 안내한다. */
export function InsightsConsent({ setting = false }: { setting?: boolean }) {
  const consent = useInsightsConsent();
  const [error, setError] = useState(false);
  const description = "이 기기에서 최근 8주간의 할 일 제목과 완료·집중·이월 기록으로 시간대와 다음 행동을 추천해요. 이 분석에 쓰는 기록은 OpenAI에 보내지 않아요.";
  const failed = error && <p role="alert">설정을 저장하지 못했어요. 다시 시도해 주세요.</p>;
  if (setting) return <>
    <h2 className="pref-label">집중과 주간 회고</h2>
    <section className="pref-group">
      <button type="button" className="pref-row notification-switch" role="switch"
        aria-checked={!!consent} aria-describedby="insight-policy" onClick={() => setError(!setInsights(!consent))}>
        활동 기록으로 맞춤 제안 받기<span aria-hidden />
      </button>
      <div className="pref-block"><p id="insight-policy">{description}</p>{failed}</div>
    </section>
  </>;
  return <div className="next-consent">
    <p>{description} 설정에서 언제든 끌 수 있어요.</p>
    <button type="button" className="daylo-text-button" onClick={() => setError(!setInsights(true))}>맞춤 제안 켜기</button>
    {failed}
  </div>;
}
