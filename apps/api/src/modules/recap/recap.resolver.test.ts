import { expect, it, vi } from "vitest";
import type { GraphQLContext } from "../../graphql/context.js";
import { recapResolvers } from "./recap.resolver.js";

vi.mock("../../config/env.js", () => ({ env: { DAYLO_RENEWAL_ENABLED: true } }));

it("AI 키가 없으면 공용 한도를 차감하기 전에 회고 생성을 중단한다", async () => {
  const transaction = vi.fn();
  const ctx = { userId: "u", request: { headers: { authorization: "Bearer fixture" } }, prisma: { $transaction: transaction } };
  await expect(recapResolvers.Mutation.generateDailyRecap(null, { dateKey: "2026-12-12" }, ctx as unknown as GraphQLContext))
    .rejects.toMatchObject({ extensions: { code: "RECAP_UNAVAILABLE" } });
  expect(transaction).not.toHaveBeenCalled();
});
