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
