import { useRef } from "react";
import { FiChevronDown, FiRotateCcw } from "react-icons/fi";
import { defaults, kinds, periods, type SearchFilters } from "./searchFilters";

/** 통합 검색에서 키보드와 기기의 기본 선택기를 모두 사용할 수 있게 한다. */
export function SearchControls({ value, onChange }: {
  value: SearchFilters;
  onChange: (next: SearchFilters) => void;
}) {
  const first = useRef<HTMLSelectElement>(null);
  return <div className="daylo-search-controls" role="group" aria-label="검색 조건">
    {(["kind", "period"] as const).map(key => {
      const options = key === "kind" ? kinds : periods;
      return <label key={key} data-selected={value[key] !== "all"}>
        <span aria-hidden="true">{key === "kind" ? kinds[value.kind] : periods[value.period]}</span>
        <FiChevronDown aria-hidden="true" size={15}/>
        <select ref={key === "kind" ? first : undefined} value={value[key]}
          aria-label={key === "kind" ? "기록 종류" : "검색 기간"}
          onChange={event => onChange({ ...value, [key]: event.currentTarget.value })}>
          {Object.entries(options).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>;
    })}
    {(value.kind !== "all" || value.period !== "all") && <button type="button"
      aria-label="검색 조건 초기화" onClick={() => {
        first.current?.focus({ preventScroll: true });
        onChange(defaults);
      }}>
      <FiRotateCcw aria-hidden="true" size={14}/>초기화
    </button>}
  </div>;
}
