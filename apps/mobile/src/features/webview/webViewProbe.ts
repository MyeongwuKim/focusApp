/** 복귀한 로컬 문서에서 프레임이 다시 진행되는지 확인한다. 화면 내용은 전송하지 않는다. */
export function webViewProbeScript(entry: string, id: number) {
  return `(() => {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (window.top !== window || window.location.href.split("#", 1)[0] !== ${JSON.stringify(entry)}) return;
      window.ReactNativeWebView?.postMessage(JSON.stringify({ type: "DAYLO_WEBVIEW_AWAKE", id: ${id} }));
    }));
  })(); true;`;
}

/** 저장한 URL 자체는 열지 않는다. 같은 번들의 화면과 날짜·페이지 외의 일회성 액션은 제외한다. */
export function restoreWebViewUri(entry: string, lastUrl: string) {
  if (!lastUrl.startsWith(entry + "#/")) return entry;
  const [path, query] = lastUrl.slice(entry.length + 1).split("?", 2);
  if (!/^\/(?:date-tasks|thinking-space|calendar|memo|activity|settings(?:\/[a-z-]+)?)$/.test(path)) return entry;
  const params = new URLSearchParams(query);
  const restored = new URLSearchParams();
  for (const key of ["date", "page"]) {
    const value = params.get(key);
    if (value) restored.set(key, value);
  }
  const search = restored.toString();
  return entry + "#" + path + (search ? "?" + search : "");
}

/** 주입만으로는 이동을 보장할 수 없다. 가장 최근에 요청한 해시를 웹이 적용할 때까지 보관한다. */
export function createPendingWebViewRoute() {
  let id = 0;
  let path: string | null = null;
  return {
    request(target: string) {
      id++;
      path = target;
    },
    target: () => path,
    script(entry: string) {
      if (!path) return null;
      return `(() => {
        if (window.top !== window || window.location.href.split("#", 1)[0] !== ${JSON.stringify(entry)}) return;
        window.location.hash = ${JSON.stringify("#" + path)};
        window.ReactNativeWebView?.postMessage(JSON.stringify({ type: "DAYLO_ROUTE_APPLIED", id: ${id} }));
      })(); true;`;
    },
    acknowledge(applied: unknown) {
      if (applied === id) path = null;
    },
  };
}
