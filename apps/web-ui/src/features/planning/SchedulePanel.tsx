import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { captureAuthSession, isCurrentAuthSession } from "../../api/authSession";
import { carryTodos } from "../../api/activityApi";
import { requestGraphql } from "../../api/graphqlClient";
import { ConfirmScheduleTimeDocument, PreviewScheduleDocument, type PreviewScheduleMutation } from "../../graphql/generated";
import { reconcileThoughtQueries } from "../../queries/thought/queries";
import { formatDateKey } from "../../utils/holidays";
import { getUserFacingErrorMessage } from "../../utils/errorMessage";
import { requestId } from "../daylo/requestId";
import { ActionPanel } from "../next-action/ActionPanel";
import { readRepeat } from "./repeat";
import { RepeatPanel } from "./RepeatPanel";

const clock = (value:string) => new Date(value).toLocaleTimeString("ko-KR",{ hour:"2-digit", minute:"2-digit" });
type Plan = PreviewScheduleMutation["previewSchedule"];

/** 명령 해석과 실제 변경을 분리한다. 미리 본 날짜·할 일 ID·버전만 확인 요청에 사용한다. */
export function SchedulePanel({ initial, close, saved }: {initial:string; close:()=>void; saved:(command:string)=>void}) {
  const client = useQueryClient();
  const [command,setCommand] = useState(initial.length<=300 ? initial : "");
  const [budget,setBudget] = useState("");
  const [plan,setPlan] = useState<Plan>();
  const [repeat,setRepeat] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const lock = useRef(false);
  const key = useRef("");
  const today = formatDateKey(new Date());
  const rule = readRepeat(command);
  if (repeat && rule) return <RepeatPanel date={today} initial={rule} close={()=>setRepeat(false)} saved={()=>saved(command)} />;
  async function submit() {
    if (lock.current) return;
    if (rule) return setRepeat(true);
    lock.current = true;
    setBusy(true);
    setError("");
    const session = captureAuthSession();
    try {
      if (!plan) {
        const input = { today,command:command.trim() || "오늘 일정 재조정",availableMinutes:budget ? Number(budget) : null };
        const data = await requestGraphql(PreviewScheduleDocument,{input});
        key.current = requestId();
        setPlan(data.previewSchedule);
        return;
      }
      const { dateKey, targetDateKey, items, expectedRevision, scheduledStartAt } = plan;
      if (scheduledStartAt) {
        const result = await requestGraphql(ConfirmScheduleTimeDocument,{input:{dateKey,todoId:items[0].id,expectedRevision,scheduledStartAt}});
        if (!result.confirmScheduleTime) throw new Error();
      } else {
        await carryTodos({dateKey,targetDateKey,todoIds:items.map(item=>item.id),expectedRevision,requestId:key.current});
      }
      if (!isCurrentAuthSession(session)) return;
      await Promise.all([
        reconcileThoughtQueries(client,[dateKey,targetDateKey]),
        client.invalidateQueries({queryKey:["daylo-activity"]}),
      ]);
      if (isCurrentAuthSession(session)) saved(command);
    } catch (cause) {
      setError(getUserFacingErrorMessage(cause,"일정을 확인하지 못했어요. 날짜와 할 일을 확인해 주세요."));
    } finally { lock.current=false; setBusy(false); }
  }
  return <ActionPanel title="일정 조정" close={close} busy={busy}>
    {plan ? <>
      <h3 className="pip-entry">{plan.scheduledStartAt
        ? formatDateKey(new Date(plan.scheduledStartAt))+" · "+clock(plan.scheduledStartAt)+"로 변경"
        : plan.dateKey+" → "+plan.targetDateKey+" 새 페이지"}</h3>
      <p>{plan.reason}</p>
      {plan.items.map(item=><div className="pip-entry" key={item.id}>{item.content}
        {item.scheduledStartAt && " · "+clock(item.scheduledStartAt)}{item.targetFocusMinutes ? " · "+item.targetFocusMinutes+"분" : ""}</div>)}
      <button className="daylo-text-button" disabled={busy} onClick={()=>{setPlan(undefined);setError("");}}>다시 작성</button>
    </> : <fieldset className="pip-fields" disabled={busy}>
      <input aria-label="일정 요청" placeholder="내일 회의 오후 3시로 옮겨줘" maxLength={300}
        value={command} onChange={e=>{setCommand(e.target.value);setError("");}} />
      <p>예시 · 내일 운동 모레로 미뤄줘 / 매주 금요일 오후 6시에 주간 회고 추가해줘</p>
      {!rule && <>
        <label>오늘 남은 시간 (분, 선택)<input inputMode="numeric" placeholder="예) 45" value={budget}
          onChange={e=>setBudget(e.target.value.replace(/\D/g,"").slice(0,4))} /></label>
        <p>시간을 입력하면 오늘의 미예약 할 일 중 남은 시간에 맞지 않는 일을 내일로 제안해요. 요청 문장만 AI에 보낼 수 있어요.</p>
      </>}
    </fieldset>}
    {error && <p role="alert">{error}</p>}
    <button className="daylo-primary-button" disabled={busy || command.length>300 || (!command.trim() && !budget) ||
      (!rule && !!budget && (Number(budget)<1 || Number(budget)>1440))}
      onClick={()=>void submit()}>{busy?"확인 중…":plan?"변경 적용":rule?"반복 설정 확인":"변경 미리보기"}</button>
  </ActionPanel>;
}
