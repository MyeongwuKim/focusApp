import assert from "node:assert/strict";
import test from "node:test";
import {createRequire} from "node:module";

const require = createRequire(import.meta.url);
const {handleAuthBridgeMessage} = require("../src/features/bridge/handlers/authBridgeHandlers.ts");
const session = { token: "fake", userId: "user" };
const login = {type:"REST_AUTH_GOOGLE_LOGIN_REQUEST", requestId:"one"};

test("one native sign-in at a time, duplicate ID consumed, then Apple can sign in", async () => {
  const responses = [];
  const {promise, resolve} = Promise.withResolvers();
  let calls = 0;
  const deps = {
    sendBridgeResult: message => responses.push(message),
    signInGoogle: () => {calls++; return promise;},
    signInApple: async () => session,
  };
  const pending = handleAuthBridgeMessage(login, deps);
  assert.equal(await handleAuthBridgeMessage(login, deps), true);
  await handleAuthBridgeMessage({...login, requestId:"other"}, deps);
  assert.equal(calls, 1);
  resolve(session);
  assert.equal(await pending, true);
  await handleAuthBridgeMessage({type:"REST_AUTH_APPLE_LOGIN_REQUEST", requestId:"apple"}, deps);
  assert.deepEqual(responses, [
    {type:"REST_AUTH_GOOGLE_LOGIN_RESULT",requestId:"other",payload:{ok:false,error:"NATIVE_LOGIN_BUSY"}},
    {type:"REST_AUTH_GOOGLE_LOGIN_RESULT",requestId:"one",payload:{ok:true,...session}},
    {type:"REST_AUTH_APPLE_LOGIN_RESULT",requestId:"apple",payload:{ok:true,...session}},
  ]);
});

test("provider payloads and error details do not reach the web page", async () => {
  for (const [message, expected] of [
    ["invalid id token from OAuth", "GOOGLE_NATIVE_LOGIN_FAILED"],
    ["GOOGLE_NATIVE_LOGIN_CANCELLED", "GOOGLE_NATIVE_LOGIN_CANCELLED"],
    ["ACCOUNT_LINK_REQUIRED", "ACCOUNT_LINK_REQUIRED"],
  ]) {
    const results = [];
    const deps = {
      sendBridgeResult: result => results.push(result),
      signInGoogle: async () => { throw new Error(message); },
    };
    assert.equal(await handleAuthBridgeMessage({type:"REST_AUTH_LEGACY_LOGIN_REQUEST", requestId:"bad"},deps), false);
    assert.equal(await handleAuthBridgeMessage(login,deps), true);
    assert.deepEqual(results, [
      {type:"REST_AUTH_GOOGLE_LOGIN_RESULT",requestId:login.requestId,payload:{ok:false,error:expected}},
    ]);
  }
});
