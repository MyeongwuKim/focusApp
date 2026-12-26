import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { dayloHistory, dayloSearch } from "./daylo-discovery.js";

describe("개인 기록 조회", () => {
  it("빈 검색어, 긴 검색어, 잘못된 커서와 날짜는 기록 조회 전에 거절한다", async () => {
    const db = {} as PrismaClient;
    for (const term of [" ", "가".repeat(81), "a\0b"]) {
      await expect(dayloSearch(db, "u", term)).rejects.toThrow("INVALID_SEARCH");
    }
    await expect(dayloSearch(db, "u", "제목", "invalid")).rejects.toThrow("INVALID_ARCHIVE_CURSOR");
    await expect(dayloHistory(db, "u", "2026-02-29", "Asia/Seoul")).rejects.toThrow("INVALID_DATE_RANGE");
    await expect(dayloHistory(db, "u", "2026-01-01", "invalid")).rejects.toThrow("INVALID_DATE_RANGE");
  });

  it("한쪽 날짜만 있거나 존재하지 않는 날짜, 역전된 기간은 검색하지 않는다", async () => {
    const db = {} as PrismaClient;
    const day = "2026-03-01";
    for (const dates of [
      { from: day }, { through: day, from: null }, { from: "", through: "" },
      { from: "0000-01-01", through: day }, { from: "2026-02-29", through: day },
      { from: day, through: "2026-03-32" }, { from: day, through: "2026-02-28" },
    ]) {
      await expect(dayloSearch(db, "u", "책", null, dates)).rejects.toThrow("INVALID_DATE_RANGE");
    }
  });

  it("커서가 월 범위를 넓히지 않고 같은 날의 다음 행을 허용한다", async () => {
    const aggregateRaw = vi.fn().mockResolvedValue([]);
    const db = { thoughtRecord: { aggregateRaw } } as unknown as PrismaClient;
    const dates = { from: "2028-02-01", through: "2028-02-29" };
    for (const dateKey of ["2028-02-18", "2028-03-01"]) {
      const cursor = Buffer.from(JSON.stringify({ dateKey, kind: "todo", id: "last" })).toString("base64url");
      await dayloSearch(db, "owner", "책", cursor, dates);
      const range = { $gte: dates.from, $lte: dateKey < dates.through ? dateKey : dates.through };
      const { pipeline } = aggregateRaw.mock.lastCall![0];
      expect(pipeline[0].$match).toEqual({ userId: "owner", recordedDateKey: range });
      expect(pipeline.find((stage: { $unionWith?: unknown }) => stage.$unionWith).$unionWith.pipeline[0].$match)
        .toEqual({ userId: "owner", dateKey: range });
    }
  });

  it("완료한 현지 시각과 실제 집중 시간만 계산하고 회고 제안은 이월로 세지 않는다", async () => {
    const dateKey = "2026-02-25";
    const base = { done: true, content: "합성 데이터", completedAt: null, actualFocusSeconds: null };
    const logs = vi.fn().mockResolvedValue([{ dateKey, todos: [
      { ...base, id: "time", completedAt: new Date("2026-02-25T15:45:00Z"), actualFocusSeconds: 720 },
      { ...base, id: "missing" },
      { ...base, id: "pending", done: false, actualFocusSeconds: 900 },
      { ...base, id: "skip", done: false },
    ] }]);
    const moves = vi.fn().mockResolvedValue([
      { items: [{ id: "pending", pageId: "p", index: 0 }, { id: "skip", sourceTodoId: "other" }] },
      { items: [{ id: "pending", pageId: "q", index: 2 }, { id: "missing", sourceThoughtId: "other" }] },
    ]);
    const db = { dailyLog: { findMany: logs }, todoCarry: { findMany: moves } } as unknown as PrismaClient;
    const result = await dayloHistory(db, "owner", dateKey, "Asia/Seoul");
    expect(result).toMatchObject([
      { todoId: "time", dateKey, completedDateKey: "2026-02-26", completedHour: 0, focusMinutes: 12, carryCount: 0 },
      { todoId: "missing", completedDateKey: null, completedHour: null, focusMinutes: null, carryCount: 0 },
      { todoId: "pending", completedDateKey: null, completedHour: null, focusMinutes: null, carryCount: 2, done: false },
    ]);
    const [utc] = await dayloHistory(db, "owner", dateKey, "UTC");
    expect(utc).toMatchObject({ dateKey, completedDateKey: "2026-02-25", completedHour: 15 });
    const range = { userId: "owner", dateKey: { gte: "2026-01-01", lte: dateKey } };
    expect(logs.mock.calls[0][0].where).toMatchObject(range);
    expect(moves.mock.calls[0][0].where).toMatchObject({ ...range, undone: false });
  });
});
