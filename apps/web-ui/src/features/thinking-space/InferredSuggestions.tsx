import { FiCheck } from "react-icons/fi";
import type { ThoughtChoice, ThoughtResult } from "../../api/thoughtApi";
import { planLabel } from "./thoughtPlanning";

type Props = {
  results: ThoughtResult[];
  choices: (ThoughtChoice | null)[];
  active: number | null;
  disabled: boolean;
  onOpen: (index: number, trigger: HTMLButtonElement) => void;
};

/** 원문 구절과 같은 인덱스로 배치 메뉴를 열고, 사용자가 제외한 추천도 다시 선택할 수 있게 둔다. */
export function InferredSuggestions({results, choices, active, disabled, onOpen}: Props) {
  const suggestions = results.map((result, index) => ({ result, index }))
    .filter(({result}) => result.classification === "inferred" && result.status === "proposed");
  if (!suggestions.length) return null;

  return <section className="daylo-inferred" aria-labelledby="daylo-inferred-heading">
    <h2 id="daylo-inferred-heading">이런 할 일도 있을까요?</h2>
    <div className="daylo-inferred-list">
      {suggestions.map(({result, index}) => {
        const choice = choices[index];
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
      })}
    </div>
  </section>;
}
