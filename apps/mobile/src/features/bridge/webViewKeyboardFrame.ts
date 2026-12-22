import type { KeyboardEvent } from "react-native";

type Frame = { screenX: number; screenY: number; width: number; height: number };

/** 화면 아래에 붙어 WebView 폭을 덮는 키보드만 처리한다. 플로팅 키보드는 레이아웃을 밀지 않는다. */
export function webViewKeyboardOverlap(frame: Frame, x: number, y: number, width: number, height: number) {
  const bottom = y + height;
  if (height <= 0 || width <= 0 || frame.height <= 0 || frame.screenY + frame.height < bottom - 1 ||
      frame.screenX > x + 1 || frame.screenX + frame.width < x + width - 1) return 0;
  return Math.max(0, Math.min(height, bottom - frame.screenY));
}

type Measure = (callback: (x: number, y: number, width: number, height: number) => void) => void;

/** iOS가 보낸 여러 프레임 중 최신 측정만 적용한다. 완료 알림은 애니메이션을 다시 시작하지 않는다. */
export function createKeyboardFrameTracker(
  measure: Measure,
  commit: (inset: number, fullHeight: number, animation?: KeyboardEvent) => void,
) {
  let revision = 0;
  let state: "hidden" | "opening" | "shown" | "closing" = "hidden";
  let lastInset: number | undefined;
  let lastHeight = 0;

  function apply(inset: number, height: number, event?: KeyboardEvent) {
    if (lastInset === inset && lastHeight === height) return;
    const animation = lastInset !== inset ? event : undefined;
    lastInset = inset;
    lastHeight = height;
    // RN 0.81 Fabric은 iOS의 keyboard 곡선을 선형으로 처리한다.
    // 전환 시간은 유지하고 키보드가 초반에 빠르게 이동하는 구간을 따라간다.
    commit(inset, height, animation?.easing === "keyboard" ? { ...animation, easing: "easeOut" } : animation);
  }

  function update(frame: Frame, event?: KeyboardEvent) {
    const request = ++revision;
    measure((x, y, width, height) => {
      if (request !== revision) return;
      const inset = webViewKeyboardOverlap(frame, x, y, width, height);
      apply(inset, inset ? height : 0, event);
    });
  }

  return {
    start(frame?: Frame) {
      if (frame) {
        state = "shown";
        update(frame);
      } else apply(0, 0);
    },
    willShow(event: KeyboardEvent) {
      state = "opening";
      update(event.endCoordinates, event);
    },
    willChangeFrame(event: KeyboardEvent) {
      if (state === "opening" || state === "shown") update(event.endCoordinates, event);
    },
    didShow(event: KeyboardEvent) {
      if (state === "closing" || state === "hidden") return;
      state = "shown";
      update(event.endCoordinates);
    },
    willHide(event: KeyboardEvent) {
      state = "closing";
      revision++;
      apply(0, 0, event);
    },
    didHide() {
      // 닫는 도중 다시 입력하면 이전 닫힘 완료 알림이 새 열림 뒤에 올 수 있다.
      if (state === "opening") return;
      state = "hidden";
      revision++;
      apply(0, 0);
    },
    dispose() { revision++; },
  };
}
