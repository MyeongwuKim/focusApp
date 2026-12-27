import { describe, expect, it } from "vitest";
import { reminderTime, reviewWeek, suggestNow, type HistoryEntry } from "./insights";

const now = new Date(2026, 11, 23, 10);
const task = { id:"a", content:"종이책 읽기", targetFocusMinutes:null, done:false, scheduledStartAt:null, startedAt:null };
function past(day: number, changes: Partial<HistoryEntry> = {}): HistoryEntry {
  return { todoId: String(day), title:"종이책  읽기", dateKey:"2026-12-" + day, done:true, carryCount:0,
    focusMinutes:day-5, completedHour:9, completedDateKey:"2026-12-" + day, ...changes };
}

describe("기록에 근거한 다음 행동", () => {
  it("다른 두 날 이상 기록된 같은 제목에만 중앙값과 시간대를 표시한다", () => {
    expect(suggestNow([task], [past(15), past(15)], 15, now)[0]).toMatchObject({minutes:null, current:false});
    const history = [past(15), past(17), past(18, { title:"책 사기", focusMinutes:100 })];
    expect(suggestNow([task], history, 15, now)[0]).toMatchObject({minutes:11, current:true});
    expect(suggestNow([task], history, 5, now)).toEqual([]);
    expect(suggestNow([{...task, targetFocusMinutes:5}], history, 5, now)[0].minutes).toBe(5);
  });

  it("완료·실행 중·미래 예약과 시간이 초과된 일은 건너뛴다", () => {
    const options = [{...task, done:true}, {...task, startedAt:"2026-12-23"},
      {...task, scheduledStartAt:"2026-12-24T00:00:00Z"}, {...task, targetFocusMinutes:16}];
    expect(suggestNow(options, [], 15, now)).toEqual([]);
  });

  it("다른 날에 배정한 두 일을 같은 날 끝내면 완료일을 한 번만 센다", () => {
    const sameDay = [past(14,{completedDateKey:"2026-12-21"}), past(15,{completedDateKey:"2026-12-21"})];
    expect(suggestNow([task], sameDay, 30, now)[0]).toMatchObject({minutes:null, current:false});
    expect(reviewWeek(sameDay, "2026-12-14", "2026-12-20").completed).toBe(0);
    expect(reviewWeek(sameDay, "2026-12-21", "2026-12-27")).toMatchObject({completed:2, suggestion:null});
  });

  it("소요 시간이 확인된 일과 현재 시간대가 맞는 일을 앞에 둔다", () => {
    const other = { ...task, id:"x", content:"서류 확인", targetFocusMinutes:5 };
    const items = [{...task, id:"c", content:"저녁 준비"}, other, task];
    expect(suggestNow(items, [past(15), past(16)], 15, now).map(r => r.todo.id)).toEqual(["a","x","c"]);
    expect(suggestNow(items, [], 15, now).map(r => r.todo.id)).toEqual(["x","c","a"]);
  });

  it("선택 주 외의 이월과 완료 이력을 제외하고 확인된 근거가 있을 때만 제안한다", () => {
    const moved = past(20,{done:false, carryCount:3});
    expect(reviewWeek([past(16),moved], "2026-12-14","2026-12-19").suggestion).toBeNull();
    expect(reviewWeek([past(15),past(17),moved], "2026-12-14","2026-12-19").suggestion).toContain("오전");
    expect(reviewWeek([past(15),past(17),moved], "2026-12-14","2026-12-20").moved).toBe(moved);
  });
});

it("같은 제목으로 여러 날 완료한 기록만 사용하고 이미 지난 시각은 추천하지 않는다",()=>{
  const history=[past(15),past(17)];
  expect(reminderTime(history,task.content,"08:00")).toMatchObject({time:"08:49",days:2});
  expect(reminderTime(history,task.content,"09:00")).toBeNull();
  expect(reminderTime(history,"다른 일","00:00")).toBeNull();
  expect(reminderTime([past(15),past(15)],task.content,"00:00")).toBeNull();
});
