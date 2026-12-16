// 명시적 --live 실행에서만 합성 일기를 전송한다. 원문, 모델 응답 및 인증 정보는 출력하지 않는다.
import { readFileSync } from "node:fs";
import { extractThought } from "../../src/modules/thought/thought-extraction.ts";
import { cases, planningCases } from "./cases.mjs";
import { score } from "./score.mjs";

const original = JSON.parse(readFileSync(new URL("./baseline.json", import.meta.url))).join(" ");

const versions = ["baseline", "current"];
const [flag, version, ...ids] = process.argv.slice(2);
const manualPlanning = version === "planning";
const samples = manualPlanning ? planningCases : cases;
const models = manualPlanning ? [process.env.OPENAI_THOUGHT_MODEL || "gpt-6-luna"] : ["gpt-6-luna", "gpt-4.1-mini"];
if (models.some(model => !model) || flag !== "--live" || !process.env.OPENAI_API_KEY || (version && !manualPlanning && !versions.includes(version)) ||
    ids.some(id => !samples.some(c => c.id === id))) throw Error("Use --live [baseline|current|planning] [case IDs] with OPENAI_API_KEY");

async function run(model, variant, sample) {
  const record = { model, variant, id: sample.id };
  let raw;
  const fetcher = async (url, init) => {
    const body = JSON.parse(init.body);
    if (variant === "baseline") body.input[0].content = original;
    const start = performance.now();
    const response = await fetch(url, { ...init, body: JSON.stringify(body) });
    record.status = response.status;
    const data = await response.clone().json();
    record.ms = Math.round(performance.now() - start);
    if (!response.ok) {
      record.error = data.error?.code ?? "HTTP_ERROR";
      return response;
    }
    record.input = data.usage?.input_tokens;
    record.output = data.usage?.output_tokens;
    const text = data.output_text ?? data.output?.flatMap(part => part.content ?? []).find(part => part.type === "output_text")?.text;
    if (text) raw = JSON.parse(text).items;
    return response;
  };
  try {
    const items = await extractThought(sample.context, { manualPlanning, model, apiKey: process.env.OPENAI_API_KEY, fetcher });
    record.accepted = items.length;
    const local = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: sample.context.timezone,
    });
    const mapped = items.map(item => {
      const sourceText = sample.context.sourceText.slice(item.start, item.end);
      let sourceOccurrence = 1;
      for (let pos = sample.context.sourceText.indexOf(sourceText); pos >= 0 && pos < item.start;
           pos = sample.context.sourceText.indexOf(sourceText, pos + 1)) sourceOccurrence++;
      return { title: item.title, sourceText, sourceOccurrence, inferred: item.inferred,
        explicitDate: manualPlanning ? item.explicitDate : item.dateKey,
        explicitTime: item.scheduledStartAt ? local.format(item.scheduledStartAt) : null };
    });
    record.validated = score(sample, mapped);
  } catch (error) {
    record.error ??= ["AI_TIMEOUT", "INVALID_EXTRACTION", "AI_REQUEST_FAILED"].includes(error.message)
      ? error.message : "EVALUATION_ERROR";
  }
  if (Array.isArray(raw)) Object.assign(record, score(sample, raw));
  console.log(JSON.stringify(record));
  return record;
}

const stopped = new Set();
for (const sample of samples.filter(c => !ids.length || ids.includes(c.id))) {
  for (const variant of version ? [version] : versions) {
    await Promise.all(models.filter(m => !stopped.has(m)).map(async model => {
      const row = await run(model, variant, sample);
      if (row.error) process.exitCode = 1;
      if (!row.status || [401, 403, 404, 429].includes(row.status)) stopped.add(model);
    }));
  }
}
