import { FiCheck } from "react-icons/fi";
import { LuHistory, LuSparkles } from "react-icons/lu";
import type { ThoughtChoice, ThoughtResult } from "../../api/thoughtApi";
import { planLabel } from "./thoughtPlanning";

type Props = {
  results: ThoughtResult[];
  choices: (ThoughtChoice | null)[];
  active: number | null;
  disabled: boolean;
  onOpen: (index: number, trigger: HTMLButtonElement) => void;
};

/** 두 추천 목록에서 같은 배치 메뉴를 열고 사용자가 제외한 추천도 다시 선택할 수 있게 둔다. */
export function InferredSuggestions({results, choices, active, disabled, onOpen}: Props) {
  const suggestions = results.map((result, index) => ({ result, index }))
    .filter(({result}) => result.classification === "inferred" && result.status === "proposed");
  if (!suggestions.length) return null;

  // 기록 추천은 원문 구간을 갖지 않는다. 표시 순서만 바꾸고 확정에 쓰는 인덱스는 유지한다.
  const history = suggestions.filter(({result}) => result.historyDateKey);
  const inferred = suggestions.filter(({result}) => !result.historyDateKey);
  const date = history[0]?.result.historyDateKey;

  function rows(items: typeof suggestions) {
    return items.map(({result, index}) => {
      const choice = choices[index] ?? null;
      const selected = choice !== null && choice !== "exclude";
      const label = planLabel(choice);
      return <button type="button" key={index} disabled={disabled}
        data-suggestion-index={index} data-selected={selected} aria-expanded={index === active}
        aria-label={`${result.title}, 현재 ${label || "선택 안 함"}. 날짜 또는 보관 방법 선택`}
        onClick={event => onOpen(index, event.currentTarget)}>
        <span className="daylo-inferred-circle" aria-hidden="true">{selected && <FiCheck size={15} />}</span>
        <span>{result.title}</span>
        {label && <span className="daylo-inferred-plan">{label}</span>}
      </button>;
    });
  }

  return <div className="daylo-inferred-list">
    {date && <section className="daylo-inferred" aria-labelledby="daylo-history-heading">
      <h2 id="daylo-history-heading"><LuHistory aria-hidden />지난번에는 이것도 했어요</h2>
      <p><time dateTime={date}>{date.replaceAll("-", ".")}</time> 완료 기록에서 찾았어요.</p>
      {rows(history)}
    </section>}
    {inferred.length > 0 && <section className="daylo-inferred" aria-labelledby="daylo-inferred-heading">
      <h2 id="daylo-inferred-heading"><LuSparkles aria-hidden />이렇게 정리해 봤어요</h2>
      {rows(inferred)}
    </section>}
  </div>;
}
