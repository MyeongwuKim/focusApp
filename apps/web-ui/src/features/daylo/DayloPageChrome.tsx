import type { CSSProperties } from "react";
import { FiCheck, FiChevronDown } from "react-icons/fi";
import { actionSheet } from "../../stores";

/** 앞장과 넘김 중 드러나는 장의 기준선과 완료 수를 맞춘다. */
export function DayloPageHeading({ number, done, total, known = true, onMenu }: {
  number: number;
  done: number;
  total: number;
  known?: boolean;
  onMenu?: () => void;
}) {
  return (
    <div className="daylo-page-head">
      <div className="daylo-page-trigger">
        <h2 className="daylo-page-number" aria-label={`${number}페이지`}>{String(number).padStart(2, "0")}</h2>
        <FiChevronDown aria-hidden="true" />
        {onMenu && <button className="daylo-page-menu" aria-label="페이지 관리" aria-haspopup="dialog" onClick={onMenu} />}
      </div>
      <span className="daylo-page-count">
        {known ? <><span className="sr-only">페이지 완료 </span>{done}/{total}</> : "—"}
      </span>
    </div>
  );
}

/** 페이지의 마지막 행 아래에 완료 표시만 남기고 자동 이동 전에도 동일한 높이를 유지한다. */
export function DayloPageComplete() {
  return (
    <div className="daylo-complete-note" role="status">
      <span><FiCheck aria-hidden="true" /></span>
      <span className="sr-only">이 페이지를 모두 완료했어요.</span>
    </div>
  );
}

/** 점을 직접 누르거나, 페이지가 많을 때는 목록에서 선택해 스와이프를 대체한다. */
export function DayloPageIndicator({ ids, index, target, progress, disabled, onSelect }: {
  ids: string[];
  target: number | null;
  progress: number;
  index: number;
  disabled: boolean;
  onSelect: (index: number) => void;
}) {
  if (ids.length <= 1) return null;
  const start = Math.max(0, Math.min(index - 2, ids.length - 5));
  // 바깥쪽 점을 안으로 모으되 각 점은 해당 44px 버튼 안에 남긴다.
  const step = ids.length === 2 ? 28 : 36 / (ids.length - 1);
  function mark(i: number) {
    const amount = i === index ? 1 - progress : i === target ? progress : 0;
    return <span className="daylo-dot-mark" key={ids[i]} aria-hidden="true">
      <span style={{ opacity: amount, transform: `scale(${0.75 + amount * .25})` }} />
    </span>;
  }
  async function choosePage() {
    const value = await actionSheet({
      title: "페이지 이동",
      items: ids.map((id, i) => ({
        label: `${String(i + 1).padStart(2, "0")} 페이지`,
        value: id,
        icon: i === index ? <FiCheck /> : undefined,
      })),
    });
    if (value !== null) onSelect(ids.indexOf(value));
  }
  return (
    <nav className="daylo-bottom-nav" data-settling={disabled} aria-label="페이지 탐색">
      <span className="sr-only" aria-live="polite">{ids.length}개 중 {index + 1}페이지</span>
      {ids.length > 5 ? (
        <button className="daylo-page-picker" disabled={disabled} onClick={() => void choosePage()} aria-haspopup="dialog">
          <span className="sr-only">{index + 1} / {ids.length}</span>
          {ids.slice(start,start+5).map((_,offset) => mark(start+offset))}
        </button>
      ) : ids.map((id, i) => (
        <button key={id} className="daylo-dot"
          style={{ "--dot-shift": `${((ids.length - 1) / 2 - i) * step}px` } as CSSProperties}
          aria-current={i === index ? "page" : undefined}
          aria-label={`${i + 1}페이지로 이동`} disabled={disabled} onClick={() => onSelect(i)}>{mark(i)}</button>
      ))}
    </nav>
  );
}
