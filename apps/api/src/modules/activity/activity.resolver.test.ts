import { describe, expect, it, vi } from "vitest";
import type { GraphQLContext } from "../../graphql/context.js";
import { activityResolvers } from "./activity.resolver.js";

const dates = activityResolvers.Query.activityDates;
const monthKey = "2026-12";

describe("활동 날짜 인덱스", () => {
  it("로그인과 대상 월 확인 전에는 저장소를 읽지 않는다", async () => {
    await expect(dates(null, { monthKey }, { userId: null } as GraphQLContext)).rejects.toMatchObject({ extensions: { code: "UNAUTHORIZED" } });
    await expect(dates(null, { monthKey: "2026-13" }, { userId: "u" } as GraphQLContext)).rejects.toThrow("INVALID_MONTH");
  });

  it("본인의 할 일·원문·이월·저장 회고 날짜만 중복 없이 최신순으로 합친다", async () => {
    const prisma = {
      dailyLog: { findMany: vi.fn().mockResolvedValue([{ dateKey: "2026-12-01" }]) },
      thoughtRecord: { findMany: vi.fn().mockResolvedValue([{ recordedDateKey: "2026-12-02" }]) },
      todoCarry: { findMany: vi.fn().mockResolvedValue([{ dateKey: "2026-12-03" }]) },
      dailyRecap: { findMany: vi.fn().mockResolvedValue([{ dateKey: "2026-12-04" }, {dateKey:"2026-12-02"}]) },
    };
    expect(await dates(null, { monthKey }, { userId:"u", prisma } as unknown as GraphQLContext))
      .toEqual(["2026-12-04", "2026-12-03", "2026-12-02", "2026-12-01"]);
    for (const model of Object.values(prisma)) {
      expect(model.findMany.mock.calls[0][0].where.userId).toBe("u");
      expect(Object.keys(model.findMany.mock.calls[0][0].select)).toHaveLength(1);
    }
  });
});

it("저장소 오류에 포함된 사용자 기록을 응답에 노출하지 않는다", async () => {
  const empty = { findMany: async () => [] };
  const prisma = {
    dailyLog: empty, todoCarry: empty, dailyRecap: empty,
    thoughtRecord: { findMany: async () => { throw new Error("private record"); } },
  };
  await expect(dates(null, { monthKey }, { userId: "u", prisma } as unknown as GraphQLContext))
    .rejects.toMatchObject({ message: "활동 날짜를 불러오지 못했어요.", extensions: { code: "ACTIVITY_ERROR" } });
});

it("월간 회고 표시는 로그인한 사용자의 해당 월에 생성된 회고 날짜만 노출한다", async () => {
  const { recapDates } = activityResolvers.Query;
  const findMany = vi.fn().mockResolvedValue([{ dateKey: "2026-12-04" }, { dateKey: "2026-12-18" }]);
  const ctx = { userId: "u", prisma: { dailyRecap: { findMany } } } as unknown as GraphQLContext;
  await expect(recapDates(null, { monthKey }, { ...ctx, userId: null })).rejects.toMatchObject({ extensions: { code: "UNAUTHORIZED" } });
  await expect(recapDates(null, { monthKey: "2026-00" }, ctx)).rejects.toThrow("INVALID_MONTH");
  expect(findMany).not.toHaveBeenCalled();
  await expect(recapDates(null, { monthKey }, ctx)).resolves.toEqual(["2026-12-18", "2026-12-04"]);
  expect(findMany).toHaveBeenCalledWith({
    where: { userId: "u", dateKey: { gte: "2026-12-01", lte: "2026-12-31" }, generatedAt: { not: null } },
    select: { dateKey: true },
  });
});
