import type { SendBridgeResult } from "../bridge/types";

type AuthView = { injectJavaScript: (script: string) => void };
type Document = { view: AuthView; url: string; generation: number };

const documentUrl = (url: string) => url.split("#", 1)[0];

/** 브리지 요청과 응답을 최상위 번들의 로드 세대에 한정한다. 해시 이동은 같은 문서로 취급한다. */
export function createAuthDocument(getView: () => AuthView | null) {
  let current: Document | null = null;
  let generation = 0;
  const waiting: ((send: SendBridgeResult) => void)[] = [];

  function invalidate() {
    current = null;
    waiting.length = 0;
  }

  function loaded(url: string, entry: string | null) {
    const view = getView();
    const page = documentUrl(url);
    if (!view || !entry || !page || page !== documentUrl(entry)) {
      invalidate();
      return;
    }
    // WKWebView는 pushState에도 onLoad를 호출한다. 실제 재로드는 onLoadStart에서 무효화된다.
    if (current?.view === view && current.url === page) return;
    current = { view, url: page, generation: ++generation };
    view.injectJavaScript(`window.__DAYLO_AUTH_LOAD__ = ${generation}; true;`);
    const send = capture(page);
    if (send) waiting.splice(0).forEach(run => run(send));
  }

  /** 초기화 요청이 onLoad보다 먼저 도착하면 동일한 엔트리의 로드 성공까지 보류한다. */
  function dispatch(sender: string, entry: string | null, run: (send: SendBridgeResult) => void) {
    if (!entry || documentUrl(sender) !== documentUrl(entry)) return;
    const send = capture(sender);
    if (send) run(send);
    else if (!current && waiting.length < 32) {
      const view = getView();
      if (view) waiting.push(reply => {
        if (getView() === view && capture(sender)) run(reply);
      });
    }
  }

  function capture(senderUrl: string): SendBridgeResult | null {
    const origin = current;
    if (!origin || origin.view !== getView() || documentUrl(senderUrl) !== origin.url) return null;
    return message => {
      if (current !== origin || origin.view !== getView()) return;
      // iOS 큐에 넣은 뒤 문서가 교체된 경우도 실행 시점에 차단한다.
      origin.view.injectJavaScript(`(() => {
        if (window.top !== window || window.__DAYLO_AUTH_LOAD__ !== ${origin.generation} ||
            window.location.href.split("#", 1)[0] !== ${JSON.stringify(origin.url)}) return;
        window.dispatchEvent(new CustomEvent("focus-hybrid-native-bridge", { detail: ${JSON.stringify(message)} }));
      })(); true;`);
    };
  }

  return { loaded, invalidate, capture, dispatch };
}
