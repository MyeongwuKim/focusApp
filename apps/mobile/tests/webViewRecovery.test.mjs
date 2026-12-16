import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const { createWebViewRecovery } = createRequire(import.meta.url)("../src/features/webview/webViewRecovery.ts");

function setup(t, initialState = "active", canProbe = () => true) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const events = [];
  const recovery = createWebViewRecovery({
    initialState,
    invalidate: () => events.push("invalidate"),
    remount: generation => events.push(["remount", generation]),
    probe: id => {
      events.push(["probe", id]);
      return canProbe();
    },
    failed: () => events.push("failed"),
  });
  return { recovery, events, clock: t.mock.timers };
}

test("종료 즉시 구 문서를 차단하고 백그라운드에서는 복귀할 때 한 번만 다시 연다", t => {
  const { recovery, events } = setup(t, "background");
  assert.equal(recovery.isCurrent(0), true);
  recovery.terminated();
  assert.equal(recovery.isCurrent(0), false);
  recovery.terminated();
  recovery.stateChanged("inactive");
  assert.deepEqual(events, ["invalidate"]);
  recovery.stateChanged("active");
  recovery.stateChanged("active");
  assert.deepEqual(events, ["invalidate", ["remount", 1]]);
  assert.equal(recovery.isCurrent(1), true);
});

test("실제 백그라운드 복귀 뒤 두 번 모두 응답이 없을 때만 교체한다", t => {
  const { recovery, events, clock } = setup(t);
  recovery.stateChanged("inactive");
  recovery.stateChanged("active");
  assert.deepEqual(events, []);
  recovery.stateChanged("background");
  recovery.stateChanged("inactive");
  recovery.stateChanged("active");
  const [first] = events;
  assert.equal(first[0], "probe");
  clock.tick(3000);
  assert.deepEqual(events, [first, first]);
  recovery.acknowledged(String(first[1]));
  clock.tick(3000);
  assert.deepEqual(events, [first, first, "invalidate", ["remount", 1]]);
});

for (const interruption of ["background", "inactive"]) {
  test(`복귀 확인 중 ${interruption} 진입 시 새 번호로 다시 검사하고 이전 응답은 무시한다`, t => {
    const { recovery, events, clock } = setup(t, "background");
    recovery.stateChanged("inactive");
    recovery.stateChanged("active");
    const [old] = events;
    recovery.stateChanged(interruption);
    clock.tick(10000);
    assert.deepEqual(events, [old]);
    recovery.stateChanged("active");
    assert.equal(events.length, 2);
    const current = events[1];
    assert.notEqual(current[1], old[1]);
    recovery.acknowledged(old[1]);
    clock.tick(3000);
    recovery.acknowledged(current[1]);
    recovery.stateChanged("inactive");
    recovery.stateChanged("active");
    clock.tick(10000);
    assert.deepEqual(events, [old, current, current]);
  });
}

test("첫 확인에 응답한 화면은 다시 검사하거나 불러오지 않는다", t => {
  const { recovery, events, clock } = setup(t, "background");
  recovery.stateChanged("active");
  const [first] = events;
  recovery.acknowledged(first[1]);
  clock.tick(3000);
  clock.tick(3000);
  assert.deepEqual(events, [first]);
});

test("검사 대상이 아닌 문서는 무응답으로 취급하지 않는다", t => {
  let ready = true;
  const { recovery, events, clock } = setup(t, "background", () => ready);
  recovery.stateChanged("active");
  ready = false;
  clock.tick(3000);
  clock.tick(3000);
  assert.equal(recovery.isCurrent(0), true);
  assert.equal(events.length, 2);
});

test("다른 문서 로드와 화면 해제 뒤에는 이전 문서의 무응답으로 교체하지 않는다", t => {
  const { recovery, events, clock } = setup(t, "background");
  recovery.stateChanged("active");
  recovery.loadStarted();
  clock.tick(10000);
  recovery.stateChanged("background");
  recovery.stateChanged("active");
  recovery.dispose();
  clock.tick(10000);
  assert.deepEqual(events.map(event => Array.isArray(event) ? event[0] : event), ["probe", "invalidate", "probe"]);
});

test("교체 직후 또 종료되면 반복 실행을 막고 사용자가 다시 시도할 때만 연다", t => {
  const { recovery, events, clock } = setup(t);
  recovery.terminated();
  recovery.loadStarted();
  recovery.terminated();
  assert.deepEqual(events, ["invalidate", ["remount", 1], "invalidate", "invalidate", "failed"]);
  assert.equal(recovery.isCurrent(1), false);
  recovery.stateChanged("background");
  recovery.stateChanged("active");
  assert.equal(events.length, 5);
  recovery.retry();
  assert.deepEqual(events.at(-1), ["remount", 2]);
  clock.tick(31000);
  recovery.terminated();
  assert.deepEqual(events.at(-1), ["remount", 3]);
});

test("로드 오류 뒤 같은 세대의 이벤트는 무시하고 재시도 시 새 세대를 연다", t => {
  const { recovery, events, clock } = setup(t, "background");
  recovery.stateChanged("active");
  const [first] = events;
  recovery.loadFailed();
  assert.equal(recovery.isCurrent(0), false);
  recovery.loadFailed();
  recovery.terminated();
  recovery.acknowledged(first[1]);
  clock.tick(3000);
  clock.tick(3000);
  assert.deepEqual(events, [first, "invalidate", "failed"]);
  recovery.retry();
  assert.equal(recovery.isCurrent(0), false);
  assert.equal(recovery.isCurrent(1), true);
  assert.deepEqual(events.at(-1), ["remount", 1]);
});

test("교체된 화면의 로드가 시작된 뒤 15초 동안 결과가 없으면 수동 재시도를 안내한다", t => {
  const { recovery, events, clock } = setup(t);
  recovery.loadStarted();
  clock.tick(20000);
  assert.equal(recovery.isCurrent(0), true);
  recovery.terminated();
  clock.tick(20000);
  recovery.loadStarted();
  clock.tick(14999);
  assert.equal(recovery.isCurrent(1), true);
  clock.tick(1);
  assert.equal(recovery.isCurrent(1), false);
  assert.equal(events.at(-1), "failed");
  recovery.retry();
  assert.deepEqual(events.at(-1), ["remount", 2]);
});

test("교체 로드 중 비활성화되면 복귀 시점부터 15초를 새로 기다린다", t => {
  const { recovery, events, clock } = setup(t);
  recovery.terminated();
  recovery.loadStarted();
  clock.tick(14000);
  recovery.stateChanged("inactive");
  clock.tick(20000);
  recovery.stateChanged("background");
  recovery.stateChanged("active");
  clock.tick(14999);
  assert.deepEqual(events, ["invalidate", ["remount", 1], "invalidate"]);
  clock.tick(1);
  assert.equal(events.at(-1), "failed");
});

test("교체 로드 성공 및 화면 해제 후에는 로드 제한이 남지 않는다", t => {
  const { recovery, events, clock } = setup(t);
  recovery.terminated();
  recovery.loadStarted();
  recovery.loadSucceeded();
  clock.tick(20000);
  assert.equal(recovery.isCurrent(1), true);
  recovery.loadStarted();
  recovery.dispose();
  clock.tick(20000);
  assert.equal(events.includes("failed"), false);
});

test("로드 도중 다시 종료된 화면의 제한 시간은 이후 세대에 영향을 주지 않는다", t => {
  const { recovery, events, clock } = setup(t);
  recovery.terminated();
  recovery.loadStarted();
  clock.tick(10000);
  recovery.terminated();
  recovery.retry();
  recovery.loadStarted();
  clock.tick(5000);
  assert.equal(recovery.isCurrent(2), true);
  assert.equal(events.filter(event => event === "failed").length, 1);
});
