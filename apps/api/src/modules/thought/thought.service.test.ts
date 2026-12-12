import { describe, expect, it, vi } from "vitest";
import type { ThoughtRecord } from "@prisma/client";
import { ThoughtService } from "./thought.service.js";

const owner = { userId: "test-user", sessionToken: "fixture" };
const record = { id: "record-1", sourceText: "책 읽기", recordedDateKey: "2026-12-11", targetDateKey: "2026-12-11", timezone: "Asia/Seoul", state: "processing" } as ThoughtRecord;

describe("ThoughtService conversion", () => {
  it("이미 처리됐거나 진행 중인 동일 작업을 다시 AI에 전송하지 않는다", async () => {
    const repository = { claim: vi.fn().mockResolvedValue({ record, attemptId: null }), commit: vi.fn(), fail: vi.fn() };
    const extractor = vi.fn();
    await expect(new ThoughtService(repository, extractor).convert(owner, record.id)).resolves.toBe(record);
    expect(extractor).not.toHaveBeenCalled();
    expect(repository.commit).not.toHaveBeenCalled();
  });

  it("검증된 결과는 동일 attempt의 commit에 전달한다", async () => {
    const result = [{ title: "책 읽기", start: 0, end: 4, dateKey: "2026-12-11", scheduledStartAt: null }];
    const committed = { ...record, state: "committed" };
    const repository = { claim: vi.fn().mockResolvedValue({ record, attemptId: "attempt-1" }), commit: vi.fn().mockResolvedValue(committed), fail: vi.fn() };
    const extractor = vi.fn().mockResolvedValue(result);
    await expect(new ThoughtService(repository, extractor).convert(owner, record.id)).resolves.toBe(committed);
    expect(repository.commit).toHaveBeenCalledWith(owner, record.id, "attempt-1", result);
  });

  it("AI 실패 시 생성 commit 없이 원본 기록을 실패 상태로 유지하며 상세 오류를 노출하지 않는다", async () => {
    const failed = { ...record, state: "failed" };
    const repository = { claim: vi.fn().mockResolvedValue({ record, attemptId: "attempt-1" }), commit: vi.fn(), fail: vi.fn().mockResolvedValue(failed) };
    const extractor = vi.fn().mockRejectedValue(new Error("private provider context"));
    await expect(new ThoughtService(repository, extractor).convert(owner, record.id)).resolves.toBe(failed);
    expect(repository.commit).not.toHaveBeenCalled();
    expect(repository.fail).toHaveBeenCalledWith(owner.userId, record.id, "attempt-1", "THOUGHT_SAVE_FAILED");
  });
});
