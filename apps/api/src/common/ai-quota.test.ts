import Fastify from "fastify";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { registerStatsCommentaryRoute } from "../modules/stats/stats-commentary.route.js";
import { registerHandwritingRecognitionRoute } from "../modules/handwriting/handwriting-recognition.route.js";
import { registerMotivationMessageRoute } from "../modules/motivation/motivation-message.route.js";

const db = vi.hoisted(() => ({
  session: { findUnique: vi.fn(), updateMany: vi.fn() },
  user: { updateMany: vi.fn() },
  dailyLog: { findUnique: vi.fn() },
  thoughtQuota: { findUnique: vi.fn(), upsert: vi.fn(), updateMany: vi.fn() },
}));
vi.mock("./prisma.js", () => ({ prisma: { ...db, $transaction: (run: (tx: typeof db) => unknown) => run(db) } }));
vi.mock("../config/env.js", () => ({ env: { OPENAI_API_KEY: "test", THOUGHT_DAILY_LIMIT: 2 } }));

const stats = {
  period: { preset: "week", start: "2026-01-01", end: "2026-01-07", days: 7 },
  totals: { doneCount: 1, incompleteCount: 1, focusMinutes: 1, restMinutes: 1 },
  rates: { completionRate: 50, incompleteRate: 50 }, frequentIncompleteTasks: [],
  meta: { activeDays: 1, daysWithTodos: 1, daysWithFocus: 1, daysWithIncomplete: 1,
    firstActiveDate: null, lastActiveDate: null, dataCoverageRate: 10, avgDonePerActiveDay: 1, avgIncompletePerActiveDay: 1 },
};
const cases = [
  { method: "GET", url: "/api/motivation/message" },
  { method: "POST", url: "/api/stats/commentary", payload: stats },
  { method: "POST", url: "/api/handwriting/recognize", payload: { imageDataUrl: "data:image/png;base64,aGVsbG8=" } },
] as const;

let app: ReturnType<typeof Fastify>;
const provider = vi.fn<typeof fetch>();
beforeEach(async () => {
  app = Fastify();
  await registerStatsCommentaryRoute(app, () => "fixture");
  await registerHandwritingRecognitionRoute(app);
  await registerMotivationMessageRoute(app);
  db.session.findUnique.mockResolvedValue({ userId: "fixture", expiresAt: new Date(Date.now() + 60000) });
  db.session.updateMany.mockResolvedValue({ count: 1 });
  db.user.updateMany.mockResolvedValue({ count: 1 });
  db.dailyLog.findUnique.mockResolvedValue(null);
  provider.mockImplementation(async () => new Response("private-provider-message", { status: 500 }));
  vi.stubGlobal("fetch", provider);
});
afterEach(async () => { await app.close(); vi.unstubAllGlobals(); });

it.each(cases)("$url 인증과 잔여 한도를 확인하고 실패한 요청도 잠금을 해제한다", async (route) => {
  const send = () => app.inject({ ...route, headers: { authorization: "Bearer mock" } });
  expect((await app.inject(route)).statusCode).toBe(401);
  db.thoughtQuota.findUnique.mockResolvedValueOnce({ dayKey: new Date().toISOString().slice(0, 10), count: 2 });
  expect((await send()).statusCode).toBe(429);
  db.thoughtQuota.findUnique.mockResolvedValueOnce({ leaseUntil: new Date(Date.now() + 60_000) });
  expect((await send()).statusCode).toBe(429);
  expect(provider).not.toHaveBeenCalled();
  const response = await send();
  expect(response.statusCode).toBe(502);
  expect(response.body).not.toContain("private-provider-message");
  const request = provider.mock.calls[0][1]!;
  expect(JSON.parse(String(request.body)).store).toBe(false);
  expect(request.signal).toBeDefined();
  expect(db.thoughtQuota.upsert).toHaveBeenCalledTimes(1);
  expect(db.thoughtQuota.updateMany).toHaveBeenCalledTimes(1);
});
