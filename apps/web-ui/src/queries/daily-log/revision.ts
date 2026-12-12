import { replaceEqualDeep } from "@tanstack/react-query";

type VersionedDate = { dateKey: string; revision?: number };
function isDate(value: unknown): value is VersionedDate {
  return Boolean(value && typeof value === "object" && "dateKey" in value && typeof value.dateKey === "string");
}

/** 변환·타이머 mutation이 최신 revision을 저장한 뒤 도착한 이전 조회는 화면의 상태를 되돌릴 수 없다. */
export function retainLatestDailyLog(oldData: unknown, newData: unknown) {
  if (isDate(oldData) && isDate(newData) && oldData.dateKey === newData.dateKey &&
    typeof oldData.revision === "number" && typeof newData.revision === "number" && oldData.revision > newData.revision) {
    return oldData;
  }
  return replaceEqualDeep(oldData, newData);
}

/** 날짜별 요약에도 같은 revision 규칙을 적용한다. 이전 월 조회가 새로 만든 날짜 기록을 지우지 않게 한다. */
export function retainLatestMonthlyLogs(oldData: unknown, newData: unknown) {
  if (!Array.isArray(oldData) || !Array.isArray(newData)) return replaceEqualDeep(oldData, newData);
  const previous = new Map(oldData.filter(isDate).map(item => [item.dateKey, item]));
  const next = newData.map(item => {
    if (!isDate(item)) return item;
    const prior = previous.get(item.dateKey);
    previous.delete(item.dateKey);
    return retainLatestDailyLog(prior, item);
  });
  // 서버에서 날짜별 로그를 삭제하는 유일한 기존 경계는 계정 삭제이며 해당 시점에 전체 cache를 비운다.
  const missing = [...previous.values()].filter(item => typeof item.revision === "number");
  return replaceEqualDeep(oldData, [...next, ...missing].sort((a, b) => isDate(a) && isDate(b) ? a.dateKey.localeCompare(b.dateKey) : 0));
}
