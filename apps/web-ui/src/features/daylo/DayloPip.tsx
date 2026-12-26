import pip from "../../../../mobile/assets/images/pip.json";

export type PipExpression = "idle" | "thinking" | "focus" | "wink" | "happy";

/** 두 장의 메모지는 고정하고 눈의 위치와 모양으로만 상태를 표현한다. */
function Expression({ value }: { value: PipExpression }) {
  const [left, right] = pip.eyes;
  switch (value) {
    case "thinking":
      return <>
        <ellipse {...left} cx={178} cy={237} ry={36} />
        <ellipse {...right} cx={273} cy={237} ry={36} />
      </>;
    case "focus":
      return <>
        <rect x="165" y="249" width="71" height="34" rx="17" />
        <rect x="267" y="249" width="71" height="34" rx="17" />
      </>;
    case "wink":
      return <>
        <ellipse {...left} cx={185} />
        <path d="M250 263l29 30 55-62" fill="none" stroke="currentColor" strokeWidth="32" strokeLinecap="round" strokeLinejoin="round" />
      </>;
    case "happy":
      return <path d="M160 284c10-48 52-48 62 0m57 0c10-48 52-48 62 0"
        stroke="currentColor" strokeWidth="31" strokeLinecap="round" fill="none" />;
    default:
      return <><ellipse {...left} /><ellipse {...right} /></>;
  }
}

/** 홈 Pop, 스타일 미리보기, 정리 중 버튼은 네이티브 앱 아이콘과 같은 원화를 쓴다. */
export function DayloPip({ expression = "idle", toggle = false, className }: {
  expression?: PipExpression;
  toggle?: boolean;
  className?: string;
}) {
  return (
    <svg className={className} viewBox={pip.viewBox} fill="currentColor" aria-hidden="true" focusable="false">
      <g className="pip-fold">
        <g className="pip-face" data-expression={expression} fill={`var(--pip-paper, ${pip.face})`}>
          <rect {...pip.backPage} fill={`var(--pip-back, ${pip.back})`} />
          <rect {...pip.frontPage} stroke="var(--daylo-primary)" strokeWidth={pip.gap} />
          {pip.sparks.map(spark => <path key={spark.d} {...spark} />)}
          <g transform={pip.eyesTransform} color={`var(--pip-ink, ${pip.ink})`} fill="currentColor">
            <Expression value={expression} />
          </g>
        </g>
        {toggle && <g className="pip-cross">
          <rect x="98" y="239" width="316" height="34" rx="17" />
          <rect className="pip-stem" x="239" y="98" width="34" height="316" rx="17" />
        </g>}
      </g>
    </svg>
  );
}
