import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createHapticBridgeHandler } = require("../src/features/bridge/handlers/hapticBridgeHandlers.ts");

const request = (requestId, event) => ({
  type: "REST_HAPTIC_REQUEST",
  requestId,
  payload: { event },
});

test("confirmed haptic requests are consumed once per request ID", async () => {
  const events = [];
  const handle = createHapticBridgeHandler({
    isAvailable: () => true,
    perform: async (event) => { events.push(event); },
  });
  assert.equal(await handle(request("check-1", "check")), true);
  assert.equal(await handle(request("check-1", "check")), true);
  assert.equal(await handle({ type: "REST_TODO_VIEW_SYNC" }), false);
  assert.deepEqual(events, ["check"]);
});

test("unsupported and malformed requests are consumed without feedback", async () => {
  const events = [];
  let available = false;
  const handle = createHapticBridgeHandler({
    isAvailable: () => available,
    perform: async (event) => { events.push(event); },
  });

  assert.equal(await handle(request("1", "check")), true);
  available = true;
  assert.equal(await handle(request("", "selection")), true);
  assert.equal(await handle(request("2", "continuous")), true);
  assert.equal(await handle(request("x".repeat(129), "pop")), true);
  assert.deepEqual(events, []);
});

test("distinct confirmed actions are passed through, but bursts and replays are dropped", async () => {
  const events = [];
  let time = 0;
  const handle = createHapticBridgeHandler({
    isAvailable: () => true,
    perform: async (event) => { events.push(event); },
    now: () => time,
  });

  await handle(request("1", "check"));
  time = 10;
  await handle(request("2", "selection"));
  time = 100;
  await handle(request("2", "selection"));
  await handle(request("3", "pop"));
  time = 200;
  await handle(request("4", "flow"));
  assert.deepEqual(events, ["check", "pop", "flow"]);
});

test("a native haptic rejection is a harmless no-op and is not retried", async () => {
  let attempts = 0;
  const handle = createHapticBridgeHandler({
    isAvailable: () => true,
    perform: async () => { attempts++; throw new Error("not supported"); },
  });
  assert.equal(await handle(request("selection-1", "selection")), true);
  assert.equal(await handle(request("selection-1", "selection")), true);
  assert.equal(attempts, 1);
});
