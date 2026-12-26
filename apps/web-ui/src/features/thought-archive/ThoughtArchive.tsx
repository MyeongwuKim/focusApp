import { useLocation } from "react-router-dom";
import { useLayoutEffect, useRef, useState } from "react";
import { FiArrowLeft, FiArrowRight, FiCheckCircle, FiChevronRight, FiFileText, FiSearch } from "react-icons/fi";
import type { ThoughtRecord } from "../../api/thoughtApi";
import { useArchiveDetail, useThoughtArchive, useLinkedThoughtTodos, useThoughtScope } from "../../queries/thought/queries";
import { useAppNavigation } from "../../providers/AppNavigationProvider";
import { formatDateKey } from "../../utils/holidays";
import { DayloSearch } from "./DayloSearch";
import "./thoughtArchive.css";

const stateLabels: Record<ThoughtRecord["state"],string> = {
  saved:"원문 저장",review:"확인 대기",processing:"정리 중",committed:"할 일 생성됨",no_tasks:"원문 보관",failed:"정리 실패",cancelled:"취소됨",undone:"되돌림",legacy:"기존 메모",
};

/** 이전 메모는 HTML을 실행하지 않고 순수 텍스트로만 읽는다. */
function archiveText(record: ThoughtRecord) {
  if (record.state !== "legacy") return record.sourceText;
  if (typeof DOMParser === "undefined") return record.sourceText.replace(/<[^>]*>/g," ");
  const doc = new DOMParser().parseFromString(record.sourceText,"text/html");
  doc.querySelectorAll("script,style,iframe,object,embed").forEach(element=>element.remove());
  return doc.body.textContent ?? "";
}
function dateLabel(dateKey:string) {
  const [year,month,day]=dateKey.split("-").map(Number);
  const date=new Date(year,month-1,day);
  return Number.isNaN(date.valueOf())?dateKey:new Intl.DateTimeFormat("ko-KR",{year:"numeric",month:"long",day:"numeric",weekday:"short"}).format(date);
}

function ThoughtPreview({record,onOpen}:{record:ThoughtRecord;onOpen:()=>void}) {
  const later = record.results.filter(item => item.status === "later").length;
  const created = record.results.filter(result=>result.status==="created").length;
  return <button type="button" className="daylo-archive-preview" onClick={onOpen}>
    <span className="daylo-archive-preview-main">
      <span className="daylo-archive-preview-text">{archiveText(record)||"내용 없는 기록"}</span>
      <span className="daylo-archive-metadata">{stateLabels[record.state]}{created? ` · 할 일 ${created}개`:""}{later ? ` · 나중에 ${later}개` : ""}</span>
    </span>
    <FiChevronRight aria-hidden="true" size={18}/>
  </button>;
}

/** 원문과 서버에서 확인된 현재 연결 항목을 분리해 삭제·되돌림 상태까지 보여 준다. */
function ThoughtDetail({record,onClose}:{record:ThoughtRecord;onClose:()=>void}){
  const {goPage}=useAppNavigation();
  const later = record.results.filter(item => item.status === "later");
  const links=useLinkedThoughtTodos(record.results.some(item => item.status === "created" || item.status === "undone" || item.status === "duplicate") ? record.id : null);
  return <div className="daylo-archive-detail">
    <button className="daylo-archive-back" onClick={onClose}><FiArrowLeft aria-hidden="true"/> 목록으로</button>
    <p className="daylo-archive-detail-date">{dateLabel(record.recordedDateKey)} <span>{stateLabels[record.state]}</span></p>
    <h2>원문</h2>
    <p className="daylo-archive-source">{archiveText(record)}</p>
    {["saved", "review", "failed", "processing"].includes(record.state) &&
      <button type="button" className="daylo-archive-action daylo-archive-resume" onClick={() => goPage("/thinking-space", {query: {
        date: record.targetDateKey, recordId: record.id, ...(record.targetPageId ? {page: record.targetPageId} : {}),
      }})}>
        {record.state === "saved" ? "이 생각 정리하기" : "이어서 확인하기"} <FiArrowRight aria-hidden="true"/>
      </button>}
    {later.length > 0 && <section className="daylo-archive-links">
      <h2>나중에</h2>
      {later.map(item => <div className="daylo-archive-linked" key={item.start}>
        <span className="daylo-archive-linked-text">{record.sourceText.slice(item.start, item.end) || item.title}</span>
      </div>)}
    </section>}
    {record.state!=="legacy" && record.results.some(item => item.status !== "later" && item.status !== "proposed") && <section className="daylo-archive-links">
      <h2>연결된 할 일</h2>
      {links.isLoading?<p role="status">할 일을 확인하는 중…</p>:links.isError?<div role="alert">연결 상태를 불러오지 못했어요. <button onClick={()=>void links.refetch()}>다시 시도</button></div>:!links.data?.length?<p>이 기록에서 생성된 할 일이 없어요.</p>:links.data.map((item,index)=><div key={item.todoId??index} className="daylo-archive-linked">
        <div className="daylo-archive-linked-text">
          <span>{item.currentTitle??item.title}</span>
          <small>{dateLabel(item.dateKey)}{item.linkState==="active"?(item.done?" · 완료":" · 미완료"):item.linkState==="deleted"?" · 삭제됨":item.linkState==="undone"?" · 되돌림":" · 중복 제외"}</small>
        </div>
        {item.linkState==="active"&&item.todoId&&<button aria-label={`할 일 보기: ${item.currentTitle??item.title}`} onClick={()=>goPage("/date-tasks",{query:{date:item.dateKey,todoId:item.todoId!},replace:true})}>{item.done?<FiCheckCircle size={18}/>:<FiArrowRight size={18}/>}</button>}
      </div>)}
    </section>}
    {record.state==="legacy"&&<button className="daylo-archive-action" onClick={()=>goPage("/date-tasks",{query:{date:record.recordedDateKey},replace:true})}>해당 날짜의 할 일 보기 <FiArrowRight/></button>}
  </div>;
}

type Mode = "archive" | "search" | "pending";

/** 활동 기록의 날짜와 검색 결과가 연결한 원문 상세를 동일한 화면에서 전환한다. */
export function ThoughtArchive({ forcedSearch }: { forcedSearch?: string }) {
  const scope = useThoughtScope();
  const location = useLocation();
  const params = new URLSearchParams(forcedSearch ?? location.search);
  const date = params.get("date");
  const dateKey = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined;
  const mode = params.get("mode");
  const initialMode = mode === "pending" || mode === "search" ? mode : "archive";
  const todoId = params.get("todoId");
  if (!scope) return null;
  return <ThoughtArchiveBody key={JSON.stringify([scope, dateKey, initialMode, todoId])}
    dateKey={dateKey} initialMode={initialMode} todoId={todoId}/>;
}

/** 검색어는 URL에 노출하지 않고 상세를 닫을 때 검색 결과 위치와 초점을 복원한다. */
function ThoughtArchiveBody({ dateKey, initialMode, todoId }: { dateKey?: string; initialMode: Mode; todoId: string | null }) {
  const [mode, setMode] = useState(initialMode);
  const [sourceId, setSourceId] = useState(todoId);
  const [openedId, setOpenedId] = useState<string | null>(null);
  const holder = useRef<HTMLElement>(null);
  const previous = useRef<{ top: number; focus: HTMLElement | null } | null>(null);

  useLayoutEffect(() => {
    const container = holder.current;
    if (!container) return;
    if (openedId) {
      container.scrollTop = 0;
      container.focus({preventScroll: true});
    } else if (previous.current) {
      container.scrollTop = previous.current.top;
      previous.current.focus?.focus({preventScroll: true});
      previous.current = null;
    } else {
      container.scrollTop = 0;
    }
  }, [openedId, mode]);

  return <section ref={holder} tabIndex={-1} className="daylo-thought-archive" aria-label="생각 보관함">
    <div hidden={!!sourceId || !!openedId}>
      <div className="daylo-archive-navigation" role="group" aria-label="기록 보기">
        <button type="button" aria-pressed={mode === "archive"} onClick={() => setMode("archive")}>생각</button>
        <button type="button" aria-pressed={mode === "pending"} onClick={() => setMode("pending")}>미정리</button>
        <button type="button" aria-pressed={mode === "search"} onClick={() => setMode("search")}><FiSearch aria-hidden="true"/>통합 검색</button>
      </div>
      {!sourceId && (mode === "search" ? <DayloSearch onOpen={id => {
        previous.current = { top: holder.current?.scrollTop ?? 0, focus: document.activeElement instanceof HTMLElement ? document.activeElement : null };
        setOpenedId(id);
      }}/> : <ArchiveList key={mode} dateKey={mode === "archive" ? dateKey : undefined} pendingOnly={mode === "pending"}/>)}
    </div>
    {sourceId && <LinkedDetail kind="todo" id={sourceId} close={() => setSourceId(null)}/>}
    {openedId && <LinkedDetail kind="thought" id={openedId} close={() => setOpenedId(null)}/>}
  </section>;
}

function LinkedDetail({ kind, id, close }: { kind: "todo" | "thought"; id: string; close: () => void }) {
  const query = useArchiveDetail(kind, id);
  if (query.data) return <ThoughtDetail record={query.data} onClose={close}/>;
  return <>
    <button className="daylo-archive-back" onClick={close}><FiArrowLeft aria-hidden="true"/> 목록으로</button>
    <div className="daylo-archive-empty" role={query.isError ? "alert" : "status"}>
      {query.isLoading ? "원문을 불러오는 중…" : query.isError ? <>
        원문을 불러오지 못했어요.
        <button className="daylo-archive-action" onClick={() => void query.refetch()}>다시 시도</button>
      </> : "연결된 원문이 없어요."}
    </div>
  </>;
}

/** 날짜별 원문 또는 날짜에 관계없이 정리를 기다리는 기록만 페이지 단위로 조회한다. */
function ArchiveList({dateKey, pendingOnly}: {dateKey?: string; pendingOnly: boolean}) {
  const [all, setAll] = useState(false);
  const query = useThoughtArchive(all ? undefined : dateKey, pendingOnly);
  const [selectedId,setSelectedId] = useState<string|null>(null);
  const {goPage} = useAppNavigation();
  const records = query.data?.pages.flatMap(page=>page.items) ?? [];
  const selected = records.find(record=>record.id===selectedId);
  if (selected) return <ThoughtDetail record={selected} onClose={() => setSelectedId(null)}/>;
  const groups = new Map<string, ThoughtRecord[]>();
  for (const record of records) {
    const rows = groups.get(record.recordedDateKey) ?? [];
    rows.push(record);
    groups.set(record.recordedDateKey, rows);
  }
  return <>
    {dateKey && <button className="daylo-archive-action" onClick={() => setAll(!all)}>
      {all ? dateLabel(dateKey) + "만 보기" : "모든 날짜 보기"} <FiChevronRight aria-hidden="true"/>
    </button>}
    {query.isLoading && <p className="daylo-archive-empty" role="status">기록을 불러오는 중…</p>}
    {query.isSuccess && !records.length && !query.hasNextPage && <div className="daylo-archive-empty">
      <FiFileText size={28} aria-hidden="true"/>
      <h2>{pendingOnly ? "미정리 생각이 없어요" : dateKey && !all ? dateLabel(dateKey) + "에 쓴 생각이 없어요" : "보관한 생각이 없어요"}</h2>
      <p>{pendingOnly ? "원문만 저장한 생각이 여기에 모여요." : "지금 떠오르는 생각부터 남겨볼까요?"}</p>
      <button className="daylo-archive-action" onClick={() => goPage("/thinking-space", {query:{date:formatDateKey(new Date())}})}>Thinking Space <FiArrowRight/></button>
    </div>}
    {Array.from(groups, ([date, rows]) => <div className="daylo-archive-group" key={date}>
      <h2>{dateLabel(date)}</h2>
      {rows.map(record => <ThoughtPreview key={record.id} record={record} onOpen={() => setSelectedId(record.id)}/>)}
    </div>)}
    {query.isError ? <div className="daylo-archive-empty" role="alert">
      <p>기록을 불러오지 못했어요.</p>
      <button className="daylo-archive-action" onClick={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())}>다시 시도</button>
    </div> : query.hasNextPage && <button className="daylo-archive-action" disabled={query.isFetchingNextPage}
      onClick={() => void query.fetchNextPage()}>{query.isFetchingNextPage ? "더 불러오는 중…" : "기록 더 보기"}</button>}
  </>;
}
