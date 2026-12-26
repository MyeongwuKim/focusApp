import { useEffect, useRef, useState } from "react";
import { FiChevronRight, FiSearch, FiX } from "react-icons/fi";
import type { LaterThought } from "../../api/laterApi";
import type { DayloSearchItem } from "../../api/thoughtApi";
import { useAppNavigation } from "../../providers/AppNavigationProvider";
import { useDayloSearch } from "../../queries/thought/queries";
import { useLater } from "../later/useLater";
import { LaterSheet } from "../later/LaterSheet";
import { defaults, searchConditions } from "./searchFilters";
import { SearchControls } from "./SearchControls";
import "../later/later.css";

const labels = { thought: "생각", todo: "할 일", later: "나중에" };

/** 일치한 단어를 중심으로 긴 기록의 일부만 보여 준다. 검색어를 정규식이나 HTML로 처리하지 않는다. */
function Match({item, text}: {item: DayloSearchItem; text: string}) {
  const value = item.id.startsWith("legacy:") ? item.text.replace(/<[^>]*>/g, " ") : item.text;
  const at = value.toLowerCase().indexOf(text.toLowerCase());
  if (at < 0) return <>{value.slice(0, 124)}</>;
  const end = at + text.length;
  return <>
    {at > 20 && "…"}{value.slice(Math.max(0, at - 20), at)}
    <mark>{value.slice(at, end)}</mark>
    {value.slice(end, end + 84)}{value.length > end + 84 && "…"}
  </>;
}

/** 활동 기록 → 검색. 날짜가 다른 원문과 할 일을 구분하고 나중에는 기존 일정 선택 시트를 연다. */
export function DayloSearch({onOpen}: {onOpen: (id: string) => void}) {
  const { goPage } = useAppNavigation();
  const field = useRef<HTMLInputElement>(null);
  const [input, setInput] = useState("");
  const [text, setText] = useState("");
  const [composing, setComposing] = useState(false);
  const [selected, setSelected] = useState<LaterThought | null>(null);
  const { run, suggestion, pending, failed, outcome, reset } = useLater(false);
  const term = input.trim();
  const waiting = composing || text !== term;
  const [filters, setFilters] = useState(defaults);
  const conditions = searchConditions(filters, new Date());
  const query = useDayloSearch(waiting ? "" : text, conditions);
  const items = query.data?.pages.flatMap(page => page.items) ?? [];
  useEffect(() => {
    if (composing || term === text) return;
    const timer = setTimeout(() => setText(term), 300);
    return () => clearTimeout(timer);
  }, [term, text, composing]);

  function open(item: DayloSearchItem) {
    if (item.kind === "thought") {
      onOpen(item.id);
    } else if (item.kind === "todo") {
      goPage("/date-tasks", {query: {date: item.dateKey, todoId: item.id}, replace: true});
    } else {
      const [recordId, offset] = item.id.split(":");
      reset();
      setSelected({recordId, start: Number(offset), title: item.text, recordedDateKey: item.dateKey, suggestion: null});
    }
  }

  return <div className="daylo-archive-search">
    <form role="search" onSubmit={event => {
      event.preventDefault();
      if (composing) return;
      setText(term);
      field.current?.blur();
    }}>
      <FiSearch aria-hidden="true" size={19}/>
      <input ref={field} type="search" autoComplete="off" maxLength={80} enterKeyHint="search"
        aria-label="생각, 할 일, 나중에 검색" placeholder="생각, 할 일, 나중에 검색" value={input}
        onChange={event => { setInput(event.target.value); reset(); }}
        onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} />
      {input && <button type="button" className="daylo-icon-button" aria-label="검색어 지우기"
        onClick={() => { setInput(""); setText(""); reset(); field.current?.focus(); }}><FiX size={18}/></button>}
    </form>
    <SearchControls value={filters} onChange={next => { setFilters(next); reset(); }}/>
    {outcome && outcome.status !== "duplicate" && <p role="status">
      {outcome.status === "created" ? outcome.dateKey?.replaceAll("-", ".") + " 할 일로 옮겼어요." :
        outcome.status === "removed" ? "나중에에서 삭제했어요." : "이미 처리한 항목이에요."}
    </p>}
    {!term ? <p>찾고 싶은 단어를 입력해 주세요.</p>
      : waiting || query.isLoading ? <p role="status">기록을 찾는 중…</p>
      : <>
        {items.map(item => <button type="button" key={item.kind + ":" + item.id + ":" + item.dateKey}
          className="daylo-archive-preview" onClick={() => open(item)}>
          <span className="daylo-archive-preview-main">
            <span className="daylo-archive-preview-text"><Match item={item} text={text}/></span>
            <span className="daylo-archive-metadata">{labels[item.kind]}
              {item.kind === "todo" && (item.done ? " · 완료" : " · 미완료")} · {item.dateKey.replaceAll("-", ".")}
              {item.kind !== "todo" && " 기록"}</span>
          </span>
          <FiChevronRight size={18} aria-hidden="true"/>
        </button>)}
        {query.isError ? <div role="alert">
          기록을 찾지 못했어요.
          <button className="daylo-archive-back" onClick={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())}>다시 시도</button>
        </div> : query.hasNextPage ? <button type="button" className="daylo-archive-action"
          disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>
          {query.isFetchingNextPage ? "불러오는 중…" : "검색 결과 더 보기"}
        </button> : !items.length && <p role="status">일치하는 기록이 없어요.</p>}
      </>}
    {selected && <LaterSheet item={selected} suggestion={suggestion} pending={pending}
      error={failed ? "요청을 처리하지 못했어요. 다시 시도해 주세요." :
        outcome?.status === "duplicate" ? "그날 같은 할 일이 있어요. 다른 날짜를 선택해 주세요." : null}
      onChoose={decision => run(selected, decision, () => setSelected(null))}
      onClose={() => {setSelected(null); reset();}}/>}
  </div>;
}
