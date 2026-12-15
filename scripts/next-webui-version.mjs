import { readFileSync } from "node:fs";

function parseVersion(version) {
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error("Expected a version in x.y.z format.");
  }
  return version.split(".").map(BigInt);
}

// 채널별 R2 웹 릴리스 중 가장 높은 버전의 패치를 올린다.
const [releasesPath] = process.argv.slice(2);
let latest = null;
const releases = JSON.parse(readFileSync(releasesPath, "utf8"));
for (const { Prefix } of releases.CommonPrefixes ?? []) {
  const match = /^releases\/(\d+\.\d+\.\d+)\/$/.exec(Prefix);
  if (!match) continue;

  const version = parseVersion(match[1]);
  if (latest) {
    const index = version.findIndex((part, i) => part !== latest[i]);
    if (index === -1 || version[index] < latest[index]) continue;
  }
  latest = version;
}
console.log(latest ? [latest[0], latest[1], latest[2] + 1n].join(".") : "1.0.0");
