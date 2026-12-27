import { FiClock, FiCalendar, FiX } from "react-icons/fi";
import { TimePickerBottomSheet } from "../../components/TimePickerBottomSheet";
import { DatePicker } from "../../components/DatePicker";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getUserFacingErrorMessage } from "../../utils/errorMessage";
import { requestGraphql } from "../../api/graphqlClient";
import { captureAuthSession, isCurrentAuthSession } from "../../api/authSession";
import { CreateRecurringTodoDocument, StopRecurringTodoDocument } from "../../graphql/generated";
import { useRules } from "./useRecurringDate";
import { confirm, toast } from "../../stores";
import { requestId } from "../daylo/requestId";
import { ActionPanel } from "../next-action/ActionPanel";
import { weekdays, type RepeatDraft } from "./repeat";
import "./planning.css";

export function RepeatPanel({ date, initial, close, saved }: {
  date:string; initial?: RepeatDraft; close:()=>void; saved?:()=>void;
}) {
  const rules = useRules(true);
  const client = useQueryClient();
  const [title,setTitle] = useState(initial?.content ?? "");
  const [days,setDays] = useState(initial?.weekdays ?? [0,1,2,3,4,5,6]);
  const [time,setTime] = useState(initial?.time ?? "");
  const [pickingTime, setPickingTime] = useState(false);
  const [end,setEnd] = useState("");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const lock = useRef(false);
  const previous = useRef<{ key:string; id:string } | null>(null);
  async function save(id?:string) {
    if (lock.current) return;
    const session = captureAuthSession();
    lock.current = true;
    setError("");
    setBusy(true);
    try {
      if (id) {
        const answer = await confirm({ title:"반복을 중단할까요?", message:"이미 만들어진 할 일은 그대로 남아요.",
          buttons:[{label:"취소",value:"cancel"},{label:"중단",value:"stop",tone:"danger"}] });
        if (answer !== "stop" || !isCurrentAuthSession(session)) return;
        await requestGraphql(StopRecurringTodoDocument,{id});
      } else {
        const fields = { content:title.trim(), weekdays:days, startDateKey:date, endDateKey:end || null,
          sourceTodoId:initial?.sourceTodoId, scheduledTimeHHmm:time || null, timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" };
        const key = JSON.stringify(fields);
        if (previous.current?.key !== key) previous.current = {key,id:requestId()};
        await requestGraphql(CreateRecurringTodoDocument,{input:{...fields,clientRequestId:previous.current.id}});
      }
      if (!isCurrentAuthSession(session)) return;
      await client.invalidateQueries({queryKey:["recurring"]});
      if (!isCurrentAuthSession(session)) return;
      if (!id) { if (!saved) toast.positive("반복 일정을 등록했어요."); (saved ?? close)(); }
    } catch (cause) { setError(getUserFacingErrorMessage(cause,"반복 설정을 저장하지 못했어요.")); }
    finally { lock.current = false; setBusy(false); }
  }
  return <ActionPanel title="반복 할 일" close={close} busy={busy}>
    <p>{date}부터 선택한 요일의 날짜를 열면 할 일이 생겨요.</p>
    <fieldset className="pip-fields" disabled={busy}>
      <input aria-label="반복할 내용" placeholder="반복할 일" value={title} maxLength={160} onChange={e=>setTitle(e.target.value)} />
      <div className="next-choices">{weekdays.map((name,d)=><button key={d} aria-label={name+"요일"} aria-pressed={days.includes(d)}
        onClick={()=>setDays(days.includes(d)?days.filter(n=>n!==d):[...days,d].sort())}>{name}</button>)}</div>
      <div className="repeat-field">
        <button type="button" aria-label="시작 시각 (선택)" value={time} onClick={() => setPickingTime(true)}>
          <FiClock />시작 시각<span>{time || "선택"}</span>
        </button>
        {time && <button type="button" aria-label="시작 시각 지우기" onClick={() => setTime("")}><FiX /></button>}
      </div>
      <div className="repeat-field">
        <DatePicker label="종료일 (선택)" min={date} value={end} onApply={setEnd}>
          <FiCalendar />종료일<span>{end || "선택"}</span>
        </DatePicker>
        {end && <button type="button" aria-label="종료일 지우기" onClick={() => setEnd("")}><FiX /></button>}
      </div>
      {pickingTime && <TimePickerBottomSheet isOpen title="시작 시각" initialValue={time}
        onClose={() => setPickingTime(false)} onApply={setTime} />}
      <button className="daylo-primary-button" disabled={!title.trim() || title.trim().length>160 || !days.length || (!!end && end<date)}
        onClick={()=>void save()}>반복 등록</button>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    {rules.isError && <button className="daylo-text-button" onClick={()=>void rules.refetch()}>반복 목록 다시 불러오기</button>}
    {rules.data?.map(rule=><div className="next-actions" key={rule.id}><div className="pip-entry">{rule.content}
      <p>{rule.weekdays.length===7?"매일":rule.weekdays.map(d=>weekdays[d]).join(" · ")} {rule.scheduledTimeHHmm} {rule.endDateKey && " ~ "+rule.endDateKey}</p></div>
      <button className="daylo-text-button" disabled={busy} onClick={()=>void save(rule.id)}>중단</button></div>)}
  </ActionPanel>;
}
