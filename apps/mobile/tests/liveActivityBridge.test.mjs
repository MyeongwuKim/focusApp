import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { routeWebViewBridgeMessage } = require("../src/features/bridge/routeWebViewBridgeMessage.ts");

test("잠금화면 반영 이후 늦게 도착한 시작·갱신·종료를 구분할 일지 버전을 유지한다", async () => {
  const calls = [];
  const deps = {focusLiveActivity: {
    startFocusLiveActivity: value => calls.push(value),
    updateFocusLiveActivity: value => calls.push(value),
    endFocusLiveActivity: value => calls.push(value),
  }};
  const item = {dateKey:"2026-12-15",todoId:"one"};
  for (const [action, revision] of [["START", 0], ["UPDATE", 11], ["END", 10]]) {
    await routeWebViewBridgeMessage({type:"REST_FOCUS_LIVE_ACTIVITY_" + action, payload:{...item, revision}}, deps);
  }
  assert.deepEqual(calls, [0, 11, 10].map(revision => ({...item, revision})));
});

test("Flow 설정과 종료는 구 집중 제어·ACK 채널을 바꾸지 않는다", async () => {
  const calls = [];
  const bridge = {focusLiveActivity: {
    syncFlow: value => calls.push(["flow",value]),
    ackFocusLiveActivityControlEvent: value => calls.push(["ack",value]),
    endFocusLiveActivity: value => calls.push(["end",value]),
  }};
  const send = (type,payload) => routeWebViewBridgeMessage({type,payload},bridge);
  const sync = "REST_FLOW_LIVE_ACTIVITY_SYNC";
  await send(sync, {ownerId:"",showTitles:true});
  await send(sync, {ownerId:"owner",showTitles:"false"});
  assert.deepEqual(calls, []);
  const hidden = {ownerId:"owner",showTitles:false};
  const ended = {...hidden,flow:null,endedSessionId:"session"};
  const ack = {eventId:"first"};
  const item = {dateKey:"2026-12-14",todoId:"one"};
  await send(sync, hidden);
  await send(sync, ended);
  await send("REST_FOCUS_LIVE_ACTIVITY_CONTROL_EVENT_ACK",ack);
  await send("REST_FOCUS_LIVE_ACTIVITY_END",item);
  assert.deepEqual(calls,[["flow",hidden],["flow",ended],["ack",ack],["end",item]]);
});

test("홈 위젯 공개 설정과 오늘 요약은 잠금화면 설정을 바꾸지 않는다", async () => {
  const entries = [];
  const deps = {focusLiveActivity: { syncWidget: value => entries.push(value) }};
  const send = payload => routeWebViewBridgeMessage({type: "REST_HOME_WIDGET_SYNC", payload}, deps);
  await send({ownerId:"", showTitles:true});
  await send({ownerId:"owner", showTitles:"false"});
  const hidden = {ownerId:"owner", showTitles:false};
  const empty = {...hidden, day:{dateKey:"2026-12-15", revision:0, todos:[]}};
  await send(hidden);
  await send(empty);
  assert.deepEqual(entries,[hidden,empty]);
});
