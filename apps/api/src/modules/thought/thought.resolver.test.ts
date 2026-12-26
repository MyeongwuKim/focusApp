import { expect, it, vi } from "vitest";
import type { GraphQLContext } from "../../graphql/context.js";
import { thoughtResolvers } from "./thought.resolver.js";

const create = vi.hoisted(() => vi.fn());
const saveResumeNote = vi.hoisted(() => vi.fn());
vi.mock("../../config/env.js", () => ({ env: {} }));
vi.mock("./thought.repository.js", () => ({
  ThoughtRepository: class { create = create; saveResumeNote = saveResumeNote; },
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

it("개인화와 검색은 로그인 없이 읽을 수 없고 다음 행동 저장에는 유효한 세션이 필요하다", async () => {
  const ctx = { userId: null, request: { headers: {} } } as unknown as GraphQLContext;
  const { Query, Mutation } = thoughtResolvers;
  for (const result of [
    Query.dayloSearch(null, { text: "비공개" }, ctx),
    Query.dayloHistory(null, { through: "2026-01-01", timezone: "Asia/Seoul" }, ctx),
    Mutation.saveTodoResumeNote(null, { todoId: "item", text: "비공개", expectedText: "", dateKey: "2026-01-01" }, { ...ctx, userId: "u" }),
  ]) {
    await expect(result).rejects.toMatchObject({ extensions: { code: "UNAUTHORIZED" } });
  }
  expect(saveResumeNote).not.toHaveBeenCalled();
});

it("이월 또는 동시 편집 시 메모를 노출하지 않는 고정된 오류를 반환한다", async () => {
  const ctx = { userId: "u", request: { headers: { authorization: "Bearer fixture" } } } as unknown as GraphQLContext;
  saveResumeNote.mockRejectedValueOnce(new Error("RESUME_NOTE_CONFLICT"));
  const args = { todoId: "item", text: "수정본", expectedText: "원본", dateKey: "2026-01-01" };
  await expect(thoughtResolvers.Mutation.saveTodoResumeNote(null, args, ctx)).rejects.toMatchObject({
    message: "할 일의 날짜나 메모가 바뀌었어요. 다시 열어 확인해 주세요.", extensions: { code: "RESUME_NOTE_CONFLICT" },
  });
  expect(saveResumeNote).toHaveBeenCalledWith({ userId: "u", sessionToken: "fixture" }, "item", "수정본", "원본", args.dateKey);
});

it("검색은 종류와 기간을 같이 적용하며 조건을 생략하거나 null로 보내면 동일하게 조회한다", async () => {
  const aggregateRaw = vi.fn().mockResolvedValue([]);
  const ctx = { userId: "u", prisma: { thoughtRecord: { aggregateRaw } } } as unknown as GraphQLContext;
  const search = thoughtResolvers.Query.dayloSearch;
  const text = "할 일";
  await search(null, { text }, ctx);
  await search(null, { text, filter: null, from: null, through: null }, ctx);
  expect(aggregateRaw.mock.calls[0]).toEqual(aggregateRaw.mock.calls[1]);
  const from = "2026-12-01", through = "2026-12-31";
  await search(null, { text, filter: "DONE", from, through }, ctx);
  const { pipeline } = aggregateRaw.mock.lastCall![0];
  expect(pipeline[0].$match).toEqual({ userId: "u", recordedDateKey: { $gte: from, $lte: through } });
  expect(pipeline).toContainEqual({ $match: expect.objectContaining({ "rows.kind": "todo", "rows.done": true }) });
  await expect(search(null, { text, through }, ctx)).rejects.toMatchObject({ extensions: { code: "INVALID_DATE_RANGE" } });
  expect(aggregateRaw).toHaveBeenCalledTimes(3);
});

it("검색 저장소 오류는 검색어나 예외 원문 없이 반환하고 로그도 고정 코드만 사용한다", async () => {
  const warn = vi.fn();
  const aggregateRaw = vi.fn().mockRejectedValue(new Error("검색어 본문"));
  const ctx = {
    userId: "u", request: { id: "r", log: { warn } }, prisma: { thoughtRecord: { aggregateRaw } },
  } as unknown as GraphQLContext;
  await expect(thoughtResolvers.Query.dayloSearch(null, { text: "검색어 본문" }, ctx)).rejects.toMatchObject({
    message: "기록을 처리하지 못했어요. 다시 시도해 주세요.", extensions: { code: "THOUGHT_INTERNAL_ERROR" },
  });
  expect(warn).toHaveBeenCalledWith({ requestId: "r", errorCode: "THOUGHT_INTERNAL_ERROR" }, "thought operation failed");
});
