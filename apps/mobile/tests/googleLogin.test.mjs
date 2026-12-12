import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { signInWithGoogle } = require("../src/features/auth/googleLogin.ts");

const clientId = "123456-app.apps.googleusercontent.com";
const redirect = "com.googleusercontent.apps.123456-app:/oauthredirect";
const apiOrigin = "https://test.invalid";
const challenge = {
  state: "s".repeat(43), nonce: "n".repeat(43), codeVerifier: "v".repeat(43), codeChallenge: "c".repeat(43),
};

function setup() {
  const requests = [];
  const deps = {
    clientId, apiOrigin,
    fetch: async (url, options) => {
      requests.push({url, options});
      if (url === apiOrigin + "/auth/google/challenge") return Response.json(challenge);
      if (url === "https://oauth2.googleapis.com/token") return Response.json({id_token: "google-id", access_token:"unused"});
      if (url === apiOrigin + "/auth/google/native") return Response.json({token: "session", userId:"uid"});
      throw new Error("unexpected request");
    },
    openAuthSessionAsync: async (url, callback) => {
      const auth = new URL(url);
      assert.equal(auth.origin + auth.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
      assert.equal(callback, redirect);
      assert.equal(auth.searchParams.get("client_id"), clientId);
      assert.equal(auth.searchParams.get("redirect_uri"), redirect);
      assert.equal(auth.searchParams.get("state"), challenge.state);
      assert.equal(auth.searchParams.get("nonce"), challenge.nonce);
      assert.equal(auth.searchParams.get("code_challenge_method"), "S256");
      assert.equal(auth.searchParams.get("code_challenge"), challenge.codeChallenge);
      assert.equal(auth.searchParams.has("code_verifier"), false);
      return {type:"success", url: redirect + "?code=one%2Ftime&state=" + challenge.state};
    },
    dismissAuthSession() {},
  };
  return {requests, deps};
}

test("iOS uses a single PKCE exchange and returns only the Daylo session", async () => {
  const {requests, deps} = setup();
  assert.deepEqual(await signInWithGoogle(deps), {token:"session", userId:"uid"});
  assert.equal(requests.length, 3);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(requests[1].options.body)), {
    client_id:clientId, code:"one/time", code_verifier:challenge.codeVerifier,
    redirect_uri:redirect, grant_type:"authorization_code",
  });
  assert.deepEqual(JSON.parse(requests[2].options.body), {identityToken:"google-id", nonce:challenge.nonce});
});

test("wrong callback, duplicated or mismatched state, rejected and cancelled requests never exchange a code", async () => {
  for (const result of [
    {type:"success",url:"other:/oauthredirect?code=bad&state="+challenge.state},
    {type:"success",url:redirect+"/wrong?code=bad&state="+challenge.state},
    {type:"success",url:redirect+"?code=bad&state="+challenge.state+"&state=second"},
    {type:"success",url:redirect+"?code=bad&state=different"},
    {type:"success",url:redirect+"?code=bad&code=second&state="+challenge.state},
    {type:"success",url:redirect+"?error=access_denied&state="+challenge.state},
    {type:"cancel"}, {type:"dismiss"},
  ]) {
    const {requests, deps} = setup();
    deps.openAuthSessionAsync = async () => result;
    const cancelled = result.type !== "success" || result.url.includes("access_denied");
    await assert.rejects(signInWithGoogle(deps), cancelled ? /LOGIN_CANCELLED/ : /LOGIN_FAILED/);
    assert.equal(requests.length, 1);
  }
});

test("a late callback cannot exchange tokens after timeout and the iOS window is dismissed", async t => {
  t.mock.timers.enable({apis:["setTimeout"]});
  const {requests, deps} = setup();
  const opened = Promise.withResolvers();
  const callback = Promise.withResolvers();
  let closed = 0;
  deps.openAuthSessionAsync = () => {opened.resolve(); return callback.promise;};
  deps.dismissAuthSession = () => {closed++;};
  const login = signInWithGoogle(deps);
  await opened.promise;
  t.mock.timers.tick(120000);
  await assert.rejects(login, /LOGIN_TIMEOUT/);
  assert.equal(closed, 1);
  callback.resolve({type:"success",url:redirect+"?code=late&state="+challenge.state});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 1);
});

test("an existing unrelated account does not produce a new session", async () => {
  const {deps} = setup();
  const request = deps.fetch;
  deps.fetch = (url, options) => url.endsWith("/native")
    ? Response.json({code:"ACCOUNT_LINK_REQUIRED"},{status:409})
    : request(url, options);
  await assert.rejects(signInWithGoogle(deps), /ACCOUNT_LINK_REQUIRED/);
});
