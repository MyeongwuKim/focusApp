import { useState } from "react";
import { FiBookmark, FiChevronRight } from "react-icons/fi";
import type { LaterThought } from "../../api/laterApi";
import { useThoughtScope } from "../../queries/thought/queries";
import { LaterSheet } from "./LaterSheet";
import { useLater } from "./useLater";
import "./later.css";

/** 세션이 전환되면 선택한 구절과 제안도 함께 닫는다. */
export default function LaterPage() {
  const scope = useThoughtScope();
  return scope ? <LaterList key={scope} /> : null;
}

/** 활동 기록의 원문과 별개로, 날짜를 기다리는 행동만 최신 보관순으로 보여 준다. */
function LaterList() {
  const [selected, setSelected] = useState<LaterThought | null>(null);
  const { items, query, run, suggestion, outcome, failed, pending, reset } = useLater();
  const notice = outcome?.status === "created" ? outcome.dateKey?.replaceAll("-", ".") + " 할 일로 옮겼어요."
    : outcome?.status === "removed" ? "나중에에서 삭제했어요."
    : outcome?.status === "unavailable" ? "이미 처리한 항목이에요." : null;

  return <section className="later-list" aria-label="나중에 할 일">
    {notice && <p className="later-notice" role="status">{notice}</p>}
    {query.isLoading && <p className="daylo-state" role="status">불러오는 중…</p>}
    {query.isSuccess && !items.length && !query.hasNextPage && <div className="later-empty">
      <FiBookmark aria-hidden="true" size={30}/>
      <h2>나중에 할 일이 없어요</h2>
      <p>Thinking Space에서 할 일을 누르고<br/>‘나중에’를 선택해 보세요.</p>
    </div>}
    {items.map((item, index) => {
      const date = item.recordedDateKey;
      const key = item.recordId + ":" + item.start;
      return <div key={key}>
        {items[index - 1]?.recordedDateKey !== date && <h2>
          <time dateTime={date}>{date.replaceAll("-", ".")}</time> 보관
        </h2>}
        <button className="later-row" aria-haspopup="dialog" onClick={() => { reset(); setSelected(item); }}>
          <span>{item.title}</span><FiChevronRight aria-hidden="true" size={18}/>
        </button>
      </div>;
    })}
    {query.isError ? <div className="daylo-state" role="alert" data-empty={!items.length}>
      <p>목록을 불러오지 못했어요.</p>
      <button className="daylo-text-button" onClick={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())}>다시 시도</button>
    </div> : query.hasNextPage && <button className="daylo-text-button" disabled={query.isFetching}
      onClick={() => void query.fetchNextPage()}>{query.isFetchingNextPage ? "불러오는 중…" : "더 보기"}</button>}
    {selected && <LaterSheet
      item={selected}
      suggestion={suggestion ?? selected.suggestion ?? items.find(row => row.recordId === selected.recordId && row.start === selected.start)?.suggestion}
      pending={pending}
      error={failed ? "요청을 처리하지 못했어요. 다시 시도해 주세요." :
        outcome?.status === "duplicate" ? "그날 같은 할 일이 있어요. 다른 날짜를 선택해 주세요." : null}
      onChoose={decision => run(selected, decision, () => setSelected(null))}
      onClose={() => { setSelected(null); reset(); }}
    />}
  </section>;
}
