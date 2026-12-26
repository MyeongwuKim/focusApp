import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { createAuthDocument } from "../src/features/auth/authDocument.ts";

const sources = {
  "expo-crypto": `
    import { createHash } from "node:crypto";
    export const CryptoDigestAlgorithm = { SHA256:"sha256" };
    export const digestStringAsync = async (algorithm, value) => createHash(algorithm).update(value).digest("hex");
  `,
  "expo-secure-store": `
    export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 6;
    export const values = new Map();
    export const getItemAsync = async key => values.get(key) ?? null;
    export const deleteItemAsync = async key => values.delete(key);
    export const setItemAsync = async (key, value, options) => {
      if (options.keychainAccessible !== 6) throw new Error("access");
      if (value === "fail") throw new Error("native-error");
      await new Promise(resolve => setImmediate(resolve));
      values.set(key, value);
    };
  `,
  "expo-file-system/legacy": `
    export const documentDirectory = "memory://";
    export const markers = new Map();
    export const getInfoAsync = async path => ({exists: markers.has(path)});
    export const writeAsStringAsync = async (path, value) => markers.set(path,value);
    export const deleteAsync = async path => markers.delete(path);
  `,
};
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (sources[specifier]) return {shortCircuit:true,url:"data:text/javascript," + encodeURIComponent(sources[specifier])};
    return next(specifier, context);
  },
});
const { handleSecureSession } = await import("../src/features/auth/secureSession.ts");
const { markers } = await import("expo-file-system/legacy");
const { values } = await import("expo-secure-store");
hooks.deregister();

const origin = "https://api.invalid";
async function request(action,value,apiOrigin = origin, expected = origin) {
  const type = "REST_SECURE_SESSION_" + action;
  let result;
  const message = {type:type+"_REQUEST",requestId:"id",payload:{apiOrigin,value}};
  assert.equal(await handleSecureSession(message,expected,reply => {result = reply;}),true);
  assert.equal(result.requestId, "id");
  assert.equal(result.type, type+"_RESULT");
  return result.payload;
}

test("동일 API와 동일 설치에서만 세션을 복원하며 평문 파일에는 설치 표시만 둔다", async () => {
  assert.deepEqual(await request("SET","mock-session"),{ok:true});
  assert.deepEqual([...markers.values()],["1"]);
  assert.deepEqual(await request("GET"),{ok:true,value:"mock-session"});
  assert.deepEqual(await request("GET",null,"https://other.invalid"),{ok:false});
  assert.deepEqual(await request("GET",null,"https://other.invalid","https://other.invalid"),{ok:true,value:null});
  markers.clear();
  assert.deepEqual(await request("GET"),{ok:true,value:null});
});

test("보안 저장 실패 후에도 후속 저장·삭제·복원은 요청 순서대로 처리한다", async () => {
  await request("SET","previous-user");
  const results = await Promise.all([
    request("SET","fail"), request("GET"), request("SET","new"), request("DELETE"), request("GET"),
  ]);
  assert.deepEqual(results,[{ok:false},{ok:true,value:null},{ok:true},{ok:true},{ok:true,value:null}]);
  assert.equal(values.size,0);
});

test("onLoad 전 세션 조회에는 엔트리와 로드 세대를 확인한 후 한 번만 응답한다", async () => {
  await request("SET", "mock-session");
  const entry = "file:///bundle/index.html";
  const replies = [];
  const window = {location:{href:entry},dispatchEvent:event => replies.push(event.detail)};
  window.top = window;
  const context = {window,CustomEvent:class {constructor(_,options) { this.detail = options.detail; }}};
  const view = {injectJavaScript: script => runInNewContext(script,context)};
  const guard = createAuthDocument(() => view);
  const message = {type:"REST_SECURE_SESSION_GET_REQUEST", requestId:"init",payload:{apiOrigin:origin}};
  let result;
  guard.dispatch(entry,entry,send => { result = handleSecureSession(message, origin, send); });
  assert.equal(result,undefined);
  guard.loaded(entry,entry);
  guard.loaded(entry+"#/tasks",entry);
  await result;
  assert.deepEqual(JSON.parse(JSON.stringify(replies)),[
    {type:"REST_SECURE_SESSION_GET_RESULT",requestId:"init",payload:{ok:true,value:"mock-session"}},
  ]);
});
