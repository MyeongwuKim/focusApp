import { expect, it } from "vitest";
import { selectHistory } from "./thought-history.js";

const record = { userId: "owner", recordedDateKey: "2026-12-22", targetDateKey: "2026-12-22", sourceText: "제주 여행 준비해야지. 유심 구매하기" };
const goal = { title: "제주 여행 준비하기" };
const parent = {
  id: "goal", content: "제주 여행 준비", done: true,
  subtasks: ["유심 구매하기", "보험 가입하기", "숙소 예약하기", "렌터카 예약하기", "렌터카  예약하기", "지도 받기", "맛집 찾기"]
    .map((title, i) => ({ title, id: String(i), done: i !== 5 })),
};
const log = { dateKey: "2026-05-10", todos: [parent] };
const target = { dateKey: record.targetDateKey, todos: [{ ...parent, content: "숙소 예약하기", subtasks: [] }] };

it("원문, 추론, 대상일 및 중복 제목은 건너뛰고 완료한 두 항목만 선택한다", () => {
  const proposals = [goal, { title: "보험 가입하기", inferred: true }];
  const result = selectHistory(record, proposals, [log], [], [target]);
  expect(result.map(r => r.title)).toEqual(["렌터카 예약하기", "맛집 찾기"]);
  expect(selectHistory(record, Array(39).fill(goal), [log], [], [])).toHaveLength(1);
  expect(selectHistory(record, Array(40).fill(goal), [log], [], [])).toEqual([]);
  expect(selectHistory(record, [{ ...goal, inferred: true }], [log], [], [])).toEqual([]);
});

it("같은 날짜라도 다른 생각과 무관한 목표, 미완료는 제외한다", () => {
  const todos = ["제주 여행 준비하기", "제주 숙소 예약하기", "제주 카페 찾기", "발표 준비하기", "제주 항공편 확인하기"]
    .map((content, i) => ({ id: String(i), content, done: i !== 4, subtasks: [] }));
  const refs = ["0", "1", "3", "4"].map(todoId => ({ status: "created", todoId }));
  const history = [{ ...log, todos }];
  expect(selectHistory(record, [goal], history, [{ refs }], []).map(r => r.title)).toEqual(["제주 숙소 예약하기"]);
  expect(selectHistory(record, [goal], history, [], [])).toEqual([]);
});
