import { env } from "../../config/env.js";
import { readScript, type ScriptBrief } from "./replay-script.js";

const periods = {
  week: "바로 지나온 며칠을 짧게 되감는다. 눈에 띄는 하루를 먼저 궁금하게 하고 그날의 완료나 집중으로 답한다.",
  month: "한 달치 사진첩을 넘기듯 장면을 잇는다. 달력에서 시선을 끈 날을 짚고 그날 남긴 일로 가까이 다가간다.",
  year: "길게 찍은 영화처럼 멀리서 시작해 인상적인 순간을 비춘다. credits는 짧은 감사, end는 여백이 남는 인사다.",
};
const tones = {
  plain: "담백한 존댓말. 수식어 없이 구체적인 동사를 쓴다. 예로 ‘이날에 가장 많이 마쳤어요.’",
  playful: "친근한 진행자처럼 가볍게 묻고 다음 컷에서 답한다. 비유는 한 번만, 성격을 단정하지 않는다.",
  warm: "가까운 사람이 건네는 부드러운 존댓말. 마음이나 사정을 짐작하지 말고 해낸 일을 알아준다.",
  chic: "절제된 잡지 카피처럼 짧은 어구와 문장을 섞는다. 감탄사와 느낌표는 뺀다.",
};

function instructions(brief: ScriptBrief) {
  return [
    "데일로 리플레이의 한국어 자막 작가다. 통계는 화면에 이미 나온다. 숫자 나열 대신 앞 컷이 다음 컷을 궁금하게 만드는 짧은 이야기를 쓴다.",
    periods[brief.period], tones[brief.tone],
    brief.complete ? "기간이 끝났다. 그동안의 기록을 돌아본다." :
      "기간이 진행 중이다. 지금까지의 장면만 다루고 전체 결산이나 종료를 암시하지 않는다.",
    brief.yearEnd ? "연말 편이다. 마지막에는 수고를 알아준다. 완결된 해라면 ‘한 해 동안 고생하셨어요.’ 정도가 좋다." : "",
    brief.period === "year" && brief.tone === "playful" ?
      "작은 시상식의 진행자다. award가 있는 장면은 화면에 상 이름이 뜨니 이름을 반복하지 말고 그 근거를 재치 있게 짚는다. 다른 상을 만들지 않는다." : "",
    "slots 순서대로 lines에 chapter와 evidence를 그대로 복사하고 text에 공백 포함 limit자 이내 한 문장씩 쓴다. 같은 어미나 대사를 반복하지 않는다.",
    "cover는 짧은 도입, days는 활동일, highlight는 내용이 안 보이는 완료 목록, best는 하루 최다 완료, done은 총 완료, focus는 총 집중 초, peak는 하루 최장 집중 초, streak은 연속 활동일, months는 가장 활발한 달의 활동일, weeks는 달력이다.",
    "end는 음악이 사라진 뒤에도 남을 조용한 인사 한마디만 쓴다. 질문이나 요약, 다음 목표는 넣지 않는다.",
    "text에는 한글과 공백, 쉼표와 마침표, 물음표, 느낌표만 쓴다. 숫자와 수량, 날짜, 요일, 시간대, 성별, 이름, 일의 내용, 원인 추측, 다른 기간과의 비교, 순위, 과장과 훈계는 금지한다. 근거 없는 내용은 생략한다.",
  ].filter(Boolean).join("\n");
}

/** 모델은 자막만 작성한다. 화면에 표시할 수치와 상의 종류는 변경할 수 없다. */
export async function generateScript(brief: ScriptBrief, apiKey: string) {
  const model = env.OPENAI_THOUGHT_MODEL ?? env.OPENAI_MODEL;
  const schema = {
    type: "object", additionalProperties: false, required: ["lines"],
    properties: {
      lines: { type: "array", items: {
        type: "object", additionalProperties: false, required: ["chapter", "evidence", "text"],
        properties: {
          chapter: { type: "string", enum: brief.slots.map(slot => slot.chapter) },
          evidence: { type: "integer" }, text: { type: "string" },
        },
      } },
    },
  };
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST", signal: AbortSignal.timeout(8000), redirect: "error",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
    body: JSON.stringify({
      model, store: false, max_output_tokens: 900,
      ...(model === "gpt-6-luna" ? { reasoning: { effort: "none" } } : {}),
      input: [{ role: "system", content: instructions(brief) }, { role: "user", content: JSON.stringify(brief) }],
      text: { format: { type: "json_schema", name: "replay_script", strict: true, schema } },
    }),
  });
  if (!response.ok) throw new Error("REPLAY_FAILED");
  const data = await response.json() as {
    status: string; output: { content?: { type: string; text?: string }[] }[];
  };
  const parts = data.output.flatMap(item => item.content ?? []);
  if (data.status !== "completed" || parts.length !== 1 || parts[0].type !== "output_text") {
    throw new Error("REPLAY_FAILED");
  }
  return readScript(JSON.parse(parts[0].text ?? ""), brief);
}
