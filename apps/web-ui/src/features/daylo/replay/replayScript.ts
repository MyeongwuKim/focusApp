import { buildAuthHeaders } from "../../../api/authHeaders";
import { assertCurrentAuthSession, captureAuthSession } from "../../../api/authSession";
import { fetchWithBackendStatus } from "../../../api/backendConnectivity";
import { getApiOrigin } from "../../../api/graphqlEndpoint";
import type { Tone } from "./narration";
import type { ReplayTheme } from "./replayScore";
import type { Chapter, timelineFor } from "./story";
import type { Period, useReplay } from "./useReplay";

export type ScriptLines = Partial<Record<Chapter, string>>;

/** 렌더링에 쓰는 제목, 원문, 사용자 식별자가 요청 본문에 섞이지 않도록 허용된 수치만 추린다. */
export function scriptInput(data: Pick<ReturnType<typeof useReplay>, "start" | "end" | "days">,
  period: Period, style: ReplayTheme, tone: Tone, cues: ReturnType<typeof timelineFor>, length: number) {
  return {
    period, style, tone, start: data.start, end: data.end,
    days: data.days.map(({ done, seconds }) => ({ done, seconds: Math.round(seconds) })),
    slots: cues.map(({ chapter, at }, i) => ({
      chapter, ms: Math.round(((cues[i + 1]?.at ?? length) - at) * 1000),
    })),
  };
}
export type ScriptInput = ReturnType<typeof scriptInput>;

/** 허용된 장면에 해당하는 짧은 대사만 덮어쓰고 나머지는 기본 대본을 유지한다. */
export async function requestScript(input: ScriptInput, signal: AbortSignal) {
  const session = captureAuthSession();
  const response = await fetchWithBackendStatus(getApiOrigin() + "/api/replay/script", {
    method: "POST", headers: buildAuthHeaders(), signal, redirect: "error",
    body: JSON.stringify({ ...input, consent: true }),
  });
  if (response.status === 429) throw new Error("REPLAY_LIMIT");
  if (!response.ok) throw new Error("REPLAY_SCRIPT_FAILED");
  const result = await response.json();
  assertCurrentAuthSession(session);
  if (!Array.isArray(result?.lines)) throw new Error("REPLAY_SCRIPT_INVALID");
  const lines: ScriptLines = {};
  const used = new Set<string>();
  for (const { chapter } of input.slots) {
    const value = result.lines.find((item: { chapter?: unknown } | null) => item?.chapter === chapter)?.text;
    if (typeof value !== "string") continue;
    const text = value.trim();
    if (!text || text.length > (chapter === "end" ? 20 : 24) || /[\r\n<>]/.test(text) || used.has(text)) continue;
    lines[chapter] = text;
    used.add(text);
  }
  if (!used.size) throw new Error("REPLAY_SCRIPT_EMPTY");
  return lines;
}
