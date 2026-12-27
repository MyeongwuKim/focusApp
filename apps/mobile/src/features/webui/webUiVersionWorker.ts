import * as FileSystem from "expo-file-system/legacy";
import { CryptoDigestAlgorithm, digest } from "expo-crypto";
import { toByteArray } from "base64-js";
import JSZip from "jszip";
import nacl from "tweetnacl";
import type { EmbeddedWebUiFile } from "./embeddedWebUiBundle";

const WEB_UI_ROOT_DIR = `${FileSystem.cacheDirectory ?? FileSystem.documentDirectory ?? ""}web-ui/`;
const WEB_UI_ACTIVE_DIR = `${WEB_UI_ROOT_DIR}active/`;
const WEB_UI_STAGING_DIR = `${WEB_UI_ROOT_DIR}staging/`;
// 설치 기록을 활성 웹 파일과 함께 교체해 내장 번들이나 삭제된 캐시에 이전 버전이 남지 않게 한다.
const WEB_UI_RELEASE_STATE_FILE_URI = `${WEB_UI_ACTIVE_DIR}.web-ui-release.json`;
const WEB_UI_MANIFEST_FETCH_TIMEOUT_MS = 5000;
const WEB_UI_BUNDLE_FETCH_TIMEOUT_MS = 15000;

export type WebUiReleaseChannel = "dev" | "prod" | "none";
export type WebUiVersionProgress =
  | "초기 번들 준비중..."
  | "버전 체크중..."
  | "앱 번들 설치중..."
  | { phase: "download"; receivedBytes: number; totalBytes: number | null }
  | { phase: "verify" | "extract" }
  | "업데이트 적용 완료"
  | "앱 시작중...";

class WebUiVerificationError extends Error {}

type WebUiManifest = {
  version: string;
  bundleUrl?: string;
  entryUrl?: string;
  sha256?: string;
  signature?: string;
  createdAt?: string;
};

type StoredWebUiReleaseState = {
  version: string;
  verifiedWith: string;
  channel?: WebUiReleaseChannel;
  updatedAt: string;
};

export type StoredWebUiReleaseSnapshot = {
  version: string;
  channel: WebUiReleaseChannel | "unknown";
  updatedAt: string;
};

export function resolveWebUiReleaseChannel(input: {
  explicitChannel?: string;
  isDev: boolean;
}): WebUiReleaseChannel {
  const channel = input.explicitChannel?.trim().toLowerCase();
  if (channel === "dev" || channel === "prod" || channel === "none") {
    return channel;
  }
  return input.isDev ? "dev" : "prod";
}

export function resolveWebUiManifestUrl(input: {
  channel: WebUiReleaseChannel;
  manifestUrl?: string;
}) {
  if (input.channel === "none") {
    return null;
  }
  return normalizeOptionalUrl(input.manifestUrl);
}

export async function prepareWebUiBundleVersion(input: {
  embeddedFiles: EmbeddedWebUiFile[];
  releaseChannel: WebUiReleaseChannel;
  manifestUrl: string | null;
  forceEmbeddedRefresh?: boolean;
  onProgress?: (message: WebUiVersionProgress) => void;
}) {
  input.onProgress?.("초기 번들 준비중...");
  await FileSystem.makeDirectoryAsync(WEB_UI_ROOT_DIR, { intermediates: true });

  const publicKey = process.env.EXPO_PUBLIC_WEB_UI_SIGNING_PUBLIC_KEY?.trim() || "";
  // 운영 앱에 검증 키가 없으면 이전 원격 캐시도 신뢰하지 않고 앱 내장본만 실행한다.
  const embeddedOnly = input.forceEmbeddedRefresh || input.releaseChannel === "none" ||
    (input.releaseChannel === "prod" && !publicKey);
  const manifestUrl = embeddedOnly ? null : input.manifestUrl;
  const activeIndexUri = `${WEB_UI_ACTIVE_DIR}index.html`;
  const activeIndexInfo = await FileSystem.getInfoAsync(activeIndexUri);
  if (!activeIndexInfo.exists || !manifestUrl) {
    await writeEmbeddedWebUiToDirectory(input.embeddedFiles, WEB_UI_ACTIVE_DIR);
  }

  const verifiedActiveIndexInfo = await FileSystem.getInfoAsync(activeIndexUri);
  if (!verifiedActiveIndexInfo.exists) {
    throw new Error(`WEB_UI_INDEX_MISSING:${activeIndexUri}`);
  }

  let canReuseActive = false;
  let installed = false;

  try {
    if (manifestUrl) {
      const origin = requireReleaseOrigin(manifestUrl);
      const verifiedWith = JSON.stringify([origin, publicKey]);
      const previousRelease = await readStoredWebUiReleaseState();
      const currentVersion =
        previousRelease?.channel === input.releaseChannel ? previousRelease.version : null;
      canReuseActive = currentVersion !== null && previousRelease?.verifiedWith === verifiedWith;
      input.onProgress?.("버전 체크중...");
      const manifestResponse = await withTimeout(
        fetch(manifestUrl),
        WEB_UI_MANIFEST_FETCH_TIMEOUT_MS,
        "WEB_UI_MANIFEST_FETCH_TIMEOUT"
      );

      if (!manifestResponse.ok) {
        throw new Error(`WEB_UI_MANIFEST_HTTP_${manifestResponse.status}`);
      }
      if (manifestResponse.url) requireReleaseOrigin(manifestResponse.url, origin);

      let manifest: WebUiManifest;
      try {
        manifest = (await manifestResponse.json()) as WebUiManifest;
      } catch {
        throw new WebUiVerificationError("WEB_UI_MANIFEST_PARSE_FAILED");
      }

      const remoteVersion =
        typeof manifest?.version === "string" ? manifest.version.trim() : "";
      if (!parseSemver(remoteVersion)) {
        throw new WebUiVerificationError("WEB_UI_MANIFEST_VERSION_INVALID");
      }

      const compared = currentVersion ? compareSemver(remoteVersion, currentVersion) : null;
      // 검증 도입 전 캐시와 서명 키 변경 후 캐시는 버전이 같아도 다시 검증한다.
      if (compared === null || compared > 0 || (compared === 0 && !canReuseActive)) {
        const { bundleUrl, sha256 } = validateManifest(manifest, origin, publicKey);

        input.onProgress?.("앱 번들 설치중...");
        const zipArrayBuffer = await downloadWebUiZip(bundleUrl, origin, input.onProgress);
        input.onProgress?.({ phase: "verify" });
        const hash = await digest(CryptoDigestAlgorithm.SHA256, new Uint8Array(zipArrayBuffer));
        const actual = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
        if (actual !== sha256.toLowerCase()) throw new WebUiVerificationError("WEB_UI_BUNDLE_HASH_MISMATCH");
        try {
          await extractWebUiZipToDirectory({
            zipArrayBuffer,
            directoryUri: WEB_UI_STAGING_DIR,
            onProgress: input.onProgress,
          });
        } catch {
          throw new WebUiVerificationError("WEB_UI_BUNDLE_EXTRACT_FAILED");
        }

        await FileSystem.deleteAsync(WEB_UI_ACTIVE_DIR, { idempotent: true });
        await FileSystem.moveAsync({
          from: WEB_UI_STAGING_DIR,
          to: WEB_UI_ACTIVE_DIR,
        });

        await writeStoredWebUiReleaseState({
          version: remoteVersion,
          channel: input.releaseChannel,
          verifiedWith,
        });

        installed = true;
        console.log("Upgraded web-ui release from R2:", {
          channel: input.releaseChannel,
          from: currentVersion,
          to: remoteVersion,
        });
      } else if (compared < 0) {
        if (!canReuseActive) throw new WebUiVerificationError("WEB_UI_BUNDLE_VERIFICATION_REQUIRED");
        console.log("Skipped downgrade web-ui release:", {
          channel: input.releaseChannel,
          current: currentVersion,
          remote: remoteVersion,
        });
      }
    }
  } catch (error) {
    if (!(error instanceof WebUiVerificationError)) throw error;
    // 새 배포 검증에 실패하면 현재 키·채널로 검증한 기존본만 유지한다.
    // 이전 정책의 캐시를 포함해 검증 이력을 신뢰할 수 없으면 앱 내장본으로 복원한다.
    if (!canReuseActive && activeIndexInfo.exists) {
      await writeEmbeddedWebUiToDirectory(input.embeddedFiles, WEB_UI_ACTIVE_DIR);
    }
    console.warn("Skipped unverified web-ui release:", error.message);
  } finally {
    await FileSystem.deleteAsync(WEB_UI_STAGING_DIR, { idempotent: true }).catch(
      () => undefined
    );
  }
  input.onProgress?.(installed ? "업데이트 적용 완료" : "앱 시작중...");

  return {
    localIndexUri: activeIndexUri,
    entryUri: activeIndexUri,
  };
}

export async function readStoredWebUiReleaseSnapshot(): Promise<StoredWebUiReleaseSnapshot | null> {
  const stored = await readStoredWebUiReleaseState();
  if (!stored) {
    return null;
  }

  return {
    version: stored.version,
    channel: stored.channel ?? "unknown",
    updatedAt: stored.updatedAt,
  };
}

function normalizeOptionalUrl(value: string | undefined) {
  const normalized = value?.trim();
  if (!normalized) {
    return null;
  }
  return normalized.replace(/\/+$/, "");
}

/** 최초 URL과 리디렉션된 최종 응답이 모두 같은 HTTPS 배포 출처인지 확인한다. */
function requireReleaseOrigin(raw: string, expected?: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new WebUiVerificationError("WEB_UI_MANIFEST_ORIGIN_INVALID");
  }
  if (url.protocol !== "https:" || url.username || url.password || (expected && url.origin !== expected)) {
    throw new WebUiVerificationError("WEB_UI_MANIFEST_ORIGIN_INVALID");
  }
  return url.origin;
}

/** 배포 키가 설정된 앱에서는 버전·ZIP 주소·해시의 Ed25519 서명이 일치해야 다운로드한다. */
function validateManifest(manifest: WebUiManifest, origin: string, publicKey: string) {
  const { version, bundleUrl, sha256, signature } = manifest;
  if (typeof bundleUrl !== "string" || !bundleUrl) throw new WebUiVerificationError("WEB_UI_BUNDLE_URL_MISSING");
  requireReleaseOrigin(bundleUrl, origin);
  if (typeof sha256 !== "string" || !/^[a-fA-F0-9]{64}$/.test(sha256)) {
    throw new WebUiVerificationError("WEB_UI_MANIFEST_HASH_INVALID");
  }
  if (publicKey) {
    const message = new TextEncoder().encode(JSON.stringify([version, bundleUrl, sha256]));
    if (!/^[A-Za-z0-9+/]{43}=$/.test(publicKey) ||
        typeof signature !== "string" || !/^[A-Za-z0-9+/]{86}==$/.test(signature) ||
        !nacl.sign.detached.verify(message, toByteArray(signature), toByteArray(publicKey))) {
      throw new WebUiVerificationError("WEB_UI_MANIFEST_SIGNATURE_INVALID");
    }
  }
  return { bundleUrl, sha256 };
}

function parseSemver(version: string) {
  const matched = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  if (!matched) {
    return null;
  }
  return {
    major: Number(matched[1]),
    minor: Number(matched[2]),
    patch: Number(matched[3]),
  };
}

function compareSemver(a: string, b: string) {
  const left = parseSemver(a);
  const right = parseSemver(b);
  if (!left || !right) {
    return 0;
  }
  if (left.major !== right.major) {
    return left.major > right.major ? 1 : -1;
  }
  if (left.minor !== right.minor) {
    return left.minor > right.minor ? 1 : -1;
  }
  if (left.patch !== right.patch) {
    return left.patch > right.patch ? 1 : -1;
  }
  return 0;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, errorCode: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeoutId = setTimeout(() => {
      reject(new Error(errorCode));
    }, timeoutMs);

    promise
      .then((value) => {
        clearTimeout(timeoutId);
        resolve(value);
      })
      .catch((error) => {
        clearTimeout(timeoutId);
        reject(error);
      });
  });
}

async function readStoredWebUiReleaseState() {
  try {
    const info = await FileSystem.getInfoAsync(WEB_UI_RELEASE_STATE_FILE_URI);
    if (!info.exists) {
      return null;
    }
    const raw = await FileSystem.readAsStringAsync(WEB_UI_RELEASE_STATE_FILE_URI, {
      encoding: FileSystem.EncodingType.UTF8,
    });
    const parsed = JSON.parse(raw) as StoredWebUiReleaseState;
    if (typeof parsed?.version !== "string" || !parseSemver(parsed.version)) {
      return null;
    }
    const channel =
      parsed.channel === "dev" || parsed.channel === "prod" ? parsed.channel : undefined;
    return {
      version: parsed.version.trim(),
      channel,
      verifiedWith: parsed.verifiedWith,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
    };
  } catch {
    return null;
  }
}

async function writeStoredWebUiReleaseState(input: {
  version: string;
  channel: WebUiReleaseChannel;
  verifiedWith: string;
}) {
  try {
    await FileSystem.writeAsStringAsync(
      WEB_UI_RELEASE_STATE_FILE_URI,
      JSON.stringify(
        {
          version: input.version,
          channel: input.channel,
          verifiedWith: input.verifiedWith,
          updatedAt: new Date().toISOString(),
        } satisfies StoredWebUiReleaseState,
        null,
        2
      ),
      { encoding: FileSystem.EncodingType.UTF8 }
    );
  } catch (error) {
    console.log("Failed to persist web-ui release state:", error);
  }
}

function sanitizeZipEntryPath(rawPath: string) {
  const normalized = rawPath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized || normalized.endsWith("/")) {
    return null;
  }
  const pathSegments = normalized.split("/");
  if (pathSegments.some((segment) => !segment || segment === "." || segment === "..")) {
    return null;
  }
  return normalized;
}

async function ensureCleanDirectory(directoryUri: string) {
  await FileSystem.deleteAsync(directoryUri, { idempotent: true });
  await FileSystem.makeDirectoryAsync(directoryUri, { intermediates: true });
}

async function stripCrossoriginFromIndexHtml(indexUri: string) {
  let currentHtml = await FileSystem.readAsStringAsync(indexUri, {
    encoding: FileSystem.EncodingType.UTF8,
  });
  currentHtml = currentHtml.replace(/\s+crossorigin(?=[\s>])/gi, "");
  await FileSystem.writeAsStringAsync(indexUri, currentHtml, {
    encoding: FileSystem.EncodingType.UTF8,
  });
}

async function writeEmbeddedWebUiToDirectory(
  embeddedFiles: EmbeddedWebUiFile[],
  directoryUri: string
) {
  await ensureCleanDirectory(directoryUri);

  for (const file of embeddedFiles) {
    const targetUri = `${directoryUri}${file.path}`;
    const targetDir = targetUri.slice(0, targetUri.lastIndexOf("/") + 1);

    await FileSystem.makeDirectoryAsync(targetDir, { intermediates: true });
    await FileSystem.writeAsStringAsync(targetUri, file.contentBase64, {
      encoding: FileSystem.EncodingType.Base64,
    });
  }

  const indexUri = `${directoryUri}index.html`;
  const indexInfo = await FileSystem.getInfoAsync(indexUri);
  if (!indexInfo.exists) {
    throw new Error(`WEB_UI_INDEX_MISSING:${indexUri}`);
  }
  await stripCrossoriginFromIndexHtml(indexUri);
}

/** React Native의 실제 수신 바이트만 전달하며 길이가 없는 응답은 백분율을 계산하지 않는다. */
async function downloadWebUiZip(url: string, origin: string, onProgress?: (event: WebUiVersionProgress) => void) {
  const request = new XMLHttpRequest();
  const download = new Promise<ArrayBuffer>((resolve, reject) => {
    request.open("GET", url);
    request.responseType = "arraybuffer";
    request.onprogress = ({ loaded, total, lengthComputable }) => {
      if (request.status < 200 || request.status >= 300) return;
      const totalBytes = lengthComputable && total > 0 && total >= loaded ? total : null;
      onProgress?.({ phase: "download", receivedBytes: loaded, totalBytes });
    };
    request.onload = () => {
      if (request.status < 200 || request.status >= 300) {
        reject(new Error(`WEB_UI_BUNDLE_HTTP_${request.status}`));
        return;
      }
      try {
        if (request.responseURL) requireReleaseOrigin(request.responseURL, origin);
        resolve(request.response);
      } catch (error) {
        reject(error);
      }
    };
    request.ontimeout = () => reject(new Error("WEB_UI_BUNDLE_FETCH_TIMEOUT"));
    request.onabort = request.onerror = () => reject(new Error("WEB_UI_BUNDLE_FETCH_FAILED"));
    onProgress?.({ phase: "download", receivedBytes: 0, totalBytes: null });
    request.send();
  });
  try {
    return await withTimeout(download, WEB_UI_BUNDLE_FETCH_TIMEOUT_MS, "WEB_UI_BUNDLE_FETCH_TIMEOUT");
  } catch (error) {
    // 제한 시간이 지난 요청의 진행 이벤트가 다음 시도와 섞이지 않도록 정리한다.
    request.onprogress = null;
    request.abort();
    throw error;
  }
}

async function extractWebUiZipToDirectory(input: {
  zipArrayBuffer: ArrayBuffer;
  directoryUri: string;
  onProgress?: (event: WebUiVersionProgress) => void;
}) {
  // JSZip이 ZIP 구조를 읽은 뒤에 각 파일의 압축 해제와 저장을 시작한다.
  await ensureCleanDirectory(input.directoryUri);

  const zip = await JSZip.loadAsync(input.zipArrayBuffer);
  input.onProgress?.({ phase: "extract" });
  const writeTasks: Promise<void>[] = [];

  zip.forEach((relativePath, file) => {
    if (file.dir) {
      return;
    }

    const safePath = sanitizeZipEntryPath(relativePath);
    if (!safePath) {
      return;
    }

    const targetUri = `${input.directoryUri}${safePath}`;
    const targetDir = targetUri.slice(0, targetUri.lastIndexOf("/") + 1);
    writeTasks.push(
      (async () => {
        await FileSystem.makeDirectoryAsync(targetDir, { intermediates: true });
        const base64 = await file.async("base64");
        await FileSystem.writeAsStringAsync(targetUri, base64, {
          encoding: FileSystem.EncodingType.Base64,
        });
      })()
    );
  });

  await Promise.all(writeTasks);
  const indexUri = `${input.directoryUri}index.html`;
  const indexInfo = await FileSystem.getInfoAsync(indexUri);
  if (!indexInfo.exists) {
    throw new Error("WEB_UI_INDEX_MISSING_IN_ZIP");
  }
  await stripCrossoriginFromIndexHtml(indexUri);
}
