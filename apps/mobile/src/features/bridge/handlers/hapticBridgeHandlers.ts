import { readBridgePayloadRecord, readBridgeRequestId, readBridgeType, type ParsedBridgeMessage } from "../types";

export type HapticEvent = "check" | "pop" | "selection" | "flow";

const MAX_RECENT_REQUESTS = 128;
const BURST_INTERVAL_MS = 55;

function isHapticEvent(event: unknown): event is HapticEvent {
  return event === "check" || event === "pop" || event === "selection" || event === "flow";
}

/**
 * 사용자의 확정 동작만 햅틱으로 전달한다. 같은 요청을 다시 받거나 입력이 지나치게
 * 짧은 간격으로 반복되면 무시하고, 지원되지 않는 환경에서도 웹 동작은 계속된다.
 * 요청 ID는 브릿지 생명주기 동안 제한된 개수만 기억한다.
 */
export function createHapticBridgeHandler(deps: {
  isAvailable: () => boolean;
  perform: (event: HapticEvent) => Promise<void>;
  now?: () => number;
}) {
  const seenRequests = new Set<string>();
  let lastFeedbackAt: number | null = null;

  return async (message: ParsedBridgeMessage): Promise<boolean> => {
    if (readBridgeType(message) !== "REST_HAPTIC_REQUEST") {
      return false;
    }

    const requestId = readBridgeRequestId(message);
    const event = readBridgePayloadRecord(message)?.event;
    if (!requestId || requestId.length > 128 || !isHapticEvent(event) || seenRequests.has(requestId)) {
      return true;
    }

    seenRequests.add(requestId);
    if (seenRequests.size > MAX_RECENT_REQUESTS) {
      const oldest = seenRequests.values().next().value;
      if (oldest !== undefined) seenRequests.delete(oldest);
    }

    if (!deps.isAvailable()) return true;

    const now = (deps.now ?? Date.now)();
    if (lastFeedbackAt !== null && now >= lastFeedbackAt && now - lastFeedbackAt < BURST_INTERVAL_MS) {
      return true;
    }
    lastFeedbackAt = now;

    try {
      await deps.perform(event);
    } catch {
      // 햅틱 실패는 웹의 저장·선택 동작 실패를 의미하지 않는다.
    }
    return true;
  };
}
