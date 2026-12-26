import { useLayoutEffect, useRef } from "react";
import { FiMoreHorizontal, FiX } from "react-icons/fi";
import type { ThoughtChoice } from "../../api/thoughtApi";
import { formatDateKey } from "../../utils/holidays";
import { isPlanDate, planLabel } from "./thoughtPlanning";
import type { ThoughtDraft } from "./thoughtDraft";

/** 시트를 열어 둔 채 자정이 지나도 누른 시점의 기기 날짜를 사용한다. */
function chooseRelativeDay(offset: number, onSelect: (choice: ThoughtChoice) => void) {
  const now = new Date();
  now.setDate(now.getDate() + offset);
  const date = formatDateKey(now);
  if (isPlanDate(date)) onSelect(date);
}

type Props = {
  choice: ThoughtChoice | null;
  onSelect: (choice: ThoughtChoice) => void;
  onCloseBulk?: () => void;
};

/** 구절별 배치와 같은 위치에 일괄 배치를 열고, 일괄 제외 대신 닫기를 제공한다. */
export function PlanningControls({choice, onSelect, onCloseBulk}: Props) {
  const today = formatDateKey(new Date());
  const first = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { first.current?.focus({ preventScroll: true }); }, []);
  return <div role="group" aria-label={onCloseBulk ? "남은 할 일 배치" : "할 일 배치"} className="daylo-thought-destinations">
    <button ref={first} type="button" aria-pressed={onCloseBulk ? undefined : choice === today}
      onClick={() => chooseRelativeDay(onCloseBulk ? 1 : 0, onSelect)}>{onCloseBulk ? "내일" : "오늘"}</button>
    <label data-selected={isPlanDate(choice) && choice !== today}>
      날짜 지정
      <input type="date" aria-label="날짜 지정" min="0001-01-01" max="9999-12-31"
        defaultValue={isPlanDate(choice) ? choice : ""}
        onChange={event => {
          const date = event.currentTarget.value;
          if (isPlanDate(date)) onSelect(date);
        }} />
    </label>
    <button type="button" aria-pressed={onCloseBulk ? undefined : choice === "later"} onClick={() => onSelect("later")}>나중에</button>
    {onCloseBulk
      ? <button type="button" aria-label="일괄 배치 닫기" onClick={onCloseBulk}><FiX size={18} aria-hidden="true" /></button>
      : <button type="button" aria-pressed={choice === "exclude"} onClick={() => onSelect("exclude")}>제외</button>}
  </div>;
}

type BulkProps = {
  remaining: number;
  bulk: ThoughtDraft["bulk"];
  tooManyDates: boolean;
  disabled: boolean;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  onSelect: (choice: ThoughtChoice | null) => void;
};

/** 선택 전에는 오늘로 보내는 단축 동작을, 선택 뒤에는 되돌릴 수 있는 수량을 보여 준다. */
export function BulkPlanning({remaining, bulk, tooManyDates, disabled, open, onOpen, onClose, onSelect}: BulkProps) {
  const more = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  // 선택하지 않고 닫았을 때만 다시 나타난 더보기 버튼으로 포커스를 돌린다.
  useLayoutEffect(() => {
    if (wasOpen.current && !open) more.current?.focus({preventScroll: true});
    wasOpen.current = open;
  }, [open]);
  if (open) return <>
    <span id="daylo-thought-review" className="sr-only">선택이 필요한 {remaining}개의 배치를 한 번에 정해 주세요.</span>
    <PlanningControls choice={null} onSelect={onSelect} onCloseBulk={onClose}/>
  </>;
  return <div className="daylo-thought-privacy daylo-thought-bulk" id="daylo-thought-review">
    <strong role="status">
      {tooManyDates ? "한 번에 최대 15개 날짜로 나눌 수 있어요."
        : bulk ? bulk.indices.length + "개 · " + planLabel(bulk.choice) : "선택 필요 " + remaining + "개"}
    </strong>
    {bulk ? <button type="button" disabled={disabled} onClick={() => onSelect(null)}>일괄 선택 되돌리기</button>
      : <>
        <button type="button" disabled={disabled} onClick={() => chooseRelativeDay(0, onSelect)}>남은 {remaining}개 오늘로</button>
        <button ref={more} type="button" disabled={disabled} className="daylo-bulk-more"
          aria-label={"남은 " + remaining + "개 다른 곳에 배치"} onClick={onOpen}>
          <FiMoreHorizontal size={20} aria-hidden="true"/>
        </button>
      </>}
  </div>;
}
