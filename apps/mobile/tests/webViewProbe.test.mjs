import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";

const { webViewProbeScript, restoreWebViewUri } = createRequire(import.meta.url)("../src/features/webview/webViewProbe.ts");
const entry = "file:///app/index.html";

test("복귀 확인은 같은 최상위 문서의 두 번째 프레임에서 요청 번호만 돌려준다", () => {
  const frames = [];
  const replies = [];
  const window = {
    location: { href: entry + "#/date-tasks" },
    ReactNativeWebView: { postMessage: data => replies.push(JSON.parse(data)) },
  };
  window.top = window;
  const run = () => runInNewContext(webViewProbeScript(entry, 42), {
    window, requestAnimationFrame: callback => frames.push(callback),
  });
  run();
  frames.shift()();
  assert.deepEqual(replies, []);
  frames.shift()();
  assert.deepEqual(replies, [{ type: "DAYLO_WEBVIEW_AWAKE", id: 42 }]);
  run();
  window.location.href = "file:///other/index.html";
  while (frames.length) frames.shift()();
  window.location.href = entry;
  window.top = {};
  run();
  while (frames.length) frames.shift()();
  assert.equal(replies.length, 1);
});

test("같은 번들의 날짜와 페이지를 복원하고 이전 알림 동작과 인증 경로는 재생하지 않는다", () => {
  const page = entry + "#/date-tasks?date=2026-12-15&page=abc";
  assert.equal(restoreWebViewUri(entry, page + "&startTodoPrompt=1&todoId=123"), page);
  assert.equal(restoreWebViewUri(entry, entry + "#/auth/callback?code=test"), entry);
  assert.equal(restoreWebViewUri(entry, "file:///other/index.html#/date-tasks"), entry);
  assert.equal(restoreWebViewUri(entry, "https://example.invalid/#/date-tasks"), entry);
  assert.equal(restoreWebViewUri(entry, entry + "#/settings/timer"), entry + "#/settings/timer");
});

test("복귀 중 멈춘 문서에서 확인하지 못한 최신 이동만 다시 전송한다", () => {
  const { createPendingWebViewRoute } = createRequire(import.meta.url)("../src/features/webview/webViewProbe.ts");
  const route = createPendingWebViewRoute();
  const replies = [];
  const window = {
    location: { href: entry },
    ReactNativeWebView: { postMessage: data => replies.push(JSON.parse(data)) },
  };
  window.top = window;
  route.request("/date-tasks?date=2026-12-14");
  const previous = route.script(entry);
  route.request("/date-tasks?date=2026-12-15&page=abc");
  const stalled = route.script(entry);
  runInNewContext(previous, { window });
  route.acknowledge(replies[0].id);
  assert.equal(route.target(), "/date-tasks?date=2026-12-15&page=abc");
  assert.ok(stalled);
  runInNewContext(route.script(entry), { window });
  assert.equal(window.location.hash, "#/date-tasks?date=2026-12-15&page=abc");
  route.acknowledge(replies[1].id);
  assert.equal(route.target(), null);
  assert.equal(route.script(entry), null);
});
