import { useSearchParams } from "react-router-dom";
import { useState } from "react";
import { FiArrowLeft, FiArrowRight, FiCheckCircle, FiChevronRight, FiFileText } from "react-icons/fi";
import type { ThoughtRecord } from "../../api/thoughtApi";
import { useThoughtArchive, useLinkedThoughtTodos, useThoughtScope } from "../../queries/thought/queries";
import { useAppNavigation } from "../../providers/AppNavigationProvider";
import { formatDateKey } from "../../utils/holidays";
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
  const links=useLinkedThoughtTodos(record.id);
  return <div className="daylo-archive-detail">
    <button className="daylo-archive-back" onClick={onClose}><FiArrowLeft aria-hidden="true"/> 목록으로</button>
    <p className="daylo-archive-detail-date">{dateLabel(record.recordedDateKey)} <span>{stateLabels[record.state]}</span></p>
    <h2>원문</h2>
    <p className="daylo-archive-source">{archiveText(record)}</p>
    {later.length > 0 && <section className="daylo-archive-links">
      <h2>나중에</h2>
      {later.map(item => <div className="daylo-archive-linked" key={item.start}>
        <span className="daylo-archive-linked-text">{record.sourceText.slice(item.start, item.end) || item.title}</span>
      </div>)}
    </section>}
    {record.state!=="legacy" && (later.length === 0 || record.results.some(item => item.status !== "later")) && <section className="daylo-archive-links">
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

/** 날짜별 보관 목록에서 원문 상세와 실제 할 일로 이동한다. */
export function ThoughtArchive() {
  const scope=useThoughtScope();
  const [params] = useSearchParams();
  const date = params.get("date");
  const dateKey = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined;
  return <ThoughtArchiveBody key={JSON.stringify([scope, dateKey])} dateKey={dateKey}/>;
}

function ThoughtArchiveBody({dateKey}: {dateKey?: string}) {
  const [all, setAll] = useState(false);
  const query=useThoughtArchive(all ? undefined : dateKey);
  const [selectedId,setSelectedId]=useState<string|null>(null);
  const {goPage}=useAppNavigation();
  const records=query.data?.pages.flatMap(page=>page.items)??[];
  const selected=records.find(record=>record.id===selectedId);
  const groups = Array.from(new Set(records.map(record=>record.recordedDateKey))).map(date=>({date,records:records.filter(record=>record.recordedDateKey===date)}));
  return <section className="daylo-thought-archive" aria-label="생각 보관함">
    {dateKey && !selected && <button className="daylo-archive-action" onClick={() => setAll(!all)}>
      {all ? dateLabel(dateKey) + "만 보기" : "모든 날짜 보기"} <FiChevronRight aria-hidden="true"/>
    </button>}
    {selected?<ThoughtDetail record={selected} onClose={()=>setSelectedId(null)}/>:query.isLoading?<p className="daylo-archive-empty" role="status">기록을 불러오는 중…</p>:query.isError?<div className="daylo-archive-empty" role="alert"><p>기록을 불러오지 못했어요.</p><button className="daylo-archive-action" onClick={()=>void query.refetch()}>다시 시도</button></div>:!records.length?<div className="daylo-archive-empty"><FiFileText size={28} aria-hidden="true"/><h2>{dateKey && !all ? dateLabel(dateKey) + "에 쓴 생각이 없어요" : "보관한 생각이 없어요"}</h2><p>지금 떠오르는 생각부터 남겨볼까요?</p><button className="daylo-archive-action" onClick={()=>goPage("/thinking-space",{query:{date:formatDateKey(new Date())}})}>Thinking Space <FiArrowRight/></button></div>:<>
      {groups.map(group=><div className="daylo-archive-group" key={group.date}><h2>{dateLabel(group.date)}</h2>{group.records.map(record=><ThoughtPreview key={record.id} record={record} onOpen={()=>setSelectedId(record.id)}/>)}</div>)}
      {query.hasNextPage&&<button className="daylo-archive-action" disabled={query.isFetchingNextPage} onClick={()=>void query.fetchNextPage()}>{query.isFetchingNextPage?"더 불러오는 중…":"기록 더 보기"}</button>}
    </>}
  </section>;
}
