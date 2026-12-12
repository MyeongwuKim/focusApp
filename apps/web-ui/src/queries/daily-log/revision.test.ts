import { describe, expect, it } from "vitest";
import { queryClient } from "../../queryClient";
import { retainLatestDailyLog, retainLatestMonthlyLogs } from "./revision";

describe("DailyLog revision 회귀 방지", () => {
  it("낮은 revision 조회는 최신 상태를 유지하고, legacy 데이터는 일반적으로 갱신한다", () => {
    const old = { dateKey: "2026-12-11", revision: 2, todos: ["confirmed"] };
    expect(retainLatestDailyLog(old, { dateKey: old.dateKey, revision: 1, todos: [] })).toBe(old);
    expect(retainLatestDailyLog(old, { dateKey: old.dateKey, revision: 3, todos: [] })).toEqual({ dateKey: old.dateKey, revision: 3, todos: [] });
    expect(retainLatestDailyLog({ dateKey: old.dateKey, todos: [] }, { dateKey: old.dateKey, todos: ["legacy"] })).toEqual({ dateKey: old.dateKey, todos: ["legacy"] });
  });
  it("실제로 조회 R이 늦어지고 mutation R+1이 캐시를 먼저 저장하면 화면 캐시의 revision은 감소하지 않는다", async () => {
    const key = ["daily-log-by-date", "2026-12-11"] as const;
    let release!: (value: { dateKey: string; revision: number; todos: string[] }) => void;
    const stale = queryClient.fetchQuery({ queryKey: key, queryFn: () => new Promise(r => release = r), staleTime: 0 });
    queryClient.setQueryData(key, { dateKey: key[1], revision: 2, todos: ["confirmed"] });
    release({ dateKey: key[1], revision: 1, todos: [] }); await stale;
    expect(queryClient.getQueryData(key)).toEqual({ dateKey: key[1], revision: 2, todos: ["confirmed"] });
    queryClient.removeQueries({ queryKey: key });
  });
  it("오래된 월 요약이 새 날짜 및 새 완료 상태를 지우지 않는다", () => {
    const current = [{ dateKey: "2026-12-10", revision: 3, doneCount: 2 }, { dateKey: "2026-12-11", revision: 1, doneCount: 1 }];
    expect(retainLatestMonthlyLogs(current, [{ dateKey: "2026-12-10", revision: 2, doneCount: 1 }])).toEqual(current);
  });
});
