import { describe, expect, it, vi } from "vitest";
import { summarizeDay } from "./recap-ai.js";

const facts = {
  eligible: [0], done: ["설거지", "책 읽기"], pending: ["정원 정리"],
  notes: ["꽃이 피었다.", "내일 물을 줘야겠다."], focusSeconds: 1820, pages: 1, carried: 0,
};
const options = { apiKey: "fake", model: "gpt-6-luna" };

function reply(selection: unknown) {
  return Response.json({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify(selection) }] }] });
}

describe("하루 회고 AI", () => {
  it("휴식은 서버에서만 요약에 반영하고 추가 전송하지 않는다", async () => {
    const fetcher = vi.fn(async (_url: string, _init: RequestInit) => reply({ plans: [], done: [0], pending: [0], notes: [0] }));
    const { summary } = await summarizeDay({ ...facts, restSeconds: 125 }, { ...options, fetcher });
    expect(summary).toContain("휴식 2분");
    expect(fetcher).toHaveBeenCalledOnce();
    expect(JSON.parse(String(fetcher.mock.calls[0][1].body)).input[1].content).not.toContain("restSeconds");
  });

  it("선택한 원문과 할 일을 상태별로 구분하고 서버에서 집계한다", async () => {
    const fetcher = vi.fn(async (_url: string, _init: RequestInit) => reply({ plans: [], done: [1], pending: [0], notes: [1] }));
    const { summary } = await summarizeDay(facts, { ...options, fetcher });
    expect(summary).toContain("내일 물을 줘야겠다.");
    expect(summary).toContain("책 읽기");
    expect(summary).toContain("정원 정리");
    expect(summary).toContain("3개 중 2개");
    expect(summary).toContain("30분");
    expect(summary).toContain("1페이지");
    const body = JSON.parse(String(fetcher.mock.calls[0][1].body));
    expect(body.store).toBe(false);
    expect(body.text.format.strict).toBe(true);
    expect(body.input[1].content).toContain("꽃이 피었다.");
  });
});

it.each([
  { done: [2], pending: [0], notes: [0] },
  { done: [0], pending: [0], notes: [0, 0] },
  { done: [0], pending: [0], notes: [0], summary: "허구의 내용" },
  { done: [0], pending: [], notes: [0] },
])("입력 밖의 근거, 항목 누락, 자유 텍스트를 차단한다", async value => {
  await expect(summarizeDay(facts, { ...options, fetcher: async () => reply({ ...value, plans: [] }) })).rejects.toThrow("RECAP_AI_FAILED");
});

it("제공자 오류 원문을 노출하지 않는다", async () => {
  const fetcher = async () => { throw new Error("비공개 기록"); };
  await expect(summarizeDay(facts, { ...options, fetcher })).rejects.toThrow(/^RECAP_AI_FAILED$/);
});

const portfolio = { ...facts, pending: ["포트폴리오 수정", "집중 중"], eligible: [0] };
const steps = { pendingIndex: 0, source: "포트폴리오 수정", titles: ["포트폴리오 화면 캡처", "프로젝트 설명 작성", "최종 검토하기"] };
const selection = { done: [0], pending: [0], notes: [0] };

it("회고의 사실과 미완료 항목의 제안을 구분한다", async () => {
  const fetcher = async () => reply({ ...selection, plans: [steps] });
  const result = await summarizeDay(portfolio, { ...options, fetcher });
  expect(result.summary).toContain("포트폴리오 수정");
  expect(result.summary).not.toContain("최종 검토하기");
  expect(result.suggestions).toEqual(steps.titles.map(title => ({ pendingIndex: 0, title })));
});

it.each([
  undefined,
  [{ ...steps, pendingIndex: 1, source: "집중 중" }],
  [{ ...steps, source: "다른 항목" }],
  [{ ...steps, pendingIndex: 6 }],
  [steps, steps],
  [{ ...steps, titles: ["최종 검토", "최종  검토"] }],
  [{ ...steps, titles: ["포트폴리오 수정", "최종 검토"] }],
  [{ ...steps, titles: ["피곤해서 못 했어요", "최종 검토"] }],
  [{ ...steps, titles: ["최종 검토"] }],
].map(plans => ({ plans })))("제안 누락, 근거 불일치, 원인 추론, 중복을 차단한다", async ({ plans }) => {
  const fetcher = async () => reply({ ...selection, plans });
  await expect(summarizeDay(portfolio, { ...options, fetcher })).rejects.toThrow("RECAP_AI_FAILED");
});

it("지난 희망에서 한 행동만 제안하고 회고 본문에는 선택일 기록만 남긴다", async () => {
  const source = "영어 공부를 다시 시작하고 싶다.";
  const reflection = { index: 0, source, title: "영어 단어 10개 읽기" };
  const fetcher = vi.fn(async (_url: string, _init: RequestInit) => reply({ ...selection, plans: [], reflection }));
  const result = await summarizeDay({ ...facts, ideas: [source] }, { ...options, fetcher });
  expect(result.reflection).toEqual(reflection);
  expect(result.summary).not.toContain("영어");
  expect(fetcher).toHaveBeenCalledTimes(1);
  const body = JSON.parse(String(fetcher.mock.calls[0][1].body));
  expect(body.text.format.schema.required).toContain("reflection");
  expect(JSON.parse(body.input[1].content).ideas).toEqual([source]);
});

it.each([
  { index: 0, source: "창작한 원문" },
  { index: 1 },
  { title: "포트폴리오 작성하기" },
  { title: "영어 공부 때문에 불안하기" },
  { title: "영어 http://example.invalid 읽기" },
  { title: "영어 단어를 외웠어요" },
  { title: "영어 공부 다시 시작하기" },
  { index: "0" },
])("근거가 없거나 이미 끝낸 첫 행동은 회고를 보존하고 제안만 제외한다", async invalid => {
  const source = "영어 공부를 다시 시작하고 싶다.";
  const reflection = { index: 0, source, title: "영어 단어 10개 읽기", ...invalid };
  const fetcher = async () => reply({ ...selection, plans: [], reflection });
  const result = await summarizeDay({ ...facts, done: ["영어공부 다시 시작하기"], ideas: [source] }, { ...options, fetcher });
  expect(result.summary).toContain("꽃이 피었다.");
  expect(result.reflection).toBeUndefined();
});

it("조사와 동사 어미가 붙은 원문에서도 주제가 같은 첫 행동은 허용한다", async () => {
  const source = "나중에 운동하고 싶다.";
  const reflection = { index: 0, source, title: "운동 영상 하나 고르기" };
  const fetcher = async () => reply({ ...selection, plans: [], reflection });
  const result = await summarizeDay({ ...facts, ideas: [source] }, { ...options, fetcher });
  expect(result.reflection).toEqual(reflection);
});
