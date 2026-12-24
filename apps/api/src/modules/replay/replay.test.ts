import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readScript, scriptBrief, scriptInput, type ScriptInput } from "./replay-script.js";
import { registerReplayRoute } from "./replay.route.js";

const db = vi.hoisted(() => ({
  session: { updateMany: vi.fn(), findUnique: vi.fn() },
  user: { updateMany: vi.fn() },
  thoughtQuota: { findUnique: vi.fn(), upsert: vi.fn(), updateMany: vi.fn() },
}));
vi.mock("../../common/prisma.js", () => ({ prisma: { ...db, $transaction: (run: (tx: typeof db) => unknown) => run(db) } }));
vi.mock("../../config/env.js", () => ({ env: { OPENAI_API_KEY: "mock", OPENAI_MODEL: "mock", THOUGHT_DAILY_LIMIT: 2 } }));

const input: ScriptInput = {
  consent: true, period: "year", tone: "playful", style: "rewind", start: "2024-01-01", end: "2024-01-02",
  days: [{ done: 2, seconds: 0 }, { done: 1, seconds: 80 }],
  slots: (["cover", "months", "done", "focus", "streak", "best", "end"] as const).map(chapter => ({ chapter, ms: 3500 })),
};
const line = { chapter: "cover", evidence: 2, text: "중간 시상식을 시작합니다!" };
const brief = scriptBrief(input);
const reply = () => Response.json({
  status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify({ lines: [line] }) }] }],
});

describe("리플레이 대본", () => {
  it("동의, 날짜 범위, 데이터, 장면 순서를 검사하고 기록 원문을 거절한다", () => {
    expect(scriptInput.parse(input)).toEqual(input);
    for (const bad of [{ consent: false }, { end: "2024-01-03" }, { style: "pulse" }, { memo: "원문" },
      { slots: input.slots.slice(1) }, { slots: [...input.slots, input.slots.at(-1)] },
      { days: input.days.map(day => ({ ...day, title: "원문" })) }, { days: input.days.map(() => ({ done: 0, seconds: 0 })) }]) {
      expect(scriptInput.safeParse({ ...input, ...bad }).success).toBe(false);
    }
  });
  it.each([
    ["week", "2024-01-01", 6, false, false], ["week", "2024-01-01", 7, true, false],
    ["month", "2024-02-01", 28, false, false], ["month", "2024-02-01", 29, true, false],
    ["year", "2024-01-01", 335, false, false], ["year", "2024-01-01", 336, false, true],
    ["year", "2024-01-01", 366, true, true],
  ] as const)("기간 판정 %s %s %i일", (period, start, size, complete, yearEnd) => {
    const end = new Date(Date.parse(start) + (size - 1) * 86400000).toISOString().slice(0, 10);
    const days = Array(size).fill(input.days[0]);
    expect(scriptBrief(scriptInput.parse({ ...input, period, style: "swiss", start, end, days })))
      .toMatchObject({ complete, yearEnd });
  });
  it("근거가 있는 상을 최대 세 개만 택하고 검증한 문장만 반환한다", () => {
    expect(brief.slots.flatMap(s => s.award ?? [])).toEqual(["몰입상", "꾸준함상", "하루 최다 완료상"]);
    expect(scriptBrief({ ...input, tone: "plain" }).slots.some(s => s.award)).toBe(false);
    expect(readScript({ lines: [line, { ...line, chapter: "best" },
      { ...line, chapter: "days", text: "좋아요." },
      { ...line, chapter: "streak", text: "꾸준함상!" },
      { ...line, chapter: "focus", text: "잘했어요." },
      { ...line, chapter: "months", text: "세 번 만났어요." },
      { ...line, chapter: "end", text: "한 해 동안 수고했어요." },
    ] }, brief)).toEqual({ lines: [{ chapter: "cover", text: line.text }] });
    expect(() => readScript({ lines: [{ ...line, text: "3일째예요." }] }, brief)).toThrow();
  });
});

describe("POST /api/replay/script", () => {
  let app: ReturnType<typeof Fastify>;
  let owner: string;
  const provider = vi.fn<typeof fetch>();
  const send = (payload: object = input) => app.inject({
    method: "POST", url: "/api/replay/script", headers: { authorization: "Bearer mock-session" }, payload,
  });
  beforeEach(() => {
    owner = "mock-owner";
    app = Fastify();
    registerReplayRoute(app, () => owner);
    db.user.updateMany.mockResolvedValue({ count: 1 });
    db.session.updateMany.mockResolvedValue({ count: 1 });
    db.session.findUnique.mockImplementation(async () => ({ userId: owner, expiresAt: new Date(Date.now() + 10000) }));
    provider.mockImplementation(async () => reply());
    vi.stubGlobal("fetch", provider);
  });
  afterEach(async () => { await app.close(); vi.unstubAllGlobals(); vi.useRealTimers(); });
  it("인증·동의·사용량 제한 실패 시 외부로 요청하지 않는다", async () => {
    owner = "";
    expect((await send()).statusCode).toBe(401);
    owner = "mock-owner";
    expect((await send({ ...input, consent: false })).statusCode).toBe(400);
    db.thoughtQuota.findUnique.mockResolvedValue({ count: 2, dayKey: new Date().toISOString().slice(0, 10) });
    expect((await send()).statusCode).toBe(429);
    expect(provider).not.toHaveBeenCalled();
  });
  it("계정별 요청을 합치고 모델에는 집계만 전달하며 성공한 대본만 하루 동안 재사용한다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    provider.mockImplementationOnce(async () => {
      await new Promise(resolve => setTimeout(resolve, 10));
      return reply();
    });
    const results = await Promise.all([send(), send()]);
    expect(results.map(r => r.statusCode)).toEqual([200, 200]);
    expect((await send()).json()).toEqual({ lines: [{ chapter: "cover", text: line.text }] });
    expect(provider).toHaveBeenCalledTimes(1);
    const payload = String(provider.mock.calls[0][1]?.body);
    expect(payload).not.toMatch(/mock-owner|mock-session|2024-01/);
    expect(JSON.parse(payload).store).toBe(false);
    expect(JSON.parse(JSON.parse(payload).input[1].content)).toEqual(JSON.parse(JSON.stringify(brief)));
    owner = "another-owner";
    await send();
    vi.setSystemTime(Date.now() + 86400001);
    await send();
    expect(provider).toHaveBeenCalledTimes(3);
  });
  it("실패 시 사용 잠금을 해제하고 만료된 세션에는 대본을 주지 않는다", async () => {
    provider.mockRejectedValueOnce(new Error("private"));
    const failed = await send();
    expect(failed.statusCode).toBe(503);
    expect(failed.body).not.toContain("private");
    expect(db.thoughtQuota.updateMany).toHaveBeenCalledTimes(1);
    db.session.findUnique.mockResolvedValueOnce(null);
    expect((await send()).statusCode).toBe(401);
    expect((await send()).statusCode).toBe(200);
    expect(provider).toHaveBeenCalledTimes(3);
  });
});
