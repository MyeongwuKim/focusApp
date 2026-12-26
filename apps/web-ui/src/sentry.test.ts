import { expect, it } from "vitest";
import { sanitizeEvent } from "./sentry";

it("오류 수집 시 쿼리 키·로그·요청 URL·사용자 원문을 보내지 않는다", () => {
  const value = "private-fixture";
  const event = sanitizeEvent({
    type: undefined,
    tags: { error_source: "query", token: value },
    breadcrumbs: [{ message: value }],
    contexts: { react_query: { key: ["me", value] } },
    request: { url: value },
    user: { email: value },
    exception: { values: [{ type: "TypeError", value, stacktrace: {
      frames: [{ filename: "file:///app/app.js?token=" + value, lineno: 33, vars: { token: value } }],
    } }] },
  });
  expect(JSON.stringify(event)).not.toContain(value);
  expect(event.tags).toEqual({ error_source: "query" });
  expect(event.exception?.values?.[0].stacktrace?.frames?.[0]).toMatchObject({ filename: "app.js", lineno: 33 });
});
