import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import test from "node:test";

test("운영 웹 번들은 서명 키가 있어야 배포하며 앱이 받는 메타데이터를 서명한다", t => {
  const dir = mkdtempSync(join(tmpdir(), "daylo-manifest-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "manifest.json");
  const script = fileURLToPath(new URL("./create-webui-manifest.mjs", import.meta.url));
  const run = (key, requireSignature) => spawnSync(process.execPath, [script, "1.2.3", "b".repeat(64), file], {
    env: {
      WEB_UI_SIGNING_PRIVATE_KEY: key,
      R2_PUBLIC_BASE_URL: "https://example.invalid/",
      REQUIRE_WEB_UI_SIGNATURE: requireSignature,
    },
    encoding: "utf8",
  });
  assert.notEqual(run("", "true").status, 0);
  assert.equal(run("", "false").status, 0);
  assert.equal(JSON.parse(readFileSync(file)).signature, undefined);
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const result = run(privateKey.export({ type: "pkcs8", format: "pem" }), "true");
  assert.equal(result.status, 0);
  assert.doesNotMatch(result.stdout + result.stderr, /PRIVATE KEY/);
  const { version, bundleUrl, sha256, signature } = JSON.parse(readFileSync(file));
  assert.equal(bundleUrl, "https://example.invalid/releases/1.2.3/web-ui.zip");
  assert.ok(verify(null, Buffer.from(JSON.stringify([version, bundleUrl, sha256])), publicKey, Buffer.from(signature, "base64")));
});
