import { createPrivateKey, sign } from "node:crypto";
import { writeFileSync } from "node:fs";

// Native에 공개키를 배포하기 전에 기존 앱과 호환되는 서명 필드를 먼저 제공한다.
const [version, sha256, output] = process.argv.slice(2);
const base = process.env.R2_PUBLIC_BASE_URL?.replace(/\/+$/, "");
const url = new URL(base);
if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
    !/^\d+\.\d+\.\d+$/.test(version) || !/^[a-f0-9]{64}$/.test(sha256)) {
  throw new Error("Invalid release metadata");
}
const release = base + "/releases/" + version;
const bundleUrl = release + "/web-ui.zip";
const manifest = {
  version, bundleUrl, entryUrl: release + "/index.html", sha256, createdAt: new Date().toISOString(),
};

const pem = process.env.WEB_UI_SIGNING_PRIVATE_KEY?.trim();
if (pem) {
  const key = createPrivateKey(pem);
  if (key.asymmetricKeyType !== "ed25519") throw new Error("Expected an Ed25519 signing key");
  const message = Buffer.from(JSON.stringify([version, bundleUrl, sha256]));
  manifest.signature = sign(null, message, key).toString("base64");
} else if (process.env.REQUIRE_WEB_UI_SIGNATURE === "true") {
  throw new Error("Web UI signing key is required for production");
} else {
  console.warn("::warning::Web UI signing key is not configured. Publishing a digest-only manifest.");
}
writeFileSync(output, JSON.stringify(manifest, null, 2));
