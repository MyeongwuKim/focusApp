import { useState } from "react";
import { DateTodosRoutePage } from "./DateTodosRoutePage";

/** 홈이 보조 화면 아래에 있을 때도 날짜와 페이지의 마지막 탐색 위치를 보존한다. */
export function DayloHomeRootPage({ isActive, search }: { isActive: boolean; search: string }) {
  const [previousSearch, setPreviousSearch] = useState(search);
  if (isActive && search !== previousSearch) setPreviousSearch(search);
  return <DateTodosRoutePage forcedPathname="/date-tasks" forcedSearch={isActive ? search : previousSearch} isActive={isActive} appearance="daylo" enableBoardDateSwipe={false} />;
}
