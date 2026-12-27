import { Buffer } from "node:buffer";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import JSZip from "jszip";

// Node에서는 Expo 저장소만 메모리로 대체하고 워커의 ZIP 해제와 버전 판단은 그대로 실행한다.
const fsModule = `
  export const cacheDirectory = "memory://", documentDirectory = cacheDirectory;
  export const EncodingType = { UTF8: "utf8", Base64: "base64" };
  const files = new Map();
  export const getInfoAsync = async path => ({ exists: files.has(path) });
  export const makeDirectoryAsync = async () => {};
  export const writeAsStringAsync = async (path, value, {encoding}) =>
    files.set(path, Buffer.from(value, encoding).toString());
  export const readAsStringAsync = async path => files.get(path);
  export async function deleteAsync(dir) {
    for (const key of files.keys()) if (key.startsWith(dir)) files.delete(key);
  }
  export async function moveAsync({from, to}) {
    for (const [key, value] of files) if (key.startsWith(from)) files.set(key.replace(from,to), value);
    await deleteAsync(from);
  }
`;
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "expo-crypto") {
      const crypto = `
        import { webcrypto } from "node:crypto";
        export const CryptoDigestAlgorithm = { SHA256: "SHA-256" };
        export const digest = (algorithm, bytes) => webcrypto.subtle.digest(algorithm, bytes);
      `;
      return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(crypto) };
    }
    if (specifier === "expo-file-system/legacy") {
      return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(fsModule) };
    }
    return next(specifier, context);
  },
});
const worker = await import("../src/features/webui/webUiVersionWorker.ts");
const fs = await import("expo-file-system/legacy");
hooks.deregister();

const input = {
  releaseChannel: "dev", manifestUrl: "https://fixture.invalid/version",
  embeddedFiles: [{ path: "index.html", contentBase64: Buffer.from("base").toString("base64") }],
};

const sha = data => createHash("sha256").update(new Uint8Array(data)).digest("hex");
function signManifest(manifest) {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  process.env.EXPO_PUBLIC_WEB_UI_SIGNING_PUBLIC_KEY =
    publicKey.export({format:"der", type:"spki"}).subarray(-32).toString("base64");
  const bytes = Buffer.from(JSON.stringify([manifest.version, manifest.bundleUrl, manifest.sha256]));
  return sign(null, bytes, privateKey).toString("base64");
}

async function fixture(t, version = "2.0.0") {
  const key = process.env.EXPO_PUBLIC_WEB_UI_SIGNING_PUBLIC_KEY;
  delete process.env.EXPO_PUBLIC_WEB_UI_SIGNING_PUBLIC_KEY;
  t.after(() => {
    if (key === undefined) delete process.env.EXPO_PUBLIC_WEB_UI_SIGNING_PUBLIC_KEY;
    else process.env.EXPO_PUBLIC_WEB_UI_SIGNING_PUBLIC_KEY = key;
  });
  const zip = new JSZip().file("index.html", "<main>Daylo</main>");
  const data = await zip.generateAsync({ type:"arraybuffer" });
  const events = [];
  const send = t.mock.fn(function () {
    this.status = 200;
    this.onprogress({ loaded: 64, total: data.byteLength, lengthComputable: true });
    this.response = data;
    this.onload();
  });
  const initialXhr = globalThis.XMLHttpRequest;
  globalThis.XMLHttpRequest = class { open() {} abort() {} send = send; };
  t.after(() => { globalThis.XMLHttpRequest = initialXhr; });
  const manifest = {version, bundleUrl:"https://fixture.invalid/web.zip", sha256:sha(data)};
  t.mock.method(globalThis, "fetch", async url => url === input.manifestUrl
    ? Response.json(manifest)
    : new Response(data));
  await worker.prepareWebUiBundleVersion({ ...input, forceEmbeddedRefresh: true });
  const run = () => worker.prepareWebUiBundleVersion({ ...input, onProgress: event => events.push(event) });
  return { data, events, run, send, manifest };
}

test("업데이트가 있을 때 전송 바이트와 실제 ZIP 처리 순서를 알린다", async t => {
  const {data, events, run} = await fixture(t);
  await run();
  assert.deepEqual(events.filter(event => typeof event === "object"), [
    { phase:"download", receivedBytes:0, totalBytes:null },
    { phase:"download", receivedBytes:64, totalBytes:data.byteLength },
    { phase:"verify" }, { phase:"extract" },
  ]);
  assert.equal(events.at(-1), "업데이트 적용 완료");
  assert.equal((await worker.readStoredWebUiReleaseSnapshot()).version, "2.0.0");
});

test("최초 웹 설치 후 같은 버전과 하위 버전은 건너뛴다", async t => {
  const {run, send, events} = await fixture(t, "1.0.0");
  await run();
  assert.equal(send.mock.callCount(), 1);
  events.length = 0;
  await run();
  assert.equal(send.mock.callCount(), 1);
  assert.deepEqual(events, ["초기 번들 준비중...", "버전 체크중...", "앱 시작중..."]);
  globalThis.fetch.mock.mockImplementationOnce(async () => Response.json({version:"0.9.0"}));
  await run();
  assert.equal(send.mock.callCount(), 1);
  assert.equal((await worker.readStoredWebUiReleaseSnapshot()).version, "1.0.0");
  events.length = 0;
  await worker.prepareWebUiBundleVersion({ ...input, forceEmbeddedRefresh:true, onProgress: event => events.push(event) });
  assert.equal(await worker.readStoredWebUiReleaseSnapshot(), null);
  assert.deepEqual(events, ["초기 번들 준비중...", "앱 시작중..."]);
});

test("전체 크기가 없거나 전송량보다 작으면 비율을 표시하지 않는다", async t => {
  const {data, run, send, events} = await fixture(t);
  send.mock.mockImplementation(function () {
    this.status = 200;
    this.onprogress({loaded:5, total:-1, lengthComputable:false});
    this.onprogress({loaded:26, total:19, lengthComputable:true});
    this.response = data;
    this.onload();
  });
  await run();
  assert.deepEqual(events.filter(event => event.phase === "download").slice(1), [
    {phase:"download", receivedBytes:5, totalBytes:null},
    {phase:"download", receivedBytes:26, totalBytes:null},
  ]);
});

test("시간 초과·HTTP 오류·잘못된 ZIP은 설치 버전을 유지하고 다음 시도에서 복구한다", async t => {
  const {run, send, events, manifest} = await fixture(t);
  globalThis.fetch.mock.mockImplementationOnce(async () =>
    Response.json({...manifest,version:"1.0.0"}));
  await run();
  events.length = 0;
  for (const [fail, error] of [
    [function () { this.ontimeout(); }, /WEB_UI_BUNDLE_FETCH_TIMEOUT/],
    [function () { this.status=503; this.onload(); }, /WEB_UI_BUNDLE_HTTP_503/],
  ]) {
    send.mock.mockImplementationOnce(fail);
    await assert.rejects(run, error);
    assert.equal((await worker.readStoredWebUiReleaseSnapshot()).version, "1.0.0");
    assert.equal(events.some(event => event.phase === "extract" || event === "앱 시작중..."), false);
  }
  for (const validHash of [false,true]) {
    if (validHash) globalThis.fetch.mock.mockImplementationOnce(async () =>
      Response.json({...manifest,sha256:sha(new ArrayBuffer(7))}));
    send.mock.mockImplementationOnce(function () {
      this.status=200; this.response=new ArrayBuffer(7); this.onload();
    });
    const { entryUri } = await run();
    assert.equal(events.at(-1), "앱 시작중...");
    assert.equal(await fs.readAsStringAsync(entryUri), "<main>Daylo</main>");
    assert.equal((await worker.readStoredWebUiReleaseSnapshot()).version, "1.0.0");
  }
  await run();
  assert.equal((await worker.readStoredWebUiReleaseSnapshot()).version, "2.0.0");
});

test("네트워크가 끊기면 원격 확인 실패를 전파하며 기존 활성 경로와 내장 실행을 유지한다", async t => {
  const {run, send} = await fixture(t);
  globalThis.fetch.mock.mockImplementationOnce(async () => { throw new Error("offline"); });
  await assert.rejects(run, /offline/);
  assert.equal(send.mock.callCount(), 0);
  const prepared = await worker.prepareWebUiBundleVersion({ ...input, manifestUrl:null, releaseChannel:"none" });
  assert.equal(prepared.entryUri, "memory://web-ui/active/index.html");
});

test("15초가 지나면 수신을 중단하고 다음 시도의 진행량과 분리한다", async t => {
  const {run, send} = await fixture(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const started = Promise.withResolvers();
  send.mock.mockImplementationOnce(function () {
    this.abort = t.mock.fn();
    started.resolve(this);
  });
  const rejected = assert.rejects(run, /WEB_UI_BUNDLE_FETCH_TIMEOUT/);
  const request = await started.promise;
  t.mock.timers.tick(15000);
  await rejected;
  assert.equal(request.abort.mock.callCount(), 1);
  assert.equal(request.onprogress, null);
  t.mock.timers.reset();
  await run();
  assert.equal((await worker.readStoredWebUiReleaseSnapshot()).version, "2.0.0");
});

test("채널이 바뀌면 이전 채널의 높은 웹 버전을 비교에 쓰지 않는다", async t => {
  const {run, send, manifest} = await fixture(t);
  await run();
  const prod = {...manifest,version:"0.9.0", bundleUrl:"https://fixture.invalid/prod.zip"};
  prod.signature = signManifest(prod);
  globalThis.fetch.mock.mockImplementationOnce(async () => Response.json(prod));
  await worker.prepareWebUiBundleVersion({ ...input, releaseChannel: "prod" });
  assert.equal(send.mock.callCount(), 2);
  const installed = await worker.readStoredWebUiReleaseSnapshot();
  assert.equal(installed.channel, "prod");
  assert.equal(installed.version, "0.9.0");
});

test("운영용 키가 없으면 다운로드와 기존 원격 캐시를 모두 건너뛰고 내장본을 실행한다", async t => {
  const { run } = await fixture(t);
  await run();
  const { entryUri } = await worker.prepareWebUiBundleVersion({ ...input, releaseChannel: "prod" });
  assert.equal(globalThis.fetch.mock.callCount(),1);
  assert.equal(await fs.readAsStringAsync(entryUri), "base");
  assert.equal(await worker.readStoredWebUiReleaseSnapshot(), null);
});

test("HTTPS 배포 출처나 체크섬이 잘못되면 활성 파일을 보존한다", async t => {
  const { run, send, manifest } = await fixture(t);
  const stored = "memory://web-ui/active/index.html";
  await worker.prepareWebUiBundleVersion({...input, manifestUrl:"http://fixture.invalid"});
  assert.equal(globalThis.fetch.mock.callCount(), 0);
  for (const change of [
    {bundleUrl:"https://other.invalid/web.zip"}, {bundleUrl:"http://fixture.invalid/web.zip"},
    {sha256:undefined}, {sha256:"00"},
  ]) {
    globalThis.fetch.mock.mockImplementationOnce(async () => Response.json({...manifest,...change}));
    await run();
  }
  assert.equal(send.mock.callCount(),0);
  send.mock.mockImplementationOnce(function () {
    this.status=200;
    this.responseURL="https://other.invalid/archive.zip";
    this.onload();
  });
  await run();
  assert.equal(await fs.readAsStringAsync(stored), "base");
  manifest.sha256 = "0".repeat(64);
  await run();
  assert.equal(await fs.readAsStringAsync(stored), "base");
});

test("공개 키 설정 후 기존 버전도 다시 인증하고 세 필드가 모두 서명된 배포만 수락한다", async t => {
  const { run, send, manifest } = await fixture(t);
  await run();
  const signature = signManifest(manifest);
  globalThis.fetch.mock.mockImplementationOnce(async () => Response.json({...manifest,version:"1.0.0"}));
  assert.equal(await fs.readAsStringAsync((await run()).entryUri), "base");
  assert.equal(await fs.readAsStringAsync((await run()).entryUri), "base");
  manifest.signature = signature;
  for (const change of [{version:"2.0.1"}, {bundleUrl:manifest.bundleUrl+"?new"}, {sha256:"0".repeat(64)}]) {
    globalThis.fetch.mock.mockImplementationOnce(async () => Response.json({...manifest,...change}));
    assert.equal(await fs.readAsStringAsync((await run()).entryUri), "base");
  }
  assert.equal(send.mock.callCount(),1);
  await run();
  assert.equal(send.mock.callCount(),2);
  manifest.version = "3.0.0";
  const fallback = await run();
  assert.equal(await fs.readAsStringAsync(fallback.entryUri), "<main>Daylo</main>");
  assert.equal((await worker.readStoredWebUiReleaseSnapshot()).version, "2.0.0");
  assert.equal(send.mock.callCount(),2);
});
