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

test("받아쓰기 진행 정보는 시작한 문서에만 전달하고 중지 후 최종 문장만 받는다", async () => {
  const pending = Promise.withResolvers();
  const replies = [];
  let recording;
  const bridge = createCaptureBridge(async input => {
    if (input.action !== "START") return {ok:true};
    recording = input;
    return pending.promise;
  });
  bridge.authorize("one");
  const start = {type:"REST_DICTATION_START_REQUEST",requestId:"voice",payload:{ownerId:"one"}};
  const active = bridge.handle(start, message => replies.push(message));
  bridge.progress({...recording,id:"old",text:"이전"});
  bridge.progress({...recording,generation:-1,text:"이전"});
  bridge.progress({...recording,level:NaN});
  bridge.progress({...recording,level:0.7});
  bridge.progress({...recording,text:"메모"});
  await bridge.handle({type:"REST_DICTATION_STOP_REQUEST",requestId:"stop",payload:{ownerId:"one",id:"voice"}},()=>{});
  bridge.progress({...recording,text:"늦은 문장"});
  pending.resolve({ok:true,text:"메모 완료"});
  await active;
  bridge.progress({...recording,level:0.3});
  assert.deepEqual(replies,[
    {type:"RN_DICTATION_PROGRESS",requestId:"voice",payload:{level:0.7}},
    {type:"RN_DICTATION_PROGRESS",requestId:"voice",payload:{text:"메모"}},
    {type:"REST_DICTATION_START_RESULT",requestId:"voice",payload:{ok:true,text:"메모 완료"}},
  ]);
});

test("취소 요청과 겹쳐 도착한 최종 문장과 진행 정보는 버린다", async () => {
  const pending = Promise.withResolvers();
  const replies = [];
  let recording;
  const bridge = createCaptureBridge(async input => {
    if (input.action !== "START") return {ok:true};
    recording = input;
    return pending.promise;
  });
  bridge.authorize("one");
  const active = bridge.handle({type:"REST_DICTATION_START_REQUEST",requestId:"voice",payload:{ownerId:"one"}},
    message => replies.push(message.payload));
  await bridge.handle({type:"REST_DICTATION_CANCEL_REQUEST",requestId:"cancel",payload:{ownerId:"one",id:"voice"}},()=>{});
  bridge.progress({...recording,text:"취소됨"});
  pending.resolve({ok:true,text:"늦은 문장"});
  await active;
  assert.deepEqual(replies,[{ok:false,error:"CANCELLED"}]);
});

test("내보내기는 로그인한 문서 하나만 허용하고 형식·월·UTF-16 한도를 검증한다", async () => {
  const requests = [], replies = [];
  const pending = Promise.withResolvers();
  const bridge = createCaptureBridge(async input => {
    requests.push(input);
    return input.action === "EXPORT" ? pending.promise : {ok:true};
  });
  const payload = {ownerId:"one",month:"2026-03",format:"md",text:"기록"};
  const send = (fields={}, requestId="a") => bridge.handle({
    type:"REST_CAPTURE_EXPORT_REQUEST", requestId, payload:{...payload,...fields},
  }, result => replies.push(result));
  assert.equal(await send(),true);
  bridge.authorize("one");
  for (const bad of [{month:"../2026-01"},{month:"2026-13"},{format:"html"},{text:" "},{text:"😀".repeat(100001)}]) {
    await send(bad);
  }
  assert.equal(requests.length,0);
  assert.deepEqual(replies.map(r=>r.payload.error),["UNAUTHORIZED", ...Array(5).fill("FAILED")]);
  const first = send({format:"pdf", text:"😀".repeat(100000)});
  await send({},"b");
  assert.equal(replies.at(-1).payload.error,"BUSY");
  bridge.reset();
  bridge.authorize("two");
  pending.resolve({ok:true});
  await first;
  assert.deepEqual(requests.map(r=>r.action),["EXPORT","CANCEL_EXPORT"]);
  assert.equal(requests[0].format,"pdf");
  assert.equal(replies.at(-1).payload.error,"UNAUTHORIZED");
  await send({ownerId:"two"},"new");
  assert.deepEqual(replies.at(-1),{type:"REST_CAPTURE_EXPORT_RESULT",requestId:"new",payload:{ok:true}});
});
