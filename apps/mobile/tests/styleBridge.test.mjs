import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { parseDayloStyle, nativeAppearance, readStyleMirror } = require("../src/shared/dayloColor.ts");
const light = ["#F8F7F4","#F3F3F0","#F1F6F1","#F4EBDD"];
const dark = ["#17171D","#101010","#13221E","#251E19"];

test("only fixed presets and consistent modes cross the native bridge", () => {
  for (const preset of ["__proto__", 1, "unknown", null, ["soft"]]) {
    assert.equal(parseDayloStyle({preset, mode:"system", resolved:"dark"}), null);
  }
  for (const mode of ["light", "automatic", null]) {
    assert.equal(parseDayloStyle({preset:"studio", mode, resolved:"dark"}), null);
  }
  assert.deepEqual(parseDayloStyle({preset:"studio", mode:"dark", resolved:"dark", canvas:"red"}),
    {preset:"studio",mode:"dark",resolved:"dark"});
  assert.equal(readStyleMirror("not JSON"), null);
  assert.equal(readStyleMirror('{"preset":"studio"}'), null);
});

test("all presets follow the system appearance unless a fixed mode was chosen", () => {
  for (const [i,preset] of ["original","studio","soft","folio"].entries()) {
    const saved = readStyleMirror(JSON.stringify({preset,mode:"system",resolved:"light"}));
    assert.equal(nativeAppearance(saved, "dark").canvas, dark[i]);
    assert.equal(nativeAppearance(saved, "light").canvas, light[i]);
    assert.equal(nativeAppearance({...saved, mode:"light"}, "dark").canvas, light[i]);
    assert.equal(nativeAppearance({...saved, mode:"dark"}, "light").canvas, dark[i]);
  }
});

test("style sync follows the WebView route and ignores unrelated messages", async () => {
  const { routeWebViewBridgeMessage } = require("../src/features/bridge/routeWebViewBridgeMessage.ts");
  const synced = [];
  const deps = {syncStyle: payload => {
    const parsed = parseDayloStyle(payload);
    if (parsed) synced.push(parsed);
  }};
  const payload = {preset: "folio", mode: "light", resolved: "light"};
  assert.equal(await routeWebViewBridgeMessage({type:"REST_STYLE_SYNC", payload}, deps), true);
  assert.equal(await routeWebViewBridgeMessage({type:"REST_STYLE_SYNC", payload: {}}, deps), true);
  assert.equal(await routeWebViewBridgeMessage({type:"REST_STYLE_SYNC", payload}, {}), false);
  assert.equal(await routeWebViewBridgeMessage({type:"UNKNOWN", payload}, deps), false);
  assert.deepEqual(synced, [payload]);
});
