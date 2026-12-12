import { useLocation } from "react-router-dom";
import { useAppNavigation } from "../../providers/AppNavigationProvider";
import { useThoughtScope } from "../../queries/thought/queries";
import { formatDateKey } from "../../utils/holidays";
import { parseDateKey } from "../calendar/utils/date";
import { ActivityDay } from "./ActivityDay";
import { ActivityMonth } from "./ActivityMonth";
import "./activity-detail.css";
import "./activity-month.css";

function validDate(input: string | null): input is string {
  return !!input && /^\d{4}-\d{2}-\d{2}$/.test(input) && formatDateKey(parseDateKey(input)) === input;
}

/** 스택별 검색 조건을 읽어 상세 화면 뒤에서도 월과 목록의 스크롤 위치를 보존한다. */
export function DayloActivityPage({ forcedSearch }: { forcedSearch?: string }) {
  const { goBack, goPage } = useAppNavigation();
  const location = useLocation();
  const scope = useThoughtScope();
  const params = new URLSearchParams(forcedSearch);
  const date = params.get("date");
  const detail = params.get("detail");
  const today = formatDateKey(new Date());

  if (!scope) return null;
  if (validDate(detail) && detail <= today) {
    return <div className="daylo-activity" key={scope + detail}>
      <ActivityDay dateKey={detail} openMonth={() => goBack()} />
    </div>;
  }
  // 원문 화면까지 열면 두 화면만 남기는 스택에서 월 목록이 해제된다.
  // 원문에서 돌아올 때 상세 경로와 해당 히스토리 항목의 위치로 목록을 재구성한다.
  const selected = new URLSearchParams(location.search).get("detail");
  const restored = validDate(selected) && Number.isFinite(location.state?.monthLogTop);
  return <div className="daylo-activity month-log" key={scope}>
    <ActivityMonth date={restored ? selected : validDate(date) ? date : today} today={today}
      initialTop={restored ? location.state.monthLogTop : 0}
      select={(key, monthLogTop) => goPage("/stats", { query: { detail: key }, state: { monthLogTop } })} />
  </div>;
}
