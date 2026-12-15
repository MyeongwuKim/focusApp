import { useEffect, useRef, useState, type RefObject } from "react";
import { Keyboard, Platform, useWindowDimensions, type KeyboardEvent, type View } from "react-native";
import type { WebView } from "react-native-webview";
import { webViewKeyboardOverlap } from "./webViewKeyboardFrame";

/** 외부 컨테이너는 고정하고 안쪽 WebView만 키보드와 겹친 높이만큼 줄인다. */
export function useWebViewKeyboardInset(webView: RefObject<WebView | null>, enabled: boolean) {
  const container = useRef<View>(null);
  const [inset, setInset] = useState(0);
  const { width, height } = useWindowDimensions();

  useEffect(() => {
    if (Platform.OS !== "ios" || !enabled) return;
    let revision = 0;
    const measure = (frame: KeyboardEvent["endCoordinates"], event?: KeyboardEvent) => {
      const request = ++revision;
      container.current?.measureInWindow((x, y, w, h) => {
        if (request !== revision) return;
        const overlap = webViewKeyboardOverlap(frame, x, y, w, h);
        if (event?.duration) Keyboard.scheduleLayoutAnimation(event);
        setInset(overlap);
      });
    };
    const update = (event: KeyboardEvent) => measure(event.endCoordinates, event);
    // 닫힌 뒤 늦게 도착한 프레임이 이전 여백을 되살리지 않도록 한다.
    let visible = Keyboard.isVisible();
    const show = (event: KeyboardEvent) => {
      visible = true;
      update(event);
    };
    const hide = (event: KeyboardEvent) => {
      visible = false;
      revision++;
      if (event.duration) Keyboard.scheduleLayoutAnimation(event);
      setInset(0);
    };
    const subscriptions = [
      Keyboard.addListener("keyboardWillShow", show),
      Keyboard.addListener("keyboardWillChangeFrame", event => { if (visible) update(event); }),
      Keyboard.addListener("keyboardDidShow", show),
      Keyboard.addListener("keyboardWillHide", hide),
      Keyboard.addListener("keyboardDidHide", hide),
    ];
    const frame = Keyboard.metrics();
    if (frame) measure(frame);
    else setInset(0);
    return () => {
      revision++;
      subscriptions.forEach(subscription => subscription.remove());
    };
  }, [enabled, width, height]);

  const resized = enabled && inset > 0;
  useEffect(() => {
    if (Platform.OS !== "ios" || !enabled) return;
    // 웹은 이미 줄어든 화면을 사용한다. 구 번들에도 별도 하단 여백을 요청하지 않는다.
    webView.current?.injectJavaScript(`
      if (window.location.protocol === 'file:') {
        document.documentElement.toggleAttribute('data-keyboard-resized', ${resized});
        window.dispatchEvent(new CustomEvent('daylo:keyboard-inset', {detail: 0}));
      }
      true;`);
  }, [enabled, resized, webView]);

  return { container, inset: resized ? inset : 0 };
}
