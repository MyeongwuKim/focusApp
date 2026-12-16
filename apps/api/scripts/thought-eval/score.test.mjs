import { test } from "node:test";
import assert from "node:assert/strict";
import { score } from "./score.mjs";
import { cases, planningCases } from "./cases.mjs";

const sample = id => cases.find(entry => entry.id === id);
const dose = { sourceText: "약 먹", sourceOccurrence: 1, title: "약 먹기", explicitDate: "2026-12-12", explicitTime: "08:00" };

test("같은 구절에 두 번 매핑하면 첫 행동 중복과 두 번째 행동 누락을 구분한다", () => {
  const result = score(sample("twice"), [dose, dose]);
  assert.deepEqual([result.missing, result.duplicates, result.mapping], [1, 1, 1]);
});

test("서로 다른 시각과 occurrence가 일치하는 복약은 두 건 모두 인정한다", () => {
  const result = score(sample("twice"), [dose, { ...dose, sourceOccurrence: 2, explicitTime: "20:00" }]);
  assert.deepEqual([result.missing, result.duplicates, result.mapping, result.schedule], [0, 0, 0, 0]);
});

test("원문 조건 누락과 제목 조건 누락, 임의 일정을 각각 집계한다", () => {
  const result = score(sample("condition"), [{
    sourceText: "산책해야겠다", sourceOccurrence: 1, title: "산책하기", explicitDate: "2026-12-13", explicitTime: "15:00",
  }]);
  assert.deepEqual([result.conditionQuote, result.condition, result.schedule], [1, 1, 1]);
});

test("합성 일기의 모든 정답이 실제 원문 위치와 연결된다", () => {
  for (const entry of cases) {
    const rows = entry.expected.map(task => ({
      title: task.titles[0], sourceText: task.anchor, sourceOccurrence: task.occurrence,
      explicitDate: task.date, explicitTime: task.time,
    }));
    const result = score(entry, rows);
    assert.deepEqual([result.missing, result.extra, result.mapping, result.schedule], [0, 0, 0, 0], entry.id);
  }
});

test("합성 문제와 대조군에서 원문 근거, 의도 분류, 제목과 일정 오류를 별도 검출한다", () => {
  for (const entry of planningCases) {
    const rows = entry.expected.map(t => ({
      title: t.titles[0], sourceText: t.anchor, sourceOccurrence: t.occurrence, inferred: t.inferred,
      explicitDate: t.inferred ? null : t.date, explicitTime: null,
    }));
    const result = score(entry, rows);
    assert.equal(result.missing + result.extra + result.mapping + result.schedule + (result.intent ?? 0) + result.title, 0, entry.id);
  }
  const sample = planningCases[0];
  const result = score(sample, [{ sourceText: sample.context.sourceText, sourceOccurrence: 1,
    title: "표지 삭제하기", inferred: false, explicitDate: sample.context.targetDateKey, explicitTime: null }]);
  assert.deepEqual([result.title, result.intent, result.schedule], [1, 1, 1]);
});
