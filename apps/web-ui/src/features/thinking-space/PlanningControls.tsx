import { useLayoutEffect, useRef } from "react";
import type { ThoughtChoice } from "../../api/thoughtApi";
import { formatDateKey } from "../../utils/holidays";
import { isPlanDate } from "./thoughtPlanning";

type Props = {
  choice: ThoughtChoice | null;
  onSelect: (choice: ThoughtChoice) => void;
};

/** 원문 구절을 선택한 동안만 시트 안에서 날짜와 보관 방법을 바꾼다. */
export function PlanningControls({choice, onSelect}: Props) {
  const today = formatDateKey(new Date());
  const first = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { first.current?.focus({ preventScroll: true }); }, []);
  return <div role="group" aria-label="할 일 배치" className="daylo-thought-destinations">
    <button ref={first} type="button" aria-pressed={choice === today}
      onClick={() => { if (isPlanDate(today)) onSelect(today); }}>오늘</button>
    <label data-selected={isPlanDate(choice) && choice !== today}>
      날짜 지정
      <input type="date" aria-label="날짜 지정" min="0001-01-01" max="9999-12-31"
        defaultValue={isPlanDate(choice) ? choice : ""}
        onChange={event => {
          const date = event.currentTarget.value;
          if (isPlanDate(date)) onSelect(date);
        }} />
    </label>
    <button type="button" aria-pressed={choice === "later"} onClick={() => onSelect("later")}>나중에</button>
    <button type="button" aria-pressed={choice === "exclude"} onClick={() => onSelect("exclude")}>제외</button>
  </div>;
}
