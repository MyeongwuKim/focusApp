import { expect, it, vi } from "vitest";
import type { GraphQLContext } from "../../graphql/context.js";
import { thoughtResolvers } from "./thought.resolver.js";

const create = vi.hoisted(() => vi.fn());
vi.mock("../../config/env.js", () => ({ env: {} }));
vi.mock("./thought.repository.js", () => ({
  ThoughtRepository: class { create = create; },
  recordView: (record: unknown) => record,
}));

it("별도 기능 설정 없이 인증된 사용자의 원문을 저장소에 전달한다", async () => {
  const input = {
    clientRecordId: "a0d056fa-a48c-4cda-8b74-e18476878427", sourceText: "테스트 메모",
    recordedDateKey: "2026-12-13", targetDateKey: "2026-12-13", timezone: "Asia/Seoul", mode: "current",
  };
  const ctx = { userId: "u", request: { headers: { authorization: "Bearer fixture" } } };
  create.mockResolvedValueOnce({ id: "saved" });
  await expect(thoughtResolvers.Mutation.createThought(null, { input }, ctx as unknown as GraphQLContext))
    .resolves.toEqual({ id: "saved" });
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ userId: "u" }), { ...input, targetPageId: null });
});
