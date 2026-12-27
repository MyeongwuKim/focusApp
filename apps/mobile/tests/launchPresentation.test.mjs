import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { launchPresentation, noteProgress, advanceProgress, noteTarget } = require("../src/features/webui/launchPresentation.ts");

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

test("측정된 다운로드 비율이 25%씩 채워질 때만 해당 줄이 완료된다", () => {
  const rows = value => [0,1,2,3].map(index => noteProgress(value, index));
  assert.deepEqual(rows(null), [0,0,0,0]);
  assert.deepEqual(rows(25), [100,0,0,0]);
  assert.deepEqual(rows(64), [100,100,56,0]);
  assert.deepEqual(rows(99), [100,100,100,96]);
  assert.deepEqual(rows(100), [100,100,100,100]);
});

test("성긴 전송 이벤트와 한 번에 끝난 다운로드를 측정 범위 안에서 따라간다", () => {
  for (const samples of [[11,91,100],[100],[1,2,3,99,100]]) {
    let shown = 0;
    for (const target of samples) {
      for (let frame = 0; frame < 30 && shown < target; frame++) {
        const next = advanceProgress(shown, target, frame === 0 ? 300 : 16);
        assert.ok(next > shown && next <= target && next - shown <= 12);
        shown = next;
      }
      assert.equal(shown,target);
    }
  }
});

test("전송량 미상, 검증, 압축 해제, 설치 성공과 일반 실행을 구별한다", () => {
  const target = status => noteTarget(status,launchPresentation(status).percent);
  assert.equal(target({phase:"download",receivedBytes:10,totalBytes:null}),null);
  assert.equal(target({phase:"download",receivedBytes:11,totalBytes:100}),11);
  for (const status of [{phase:"verify"},{phase:"extract"},"업데이트 적용 완료"]) {
    assert.equal(target(status),100);
    assert.equal(launchPresentation(status).percent,null);
  }
  assert.equal(target("앱 시작중..."),0);
  assert.equal(target("초기 번들 준비중..."),0);
});
