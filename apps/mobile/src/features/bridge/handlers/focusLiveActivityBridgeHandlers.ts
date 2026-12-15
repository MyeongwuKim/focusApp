import {
  readBridgePayloadRecord,
  readBridgeType,
  type ParsedBridgeMessage,
} from "../types";

export type FocusLiveActivityPayload = {
  todoId?: unknown;
  dateKey?: unknown;
  revision?: number;
  title?: unknown;
  startedAtMs?: unknown;
  deviationSeconds?: unknown;
  pausedAtMs?: unknown;
  isPaused?: unknown;
  targetFocusMinutes?: unknown;
  deepLink?: unknown;
  deepLinkPath?: unknown;
};

export type FocusLiveActivityControlEventAckPayload = {
  eventId?: unknown;
};

export type FocusLiveActivityBridgeHandlerDeps = {
  syncWidget: (payload: Record<string, unknown>) => Promise<unknown>;
  syncFlow: (payload: Record<string, unknown>) => Promise<unknown>;
  startFocusLiveActivity: (payload: FocusLiveActivityPayload) => Promise<unknown>;
  updateFocusLiveActivity: (payload: FocusLiveActivityPayload) => Promise<unknown>;
  endFocusLiveActivity: (payload: Pick<FocusLiveActivityPayload, "todoId" | "dateKey" | "revision">) => Promise<unknown>;
  ackFocusLiveActivityControlEvent: (payload: FocusLiveActivityControlEventAckPayload) => void;
};

export async function handleFocusLiveActivityBridgeMessage(
  parsedData: ParsedBridgeMessage,
  deps: FocusLiveActivityBridgeHandlerDeps
): Promise<boolean> {
  const messageType = readBridgeType(parsedData);
  if (!messageType) {
    return false;
  }

  if (messageType === "REST_FLOW_LIVE_ACTIVITY_SYNC" || messageType === "REST_HOME_WIDGET_SYNC") {
    const payload = readBridgePayloadRecord(parsedData);
    if (payload && typeof payload.showTitles === "boolean" &&
        typeof payload.ownerId === "string" && payload.ownerId.trim()) {
      if (messageType === "REST_HOME_WIDGET_SYNC") await deps.syncWidget(payload);
      else await deps.syncFlow(payload);
    }
    return true;
  }

  if (messageType === "REST_FOCUS_LIVE_ACTIVITY_START") {
    const payload = (readBridgePayloadRecord(parsedData) ?? {}) as FocusLiveActivityPayload;
    await deps.startFocusLiveActivity(payload);
    return true;
  }

  if (messageType === "REST_FOCUS_LIVE_ACTIVITY_UPDATE") {
    const payload = (readBridgePayloadRecord(parsedData) ?? {}) as FocusLiveActivityPayload;
    await deps.updateFocusLiveActivity(payload);
    return true;
  }

  if (messageType === "REST_FOCUS_LIVE_ACTIVITY_END") {
    const payload = (readBridgePayloadRecord(parsedData) ?? {}) as FocusLiveActivityPayload;
    await deps.endFocusLiveActivity({
      todoId: payload.todoId,
      dateKey: payload.dateKey,
      ...(payload.revision !== undefined ? { revision: payload.revision } : {}),
    });
    return true;
  }

  if (messageType === "REST_FOCUS_LIVE_ACTIVITY_CONTROL_EVENT_ACK") {
    const payload = (readBridgePayloadRecord(parsedData) ?? {}) as FocusLiveActivityControlEventAckPayload;
    deps.ackFocusLiveActivityControlEvent(payload);
    return true;
  }

  return false;
}
