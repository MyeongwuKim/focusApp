import assert from "node:assert/strict";
import test from "node:test";
import {createCaptureBridge} from "../src/features/bridge/handlers/captureBridge.ts";

test("계정 교체 전 발행된 응답과 이전 계정의 ACK를 차단한다", async () => {
  const pending = Promise.withResolvers();
  const requests = [];
  const replies = [];
  const bridge = createCaptureBridge(async input => {
    requests.push(input);
    return pending.promise;
  });
  bridge.authorize("one");
  const next = bridge.handle({type:"REST_CAPTURE_NEXT_REQUEST", requestId:"a", payload:{ownerId:"one"}}, m => replies.push(m));
  bridge.reset();
  bridge.authorize("two");
  pending.resolve({ok:true, item:{id:"1",text:"테스트",source:"share"}});
  await next;
  await bridge.handle({type:"REST_CAPTURE_ACK_REQUEST",requestId:"b",payload:{ownerId:"one",id:"1"}}, m => replies.push(m));
  assert.equal(requests.length,1);
  assert.deepEqual(replies.map(m => m.payload), [{ok:false,error:"UNAUTHORIZED"},{ok:false,error:"UNAUTHORIZED"}]);
});

test("받아쓰기는 한 번에 하나만 허용하고 문서를 닫으면 해당 요청만 취소한다", async () => {
  const pending = Promise.withResolvers();
  const requests = [];
  const replies = [];
  const bridge = createCaptureBridge(async input => {
    requests.push(input);
    if (input.action === "START") return pending.promise;
    if (input.action === "CANCEL") pending.resolve({ok:false,error:"CANCELLED"});
    return {ok:true};
  });
  bridge.authorize("one");
  const start = {type:"REST_DICTATION_START_REQUEST",requestId:"first",payload:{ownerId:"one"}};
  const send = m => replies.push(m.payload);
  const first = bridge.handle(start,send);
  const second = bridge.handle({...start,requestId:"second"},send);
  await bridge.handle({type:"REST_DICTATION_STOP_REQUEST",requestId:"stop",payload:{ownerId:"one",id:"old"}},send);
  bridge.reset();
  assert.deepEqual(requests.map(r=>[r.action,r.id]),[["START","first"],["CANCEL","first"]]);
  await Promise.all([first,second]);
  assert.deepEqual(replies.map(r=>r.error),["BUSY","FAILED","UNAUTHORIZED"]);
});
