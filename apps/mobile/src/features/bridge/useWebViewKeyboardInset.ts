import { useEffect, useRef, type RefObject } from "react";
import { Keyboard, Platform, type KeyboardEvent, type View } from "react-native";
import type { WebView } from "react-native-webview";

/** iOS가 visualViewport 크기를 유지해도 웹에서 키보드가 덮은 하단 높이를 알 수 있게 한다. */
export function useWebViewKeyboardInset(webView: RefObject<WebView | null>, enabled: boolean) {
  const container = useRef<View>(null);

  useEffect(() => {
    if (Platform.OS !== "ios" || !enabled) return;
    let revision = 0;
    const publish = (inset: number) => {
      webView.current?.injectJavaScript(
        `window.dispatchEvent(new CustomEvent("daylo:keyboard-inset",{detail:${inset}}));true;`
      );
    };
    const update = ({ endCoordinates: frame }: KeyboardEvent) => {
      const request = ++revision;
      container.current?.measureInWindow((x, y, width, height) => {
        // 측정 중 숨김이나 새 프레임이 도착하면 이전 높이를 버린다.
        if (request !== revision) return;
        const bottom = y + height;
        const docked = frame.screenY + frame.height >= bottom - 1 &&
          frame.screenX <= x + 1 && frame.screenX + frame.width >= x + width - 1;
        publish(docked ? Math.max(0, Math.min(height, bottom - frame.screenY)) : 0);
      });
    };
    const hide = () => {
      revision++;
      publish(0);
    };
    const subscriptions = [
      Keyboard.addListener("keyboardWillChangeFrame", update),
      Keyboard.addListener("keyboardDidShow", update),
      Keyboard.addListener("keyboardDidHide", hide),
    ];
    return () => {
      revision++;
      subscriptions.forEach(subscription => subscription.remove());
    };
  }, [enabled, webView]);

  return container;
}
