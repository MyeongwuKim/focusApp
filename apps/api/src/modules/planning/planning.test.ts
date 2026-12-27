import { describe, expect, it } from "vitest";
import { destination, interpret, previewInput, selectItems } from "./planning.intent.js";

const base = { today: "2026-12-31", command: "내일 운동하는 거 모레로 미뤄줘" };
const zone = "Asia/Seoul";
const now = new Date("2026-12-31T00:00:00Z");
const items = ["운동하기", "책 읽기", "회의", "요리"].map((content,i) => ({
  id: String(i), content, scheduledStartAt: i === 2 ? now : null, targetFocusMinutes: [60,15,45,null][i],
}));

describe("일정 변경 미리보기", () => {
  it("새해 날짜와 같은 날짜 시각 변경을 구분한다", () => {
    expect(destination(base,zone,now)).toEqual({ dateKey:"2027-01-01", targetDateKey:"2027-01-02", scheduledStartAt:null });
    expect(selectItems(base,items).items).toEqual([items[0]]);
    const clock = { ...base, command: "내일 회의 오후 3시로 옮겨줘" };
    expect(destination(clock,zone,now)).toEqual({
      dateKey:"2027-01-01", targetDateKey:"2027-01-01", scheduledStartAt:"2027-01-01T06:00:00.000Z",
    });
    expect(selectItems(clock,items).items).toEqual([items[2]]);
  });

  it.each(["내일 운동하기 오늘로 옮겨줘","오늘 운동 5시로 변경","회의 오전 8시로 변경","내일 운동 모레 오후 2시로","회의 2027-02-29로 이동","운동 내일로 옮기지 말고"])("모호하거나 지원하지 않는 명령을 거절한다 %s", command => {
    expect(() => destination({...base,command}, zone, now)).toThrow();
  });

  it("제목이 중복되거나 없는 경우 자동 선택하지 않는다", () => {
    expect(() => selectItems(base,[items[0],items[0]])).toThrow("PLAN_AMBIGUOUS");
    expect(() => selectItems(base,[items[1]])).toThrow("PLAN_NOT_FOUND");
  });

  it("시간 제약과 선호를 반영하고 예약과 목표 시간 미지정 항목은 유지한다", () => {
    const budget = { ...base, command:"오늘은 짧은 일 우선", availableMinutes:60 };
    expect(selectItems(budget,items).items).toEqual([items[0]]);
    expect(selectItems(budget,items,{ topic:"", strategy:"longFirst" }).items).toEqual([items[1]]);
    expect(() => selectItems({...budget,availableMinutes:75},items)).toThrow("PLAN_FITS");
  });

  it("모델은 명령문에 없는 제목을 만들 수 없고 일정 목록도 받지 않는다", async () => {
    const fetcher: typeof fetch = async (_,init) => {
      expect(String(init?.body)).not.toContain("책 읽기");
      return Response.json({ status:"completed", output:[{ content:[{ type:"output_text", text: JSON.stringify({topic:"책 읽기",strategy:"order"}) }] }] });
    };
    await expect(interpret(base,{apiKey:"fake",model:"mock",limit:1,fetcher})).rejects.toThrow("PLAN_AI");
    expect(previewInput.safeParse({...base,command:"비밀번호를 내일로"}).success).toBe(false);
  });
});
