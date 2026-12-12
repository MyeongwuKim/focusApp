import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { launchPresentation } = require("../src/features/webui/launchPresentation.ts");

test("checking, ZIP processing and WebView startup never show placeholder percentages", () => {
  for (const status of ["버전 체크중...", "초기 번들 준비중...", "앱 번들 설치중...", "앱 시작중...", {phase:"verify"}, {phase:"extract"}]) {
    assert.equal(launchPresentation(status).percent, null);
  }
  assert.equal(launchPresentation("앱 시작중...").label, "");
  assert.notEqual(launchPresentation({phase:"verify"}).label, launchPresentation({phase:"extract"}).label);
});

test("only measured downloads show a percentage and partial bytes never round to complete", () => {
  for (const [receivedBytes,totalBytes,expected] of [[0,null,null],[6,0,null],[8,7,null],[-1,1,null],[1,Infinity,null],[0,50,0],[34,50,68],[999,1000,99],[50,50,100]]) {
    assert.equal(launchPresentation({phase:"download",receivedBytes,totalBytes}).percent, expected);
  }
});
