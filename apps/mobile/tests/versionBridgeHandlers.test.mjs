import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { handleVersionBridgeMessage } = require("../src/features/bridge/handlers/versionBridgeHandlers.ts");

test("native capability information is additive to legacy version results", async () => {
  const results = [];
  const deps = {
    sendBridgeResult: (result) => results.push(result),
    getNativeAppVersion: () => "1.2.3",
    getStoredWebUiReleaseSnapshot: async () => ({ version: "2.0.0", channel: "dev" }),
    webUiReleaseChannel: "prod",
    platform: "ios",
  };
  const request = { type: "REST_APP_VERSION_INFO_REQUEST", requestId: "version-1" };
  assert.equal(await handleVersionBridgeMessage(request, deps), true);
  const legacyResult = {
    type: "REST_APP_VERSION_INFO_RESULT",
    requestId: "version-1",
    payload: { appVersion: "1.2.3", webUiVersion: "2.0.0", webUiChannel: "dev", platform: "ios" },
  };
  assert.deepEqual(results[0], legacyResult);
  assert.equal(await handleVersionBridgeMessage(request, { ...deps, capabilities: ["haptics"] }), true);
  assert.deepEqual(results[1], { ...legacyResult, payload: { ...legacyResult.payload, capabilities: ["haptics"] } });
});
