import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const { webViewKeyboardOverlap } = createRequire(import.meta.url)("../src/features/bridge/webViewKeyboardFrame.ts");

test("상단 안전 영역을 유지하고 한글 키보드의 실제 교차 높이만 반영한다", () => {
  const frame = { screenX: 0, screenY: 521, width: 402, height: 353 };
  const overlap = next => webViewKeyboardOverlap({ ...frame, ...next }, 0, 62, 402, 812);
  assert.equal(overlap({}), 353);
  assert.equal(overlap({}), 353);
  assert.equal(overlap({ screenY: 478, height: 396 }), 396);
  assert.equal(overlap({ screenY: 874 }), 0);
  assert.equal(overlap({ height: 200 }), 0);
  assert.equal(overlap({ width: 280 }), 0);
  assert.equal(webViewKeyboardOverlap(frame, 0, 62, 402, 778), 319);
});

function keyboard() {
  const { createKeyboardFrameTracker } = createRequire(import.meta.url)("../src/features/bridge/webViewKeyboardFrame.ts");
  const changes = [];
  const measurements = [];
  const tracker = createKeyboardFrameTracker(
    callback => measurements.push(() => callback(0, 62, 402, 812)),
    (inset, height, event) => changes.push([inset, height, Boolean(event?.duration)]),
  );
  tracker.start();
  return { tracker, changes, measure: () => measurements.shift()() };
}

const show = { endCoordinates: { screenX: 0, screenY: 521, width: 402, height: 353 }, duration: 250 };

test("열림·프레임·완료 알림이 같은 높이를 반복해도 한 번만 움직인다", () => {
  const { tracker, changes, measure } = keyboard();
  tracker.willShow(show);
  measure();
  tracker.willChangeFrame(show);
  measure();
  tracker.didShow(show);
  measure();
  tracker.willHide(show);
  tracker.didHide();
  assert.deepEqual(changes, [[0, 0, false], [353, 812, true], [0, 0, true]]);
});

test("빠른 재입력에서 이전 닫힘과 늦은 측정은 무시하고 최종 높이 보정은 재생하지 않는다", () => {
  const { tracker, changes, measure } = keyboard();
  tracker.willShow(show);
  tracker.willHide(show);
  tracker.didShow(show);
  measure();
  tracker.willShow(show);
  tracker.didHide();
  measure();
  tracker.didShow({ ...show, endCoordinates: { ...show.endCoordinates, screenY: 478, height: 396 } });
  measure();
  tracker.willChangeFrame(show);
  tracker.dispose();
  measure();
  assert.deepEqual(changes, [[0, 0, false], [353, 812, true], [396, 812, false]]);
});

test("iOS 키보드의 기본 곡선만 감속으로 보정하고 전환 시간과 명시된 곡선은 유지한다", () => {
  const { createKeyboardFrameTracker } = createRequire(import.meta.url)("../src/features/bridge/webViewKeyboardFrame.ts");
  const animations = [];
  const tracker = createKeyboardFrameTracker(
    callback => callback(0, 62, 402, 812),
    (_, __, event) => { if (event) animations.push([event.easing, event.duration]); },
  );
  tracker.start();
  const open = Object.freeze({ ...show, easing: "keyboard" });
  tracker.willShow(open);
  tracker.willChangeFrame(open);
  tracker.didShow(open);
  tracker.willHide({ ...show, easing: "keyboard", duration: 285 });
  tracker.didHide();
  tracker.willShow({ ...show, easing: "linear", duration: 120 });
  tracker.willHide({ ...show, easing: "easeInEaseOut", duration: 0 });
  assert.deepEqual(animations, [["easeOut", 250], ["easeOut", 285], ["linear", 120], ["easeInEaseOut", 0]]);
});
