import { useState } from "react";
import { FiArrowRight } from "react-icons/fi";
import type { ActivityRecapFragment, CarryTodosInput } from "../../graphql/generated";
import { shiftDateKey } from "../calendar/utils/date";

type Props = {
  scope: string;
  dateKey: string;
  today: boolean;
  reflection: NonNullable<ActivityRecapFragment["reflection"]>;
  disabled: boolean;
  onAdd: (selection: Pick<CarryTodosInput, "thoughtSuggestionId" | "targetDateKey" | "todoIds">) => void;
};

function shortDate(dateKey: string, reference: string) {
  return dateKey.slice(dateKey.slice(0, 4) === reference.slice(0, 4) ? 5 : 0).replaceAll("-", ".");
}

/** 회고 날짜에서 하루 뒤에만 첫 행동을 추가하고 인용은 원래 작성한 날짜로 표시한다. */
export function ThoughtSuggestion({ scope, dateKey, today, reflection, disabled, onAdd }: Props) {
  // 세션에는 계정별 제안 ID와 숨김 여부만 남긴다. 원문과 제목은 회고에서만 읽는다.
  const skipKey = "daylo:skip:" + JSON.stringify([scope, reflection.id]);
  const [skipped, setSkipped] = useState(() => {
    try { return sessionStorage.getItem(skipKey) === "1"; } catch { return false; }
  });
  function skip() {
    setSkipped(true);
    try { sessionStorage.setItem(skipKey, "1"); } catch { /* 저장소를 사용할 수 없어도 현재 화면에서는 숨긴다. */ }
  }
  if (skipped) return null;
  const targetDateKey = shiftDateKey(dateKey, 1);
  return <section className="next-suggestion thought-suggestion">
    <h3>지난 생각에서</h3>
    <blockquote>
      <p>“{reflection.sourceText}”</p>
      <footer>
        <time dateTime={reflection.dateKey}>{shortDate(reflection.dateKey, dateKey)}</time>에 쓴 생각
        {reflection.days > 1 && <span> · 지난 30일 중 {reflection.days}일에 기록</span>}
      </footer>
    </blockquote>
    <p>{reflection.title}</p>
    <div className="thought-actions">
      <button className="daylo-text-button" disabled={disabled}
        onClick={() => onAdd({ thoughtSuggestionId: reflection.id, targetDateKey, todoIds: [] })}>
        {today ? "내일" : shortDate(targetDateKey, dateKey)}에 추가 <FiArrowRight aria-hidden="true" />
      </button>
      <button className="daylo-text-button thought-skip" disabled={disabled} onClick={skip}>이번엔 건너뛰기</button>
    </div>
  </section>;
}
