import { useState } from "react";
import type { DailyLogTodo } from "../../api/dailyLogApi";
import { useDailyLogQuery } from "../../queries/daily-log/queries";
import { useAppNavigation } from "../../providers/AppNavigationProvider";
import { shiftDateKey } from "../calendar/utils/date";
import { DayloPip } from "../daylo/DayloPip";
import { ActionPanel } from "../next-action/ActionPanel";
import { RepeatPanel } from "./RepeatPanel";
import { SchedulePanel } from "./SchedulePanel";

/** 요청할 때만 어제 기록을 조회한다. 일정 순서를 바꾸거나 이월하지 않는다. */
export function Briefing({today,todos,close}:{today:string; todos:DailyLogTodo[]; close:()=>void}) {
  const [mode,setMode] = useState<"repeat"|"plan">();
  const yesterday = shiftDateKey(today,-1);
  const {dailyLogByDateQuery: previous} = useDailyLogQuery({dateKey:yesterday});
  const {goPage} = useAppNavigation();
  const remaining = todos.filter(item=>!item.done);
  const scheduled = remaining.filter(item=>item.scheduledStartAt).sort((a,b)=>Date.parse(a.scheduledStartAt!)-Date.parse(b.scheduledStartAt!));
  const unfinished = previous.data?.todos.filter(item=>!item.done) ?? [];
  if (mode==="repeat") return <RepeatPanel date={today} close={()=>setMode(undefined)} saved={close}/>;
  if (mode==="plan") return <SchedulePanel initial="" close={()=>setMode(undefined)} saved={close}/>;
  return <ActionPanel title="핍의 아침 브리핑" close={close}>
    <div className="pip-entry next-brief-title"><DayloPip className="pip-brief" /> 오늘 남은 일 {remaining.length}개 · 예약 {scheduled.length}개</div>
    {[...scheduled,...remaining.filter(item=>!item.scheduledStartAt)].map(item=>
      <div key={item.id} className="pip-entry">{item.scheduledStartAt && new Date(item.scheduledStartAt).toLocaleTimeString("ko-KR",{hour:"2-digit", minute:"2-digit"})+" · "}{item.content}</div>)}
    {previous.isPending ? <p>어제 기록 확인 중…</p> : previous.isError ?
      <button onClick={()=>void previous.refetch()}>어제 기록 다시 불러오기</button> :
      <div className="pip-entry">어제 남은 일 {unfinished.length}개
        <p>{unfinished.map(item=>item.content).join(" · ")}</p>
        {!!unfinished.length && <button className="daylo-text-button" onClick={()=>{close();goPage("/date-tasks",{query:{date:yesterday}});}}>어제 보기</button>}
      </div>}
    <div className="next-choices">
      <button onClick={()=>setMode("repeat")}>반복 할 일</button>
      <button onClick={()=>setMode("plan")}>일정 조정</button>
    </div>
  </ActionPanel>;
}
