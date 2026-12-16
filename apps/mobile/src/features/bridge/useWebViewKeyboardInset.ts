import { useEffect, useRef, useState, type RefObject } from "react";
import { Keyboard, Platform, useWindowDimensions, type View } from "react-native";
import type { WebView } from "react-native-webview";
import { createKeyboardFrameTracker } from "./webViewKeyboardFrame";

/** 외부 컨테이너는 고정하고 안쪽 WebView만 키보드와 겹친 높이만큼 줄인다. */
export function useWebViewKeyboardInset(webView: RefObject<WebView | null>, enabled: boolean, generation: number) {
  const container = useRef<View>(null);
  const mountedGeneration = useRef(generation);
  const [inset, setInset] = useState(0);
  const { width, height } = useWindowDimensions();

  useEffect(() => {
    if (Platform.OS !== "ios" || !enabled) return;
    const tracker = createKeyboardFrameTracker(
      callback => container.current?.measureInWindow(callback),
      (overlap, fullHeight, event) => {
        // 웹은 실제로 줄어든 비율만큼 여백을 조절한다. 구 번들에는 추가 높이를 요청하지 않는다.
        webView.current?.injectJavaScript(`
          if (window.location.protocol === 'file:') {
            const root = document.documentElement;
            if (${overlap} > 0) {
              root.dataset.keyboardContainerHeight = "${fullHeight}";
              root.dataset.keyboardResized = "${overlap}";
            } else {
              delete root.dataset.keyboardResized;
              delete root.dataset.keyboardContainerHeight;
            }
            window.dispatchEvent(new CustomEvent('daylo:keyboard-inset', {detail: 0}));
          }
          true;`);
        if (event?.duration) Keyboard.scheduleLayoutAnimation(event);
        setInset(overlap);
      },
    );
    const subscriptions = [
      Keyboard.addListener("keyboardWillShow", tracker.willShow),
      Keyboard.addListener("keyboardWillChangeFrame", tracker.willChangeFrame),
      Keyboard.addListener("keyboardDidShow", tracker.didShow),
      Keyboard.addListener("keyboardWillHide", tracker.willHide),
      Keyboard.addListener("keyboardDidHide", tracker.didHide),
    ];
    // 웹 프로세스를 교체할 때는 이전 입력란의 키보드 높이를 복원하지 않는다.
    const replaced = mountedGeneration.current !== generation;
    mountedGeneration.current = generation;
    tracker.start(replaced ? undefined : Keyboard.metrics());
    return () => {
      tracker.dispose();
      subscriptions.forEach(subscription => subscription.remove());
    };
  }, [enabled, width, height, generation, webView]);

  return { container, inset: enabled ? inset : 0 };
}
