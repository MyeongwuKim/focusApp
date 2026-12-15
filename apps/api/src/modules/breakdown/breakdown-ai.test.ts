import { afterEach, expect, it, vi } from "vitest";
import { generateBreakdown } from "./breakdown-ai.js";

vi.mock("../../config/env.js", () => ({
  env: { OPENAI_API_KEY: "fixture", OPENAI_MODEL: "fallback", OPENAI_THOUGHT_MODEL: "gpt-6-luna" },
}));

afterEach(() => vi.unstubAllGlobals());

function provider(data: unknown) {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(data));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

it("선택한 제목만 한 번 전송하고 제안 순서를 지킨다", async () => {
  const title = "포트폴리오 만들기";
  const items = ["기존 자료 검토하기", "프로젝트별 핵심 내용 정리하기", "최종 결과 검토하기"];
  const fetcher = provider({
    status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify({ items }) }] }],
  });
  await expect(generateBreakdown(title)).resolves.toEqual(items);
  expect(fetcher).toHaveBeenCalledTimes(1);
  const body = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
  expect(body).toMatchObject({
    store: false, model: "gpt-6-luna", reasoning: { effort: "none" },
    input: [{ role: "system" }, { role: "user", content: JSON.stringify({ title }) }],
    text: { format: { type: "json_schema", strict: true, schema: {
      additionalProperties: false, required: ["items"],
      properties: { items: { type: "array", maxItems: 7, items: { type: "string" } } },
    } } },
  });
});

it("단일 행동의 빈 제안은 정상 결과다", async () => {
  provider({ status: "completed", output_text: '{"items":[]}' });
  await expect(generateBreakdown("엄마에게 전화하기")).resolves.toEqual([]);
});

it.each([
  { items: Array.from({ length: 8 }, (_, i) => "단계 " + i) },
  { items: ["   "] },
  { items: ["가".repeat(161)] },
  { items: ["자료  정리하기", "자료 정리하기"] },
  { items: ["기존 자료 검토하기"], extra: "추가 필드" },
  { items: [null] },
  { items: ["포트폴리오 만들기"] },
])("잘못된 제안은 전체를 거절한다 %#", async value => {
  provider({ status: "completed", output_text: JSON.stringify(value) });
  await expect(generateBreakdown("포트폴리오 만들기")).rejects.toThrow(/^INVALID_BREAKDOWN$/);
});

it.each([
  { status: "incomplete", output_text: '{"items":[]}' },
  { status: "completed", output_text: '{"items":[]}', output: [{ content: [{ type: "refusal" }] }] },
  { status: "completed", output: [] },
])("거절·미완성 응답은 빈 목록과 구분한다 %#", async value => {
  provider(value);
  await expect(generateBreakdown("이직 준비하기")).rejects.toThrow(/^AI_REQUEST_FAILED$/);
});

it("네트워크 오류의 원문을 호출자에게 전달하지 않는다", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network details")));
  await expect(generateBreakdown("이직 준비하기")).rejects.toThrow(/^AI_REQUEST_FAILED$/);
});

it("요청 시간 초과를 구분한다", async () => {
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
  try {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("aborted")));
    await expect(generateBreakdown("이직 준비하기")).rejects.toThrow(/^AI_TIMEOUT$/);
  } finally {
    timeout.mockRestore();
  }
});
