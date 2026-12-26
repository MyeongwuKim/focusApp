import { expect, it, vi } from "vitest";
import { sanitizeEvent } from "./sentry.js";

vi.mock("../../config/env.js", () => ({ env: {} }));

it("알림 및 AI 요청 원문과 사용자 식별자는 오류 이벤트에서 제외한다", () => {
  const privateText = "private-marker";
  const event = sanitizeEvent({
    type: undefined,
    request: { data: privateText }, user: { id: privateText }, message: privateText,
    tags: { error_code: "TEST_FAILURE", graphql_operation: privateText },
    contexts: { graphql: { variables: privateText } },
    exception: { values: [{ value: privateText, stacktrace: { frames: [
      { filename: "handler.ts?" + privateText, lineno: 12, vars: { input: privateText } },
    ] } }] },
  });
  expect(JSON.stringify(event)).not.toContain(privateText);
  expect(event.tags?.error_code).toBe("TEST_FAILURE");
  expect(event.exception?.values?.[0].stacktrace?.frames?.[0].lineno).toBe(12);
});
