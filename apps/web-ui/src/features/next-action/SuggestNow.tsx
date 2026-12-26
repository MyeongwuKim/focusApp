import { useState } from "react";
import type { DailyLogTodo } from "../../api/dailyLogApi";
import { ActionPanel } from "./ActionPanel";
import { suggestNow } from "./insights";
import { InsightsConsent } from "./InsightsConsent";
import { useHistory } from "./useHistory";

const choices = [5, 15, 30, 60];

/** 시간과 실제 기록으로 한 건만 제안한다. 시작은 홈의 기존 집중 전이와 네이티브 동기화를 거친다. */
export function SuggestNow({ today, todos, start, close }: {
  today: string; todos: DailyLogTodo[]; start: (id: string) => void; close: () => void;
}) {
  const [minutes, setMinutes] = useState(15);
  const [selected, setSelected] = useState<string>();
  const { consent, query } = useHistory(today);
  const candidates = suggestNow(todos, query.data ?? [], minutes, new Date());
  const current = Math.max(0, candidates.findIndex(entry => entry.todo.id === selected));
  const entry = candidates[current];
  return <ActionPanel title="지금 뭐 하지?" close={close}>
    <p>지금 쓸 수 있는 시간을 골라 주세요.</p>
    <div role="group" aria-label="쓸 수 있는 시간" className="next-choices">
      {choices.map(time => <button key={time} type="button" aria-pressed={time === minutes}
        onClick={() => { setMinutes(time); setSelected(undefined); }}>{time === 60 ? "1시간" : time + "분"}</button>)}
    </div>
    {entry ? <>
      <div className="next-result" aria-live="polite">
        <h3>{entry.todo.content}</h3>
        <p>{entry.target ? "목표 집중 " + entry.target + "분"
          : entry.minutes ? "이전 기록 기준 약 " + entry.minutes + "분" : "소요 시간을 아직 알 수 없어요."}</p>
        {entry.stats.period && <p>같은 일을 {entry.stats.period}에 마친 날이 {entry.stats.count}일 있어요.</p>}
        {entry.carry >= 2 && <p>최근 8주에 {entry.carry}번 이월했어요. 첫 단계부터 가볍게 시작해 보세요.</p>}
      </div>
      <div className="next-actions">
        {candidates.length > 1 && <button className="daylo-text-button" type="button"
          onClick={() => setSelected(candidates[(current + 1) % candidates.length].todo.id)}>다른 일 보기</button>}
        <button type="button" className="daylo-primary-button" onClick={() => start(entry.todo.id)}>바로 집중하기</button>
      </div>
    </> : <p className="next-result" role="status">그 시간에 맞는 일이 없어요. 시간을 늘리거나 예약 시간을 확인해 주세요.</p>}
    {!consent ? <InsightsConsent /> : query.isError ? <p role="status">기록을 불러오지 못해 오늘 할 일만으로 골랐어요.</p>
      : query.isFetching && <p role="status">이전 기록을 확인하고 있어요…</p>}
  </ActionPanel>;
}
