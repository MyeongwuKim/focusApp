type NativeWebViewBridge = {
  postMessage: (message: string) => void;
};

declare global {
  interface Window {
    __HYBRID_GOOGLE_LOGIN__?: boolean;
    __HYBRID_NATIVE_PLATFORM__?: string;
  }
}

type NativePlatform = "ios" | "android" | "web" | "unknown";

function hasWindow() {
  return typeof window !== "undefined";
}

export function getNativeWebViewBridge(): NativeWebViewBridge | null {
  if (!hasWindow()) {
    return null;
  }

  const maybeBridge = (window as Window & { ReactNativeWebView?: NativeWebViewBridge }).ReactNativeWebView;
  if (!maybeBridge || typeof maybeBridge.postMessage !== "function") {
    return null;
  }

  return maybeBridge;
}

export function isNativeWebViewRuntime() {
  return hasWindow() && window.location.protocol === "file:" && Boolean(getNativeWebViewBridge());
}

export function getNativePlatform(): NativePlatform {
  if (!hasWindow()) {
    return "web";
  }

  const platform = window.__HYBRID_NATIVE_PLATFORM__;
  if (platform === "ios" || platform === "android") {
    return platform;
  }

  return isNativeWebViewRuntime() ? "unknown" : "web";
}
