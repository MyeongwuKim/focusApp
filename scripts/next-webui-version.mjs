import { readFileSync } from "node:fs";

function parseVersion(version) {
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error("Expected a version in x.y.z format.");
  }
  return version.split(".").map(BigInt);
}

const [channel, releasesPath] = process.argv.slice(2);
const config = JSON.parse(readFileSync("apps/mobile/app-version.json", "utf8"));
const { ios, android } = config[channel];
if (ios !== android) {
  throw new Error("A shared Web UI release requires matching iOS and Android versions.");
}

// 앱 버전을 하한으로 두고, 이미 배포된 웹 번들보다 항상 높은 버전을 발급한다.
const app = parseVersion(ios);
let next = app;
const releases = JSON.parse(readFileSync(releasesPath, "utf8"));
for (const { Prefix } of releases.CommonPrefixes ?? []) {
  const match = /^releases\/(\d+\.\d+\.\d+)\/$/.exec(Prefix);
  if (!match) continue;

  const version = parseVersion(match[1]);
  const index = version.findIndex((part, i) => part !== next[i]);
  if (index === -1 || version[index] > next[index]) {
    next = [version[0], version[1], version[2] + 1n];
  }
}
console.log(next.join("."));
