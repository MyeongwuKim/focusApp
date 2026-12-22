import type { ThoughtRecord } from "@prisma/client";
import type { ThoughtRepository, ThoughtOwner } from "./thought.repository.js";
import { hasSelfCorrection, type ExtractedThoughtItem, type ExtractionContext } from "./thought-extraction.js";

const conversionErrors = new Set([
  "AI_NOT_CONFIGURED", "AI_TIMEOUT", "AI_REQUEST_FAILED", "INVALID_THOUGHT", "INVALID_EXTRACTION",
  "THOUGHT_TARGET_CHANGED", "THOUGHT_EXPIRED", "DAILY_LOG_CONFLICT", "UNAUTHORIZED",
]);

type ConvertRepository = Pick<ThoughtRepository, "claim" | "commit" | "fail">;

/** Dedupe/lease가 확보된 원문만 AI로 전송하며 확정된 결과만 데이터에 반영한다. */
export class ThoughtService {
  constructor(private readonly repository: ConvertRepository, private readonly extractor: (input: ExtractionContext) => Promise<ExtractedThoughtItem[]>) {}

  async convert(owner: ThoughtOwner, id: string, reviewCorrections = false, classify = false, reviewEmpty = false, includeHistory = false): Promise<ThoughtRecord> {
    const { record, attemptId } = await this.repository.claim(owner, id);
    if (!attemptId) return record;
    try {
      const result = await this.extractor({
        sourceText: record.sourceText, recordedDateKey: record.recordedDateKey,
        targetDateKey: record.targetDateKey, timezone: record.timezone,
      });
      if (classify) {
        if (result.some(item => !item.classification)) throw new Error("INVALID_EXTRACTION");
        // 분류를 지원하는 앱은 명확한 행동도 사용자가 확인할 때까지 후보로만 보관한다.
        // 이전 번들은 선택할 구절이 없으면 확인 버튼을 사용할 수 없다.
        return await this.repository.commit(owner, id, attemptId, result, result.length > 0 || reviewEmpty, true, includeHistory ? record : undefined);
      }
      if (reviewCorrections && result.length && hasSelfCorrection(record.sourceText)) {
        return await this.repository.commit(owner, id, attemptId, result, true);
      }
      return await this.repository.commit(owner, id, attemptId, result);
    } catch (error) {
      const code = error instanceof Error && conversionErrors.has(error.message) ? error.message : "THOUGHT_SAVE_FAILED";
      // 이미 commit된 receipt가 있다면 repository가 해당 상태를 반환한다.
      return this.repository.fail(owner.userId, id, attemptId, code);
    }
  }
}
