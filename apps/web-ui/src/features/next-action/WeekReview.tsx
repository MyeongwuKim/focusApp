import { useState } from "react";
import { FiChevronLeft, FiChevronRight } from "react-icons/fi";
import { useAppNavigation } from "../../providers/AppNavigationProvider";
import { shiftDateKey } from "../calendar/utils/date";
import { replayRange } from "../daylo/replay/useReplay";
import { reviewWeek } from "./insights";
import { ActionPanel } from "./ActionPanel";
import { InsightsConsent } from "./InsightsConsent";
import { useHistory } from "./useHistory";

/** 주간 Replay의 주 경계에 맞춰 다음 행동 하나를 제시한다. 선택하지 않은 일정은 만들지 않는다. */
export function WeekReview({ today, close }: { today: string; close: () => void }) {
  const [anchor, setAnchor] = useState(today);
  const { goPage } = useAppNavigation();
  const { start, end } = replayRange(anchor, "week", today);
  const { consent, query } = useHistory(today);
  const { stats, moved, completed, suggestion } = reviewWeek(query.data ?? [], start, end);
  const next = shiftDateKey(start, 7);
  return <ActionPanel title="주간 회고" close={close}>
    <div className="next-week">
      <button disabled={shiftDateKey(start,-7) < shiftDateKey(today,-55)} aria-label="이전 주"
        className="daylo-icon-button" onClick={() => setAnchor(shiftDateKey(start,-7))}><FiChevronLeft /></button>
      <span aria-live="polite">{start.replaceAll("-",".")} – {end.slice(5).replace("-",".")}</span>
      <button disabled={next > today} className="daylo-icon-button" aria-label="다음 주"
        onClick={() => setAnchor(next)}><FiChevronRight /></button>
    </div>
    {!consent ? <InsightsConsent /> : query.isError ?
      <p role="alert">기록을 불러오지 못했어요. <button className="daylo-text-button" onClick={() => void query.refetch()}>다시 시도</button></p>
      : query.isPending ? <p role="status">이번 주 기록을 모으고 있어요…</p> : <>
        <div className="next-result">
          <h3>{moved ? moved.title : "완료한 일 " + completed + "개"}</h3>
          {moved ? <p>이번 주에 남은 일이에요. 최근 8주 동안 {moved.carryCount}번 이월했어요.</p>
            : stats.period ? <p>이 주에 {stats.period}에 일을 마친 날이 {stats.count}일로 가장 많아요.</p>
            : stats.minutes && <p>기록된 집중 시간의 중앙값은 {stats.minutes}분이에요.</p>}
          <p>{suggestion ?? "완료 시각이나 집중 시간이 이틀 이상 쌓이면 다음 주에 시도해 볼 일을 제안해요."}</p>
        </div>
        {moved && <button className="daylo-primary-button" onClick={() => {
          close();
          goPage("/date-tasks", { query: { date: moved.dateKey, todoId: moved.todoId } });
        }}>해당 할 일 보기</button>}
      </>}
  </ActionPanel>;
}
