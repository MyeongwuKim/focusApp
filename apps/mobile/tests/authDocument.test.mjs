import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";

const require = createRequire(import.meta.url);
const {createAuthDocument} = require("../src/features/auth/authDocument.ts");
const entry = "file:///app/index.html";
const result = {type:"REST_AUTH_GOOGLE_LOGIN_RESULT", requestId:"request", payload:{ok:true, token:"mock"}};

function setup() {
  const scripts = [];
  const view = {injectJavaScript: script => scripts.push(script)};
  const guard = createAuthDocument(() => view);
  guard.loaded(entry+"#/login", entry);
  return {scripts, guard};
}

test("only the loaded top-level bundle can request login, allowing hash routing", () => {
  const {guard} = setup();
  assert.equal(guard.capture("file:///other/index.html"), null);
  assert.equal(guard.capture(entry+"?query"), null);
  assert.equal(guard.capture("https://example.invalid/"), null);
  assert.equal(typeof guard.capture(entry+"#/login"), "function");
  guard.loaded("file:///other/index.html",entry);
  assert.equal(guard.capture(entry), null);
});

test("same-URL reload and process termination invalidate in-flight auth results", () => {
  const {guard,scripts} = setup();
  const send = guard.capture(entry);
  guard.invalidate();
  assert.equal(guard.capture(entry), null);
  guard.loaded(entry,entry);
  const count = scripts.length;
  send(result);
  assert.equal(scripts.length,count);
});

test("a queued result dispatches only inside its original document", () => {
  const {guard,scripts} = setup();
  const send = guard.capture(entry);
  guard.loaded(entry+"#/other", entry);
  send(result);
  const queued = scripts.at(-1);
  const events = [];
  function browser(href) {
    const window = {location:{href}, dispatchEvent:event=>events.push(event.detail)};
    window.top = window;
    return {window, CustomEvent:class {constructor(type,options) {this.detail = options.detail;}}};
  }
  const original = browser(entry+"#/login");
  runInNewContext(scripts[0], original);
  runInNewContext(queued, browser(entry));
  original.window.location.href = "file:///other/index.html";
  runInNewContext(queued, original);
  assert.equal(events.length,0);
  original.window.location.href = entry+"#/other";
  runInNewContext(queued, original);
  assert.deepEqual(JSON.parse(JSON.stringify(events)), [result]);
});

test("초기 세션 조회는 동일한 문서 로드 후 한 번만 실행하고 문서 교체 시 결과를 버린다", () => {
  const {guard, scripts} = setup();
  guard.invalidate();
  const calls = [];
  const dispatch = url => guard.dispatch(url, entry, send => calls.push(send));
  dispatch(entry);
  guard.invalidate();
  dispatch("file:///other/index.html");
  dispatch(entry + "#/calendar");
  assert.equal(calls.length, 0);
  guard.loaded(entry, entry);
  assert.equal(calls.length, 1);
  guard.loaded(entry + "#/other", entry);
  assert.equal(calls.length, 1);
  dispatch("https://other.invalid/");
  assert.equal(calls.length, 1);
  const count = scripts.length;
  guard.invalidate();
  calls[0]({type:"REST_LOCATION_COORDINATES_RESULT",payload:{ok:true}});
  assert.equal(scripts.length,count);
});
