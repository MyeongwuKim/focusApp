import { describe, expect, it } from "vitest";
import { activeSessionFilter, sessionDigest, sessionExpiry } from "./session-token.js";

describe("세션 저장과 갱신 상한", () => {
  it("저장용 해시를 인증값으로 허용하지 않는다", () => {
    const digest = sessionDigest("fixture-session")!;
    expect(digest).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(sessionDigest(digest)).toBeNull();
    expect(sessionDigest("")).toBeNull();
  });

  it("30일씩 갱신해도 최초 발급 후 90일에는 인증과 알림을 함께 중단한다", () => {
    const issued = new Date("2026-01-01T00:00:00Z");
    const day = 86_400_000;
    expect(sessionExpiry(issued, issued.getTime(), 30).getTime()).toBe(issued.getTime() + 30 * day);
    const expires = sessionExpiry(issued, issued.getTime() + 85 * day, 30);
    expect(expires.getTime()).toBe(issued.getTime() + 90 * day);
    expect(activeSessionFilter(expires)).toEqual({ expiresAt: { gt: expires }, createdAt: { gt: issued } });
  });
});
