import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const sources = {
  "react-native": 'export const Platform = {OS:"ios"}, Linking = {}, NativeModules = {};',
  "expo-constants": "export default {};",
  "expo-web-browser": "export {};",
  "expo-crypto": `
    import { randomBytes } from "node:crypto";
    export const getRandomBytesAsync = async size => randomBytes(size);
  `,
  "expo-apple-authentication": `
    export const AppleAuthenticationScope = {FULL_NAME:1, EMAIL:2};
    export const isAvailableAsync = async () => true;
    export const nonces = [];
    export const signInAsync = async ({nonce}) => {
      nonces.push(nonce);
      return {identityToken:"test-identity"};
    };
  `,
};
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (sources[specifier]) return {shortCircuit:true,url:"data:text/javascript," + encodeURIComponent(sources[specifier])};
    if (specifier.startsWith(".") && context.parentURL.includes("/mobile/src/")) return next(specifier+".ts",context);
    return next(specifier, context);
  },
});
const { createNativeAuthBridgeDeps } = await import("../src/features/auth/nativeAuthBridge.ts");
const { nonces } = await import("expo-apple-authentication");
const { webViewDestination } = await import("../src/features/webview/nativeWebViewNavigation.ts");
hooks.deregister();

test("Apple 요청마다 새 nonce를 발급하고 같은 값을 API에 전달한다", async t => {
  const api = "https://api.invalid";
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url,input) => {
    assert.equal(url,api+"/auth/apple/native");
    requests.push(JSON.parse(input.body).nonce);
    return Response.json({token:"test",userId:"one"});
  });
  const { signInApple } = createNativeAuthBridgeDeps({hybridApiOrigin:api});
  await signInApple();
  await signInApple();
  assert.notEqual(nonces[0],nonces[1]);
  assert.match(nonces[0],/^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(requests,nonces);
});

test("WebView는 앱 엔트리와 해시 탐색만 수락한다", () => {
  const entry = "file:///bundle/index.html";
  assert.equal(webViewDestination(entry+"#/tasks",entry),"entry");
  assert.equal(webViewDestination("https://example.invalid/",entry),"external");
  for (const target of ["file:///bundle/other.html","about:blank","blob:null/a","data:text/html,hello",entry+"?next"]) {
    assert.equal(webViewDestination(target,entry),"blocked");
  }
});
