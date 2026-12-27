import { expect, it } from "vitest";
import { applies, readRepeat } from "./repeat";
import { monthlyReview, renderMonth, type Logs } from "./month";

it("명확한 반복 문장을 요일과 시각으로 분리하고 날짜 범위를 지킨다",()=>{
  expect(readRepeat("매주 금요일 오후 6시에 주간 회고 추가해줘")).toEqual({weekdays:[5],time:"18:00",content:"주간 회고"});
  expect(readRepeat("매일 오전 12시 물 마시기")?.time).toBe("00:00");
  expect(readRepeat("평일 25시 회의")).toBeNull();
  expect(readRepeat("내일 회의")).toBeNull();
  const rule={weekdays:[5],startDateKey:"2026-12-18",endDateKey:"2026-12-25"};
  expect(["2026-12-11","2026-12-18","2026-12-19","2026-12-25","2027-01-01"].map(date=>applies(rule,date)))
    .toEqual([false,true,false,true,false]);
});
it("내보내기에서 다른 달과 선택하지 않은 메모를 제외하고 Markdown 문법을 이스케이프한다",()=>{
  const logs=[{dateKey:"2026-12-16",memo:"비공개",todos:[{done:true,content:"<img>"}]}] as Logs;
  const md=renderMonth("2026-12",logs,null,true);
  expect(md).toContain("- [x] \\<img\\>");
  expect(md).not.toContain("비공개");
  const text=renderMonth("2026-12",logs,new Map([["2026-12-16",["생각"]],["2026-11-30",["다른 달"]]]),false);
  expect(text).toContain("비공개");
  expect(text).toContain("생각");
  expect(text).not.toContain("다른 달");
});
it("월간 회고는 같은 길이의 기간을 비교하고 활동이 없으면 추정하지 않는다",()=>{
  const rows=Array.from({length:15},(_,i)=>({key:String(15-i),done:i<7?2:1,incomplete:1,seconds:15-i}));
  expect(monthlyReview(rows)).toMatchObject({days:15,best:rows[0],pending:15,change:1,halves:7});
  expect(monthlyReview([])).toMatchObject({days:0,change:null});
});
