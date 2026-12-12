/* global __dirname */
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { copyFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

/** 실제 환경 파일 대신 서로 다른 샘플 값을 넣어 명령 실행기의 파일 선택과 자식 프로세스 전달을 확인한다. */
function withFixture(run) {
  const appRoot = mkdtempSync(path.join(tmpdir(), "mobile-build-env-"));
  const scriptsRoot = path.join(appRoot, "scripts");
  mkdirSync(scriptsRoot);
  for (const file of ["sync-native-config.js", "sync-xcode-build-env.js", "sync-ios-project-name.js", "run-with-mobile-env.js"]) {
    copyFileSync(path.join(__dirname, file), path.join(scriptsRoot, file));
  }
  const files = {
    ".env": "MOBILE_ENV_TEST_PROBE=base\nMOBILE_ENV_TEST_BASE=shared\n",
    ".env.local": "MOBILE_ENV_TEST_PROBE=base-local\n",
    ".env.test": "MOBILE_ENV_TEST_PROBE=test\n",
    ".env.dev": "MOBILE_ENV_TEST_PROBE=old-dev\n",
    ".env.development": "MOBILE_ENV_TEST_PROBE=development\n",
    ".env.production": "MOBILE_ENV_TEST_PROBE=production\n",
  };
  for (const [name, content] of Object.entries(files)) writeFileSync(path.join(appRoot, name), content);
  try { run(appRoot, path.join(scriptsRoot, "run-with-mobile-env.js")); }
  finally { rmSync(appRoot, { recursive: true, force: true }); }
}

test("dev는 development 값을 Release 환경의 자식 프로세스까지 전달하고 설정 동기화는 실행하지 않는다", () => {
  withFixture((appRoot, runner) => {
    const result = spawnSync(process.execPath, [runner, "dev", process.execPath, "-e", `
      console.log(JSON.stringify({
        selected: process.env.MOBILE_ENV_TEST_PROBE, base: process.env.MOBILE_ENV_TEST_BASE,
        variant: process.env.APP_VARIANT, mode: process.env.NODE_ENV, dotenv: process.env.EXPO_NO_DOTENV,
      }));
    `], {
      cwd: appRoot, encoding: "utf8",
      env: { ...process.env, MOBILE_ENV_TEST_PROBE: "stale-shell", APP_VARIANT: "prod", NODE_ENV: "production" },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.deepEqual(JSON.parse(result.stdout), {
      selected: "development", base: "shared", variant: "dev", mode: "production", dotenv: "1",
    });
  });
});

test("development.local 우선순위와 자식 명령의 실패 종료 코드를 유지한다", () => {
  withFixture((appRoot, runner) => {
    writeFileSync(path.join(appRoot, ".env.development.local"), "MOBILE_ENV_TEST_PROBE=development-local\n");
    const result = spawnSync(process.execPath, [runner, "dev", process.execPath, "-e", `
      if (process.env.MOBILE_ENV_TEST_PROBE !== 'development-local') process.exit(99);
      process.exit(17);
    `], { cwd: appRoot, encoding: "utf8" });
    assert.equal(result.status, 17, result.stderr);
  });
});

test("test와 prod는 기존 환경 파일 선택을 유지한다", () => {
  withFixture((appRoot, runner) => {
    for (const [variant, expected] of [["test", "test"], ["prod", "production"]]) {
      const result = spawnSync(process.execPath, [runner, variant, process.execPath, "-e",
        "console.log(process.env.MOBILE_ENV_TEST_PROBE)"], { cwd: appRoot, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout.trim(), expected);
    }
  });
});

test("local·device의 base 프로필은 dev 식별자로 실행해도 .env만 적용한다", () => {
  withFixture((appRoot, runner) => {
    writeFileSync(path.join(appRoot, ".env.development.local"), "MOBILE_ENV_TEST_PROBE=development-local\n");
    const result = spawnSync(process.execPath, [runner, "dev", process.execPath, "-e", `
      console.log(JSON.stringify({
        selected: process.env.MOBILE_ENV_TEST_PROBE, variant: process.env.APP_VARIANT,
        dotenv: process.env.EXPO_NO_DOTENV,
      }));
    `], {
      cwd: appRoot, encoding: "utf8",
      env: { ...process.env, MOBILE_ENV_PROFILE: "base", MOBILE_ENV_TEST_PROBE: "stale-shell" },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { selected: "base", variant: "dev", dotenv: "1" });
  });
});

test("iOS 로컬 실행은 웹 번들 준비와 개발용 Xcode 설정 동기화 후 Metro를 시작한다", () => {
  const command = require("../../../package.json").scripts["native:ios:local"];
  const base = "MOBILE_ENV_PROFILE=base APP_PLATFORM=ios node apps/mobile/scripts/run-with-mobile-env.js dev pnpm -C apps/mobile";
  assert.deepEqual(command.split(" && "), [
    "pnpm native:prepare:web",
    `${base} native:sync:dev --yes`,
    `${base} ios:local`,
  ]);
});

test("iOS 시뮬레이터 로컬 실행은 .env의 기기용 LAN 주소 대신 Mac의 API를 사용한다", () => {
  const command = require("../package.json").scripts["ios:local"];
  assert.match(command, /^DAYLO_IOS_SIMULATOR=1 expo start/);
  withFixture(appRoot => {
    const config = path.join(__dirname, "../app.config.ts");
    const probe = `
      const ts = require("typescript");
      const source = require("node:fs").readFileSync(process.argv[1], "utf8");
      const js = ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 });
      process.chdir(process.argv[2]);
      const loaded = {};
      new Function("require", "exports", js)(require, loaded);
      const { extra, ios, plugins } = loaded.default({ config: {} });
      process.stdout.write(JSON.stringify([process.env.EXPO_PUBLIC_API_ORIGIN, extra.localIosSimulator, ios.scheme, extra.googleIosClientId, plugins.includes("expo-apple-authentication")]));
    `;
    copyFileSync(path.join(__dirname, "../app-version.json"), path.join(appRoot, "app-version.json"));
    writeFileSync(path.join(appRoot, ".env"), [
      "EXPO_PUBLIC_API_ORIGIN=http://device.test:4000",
    ].join("\n"));
    for (const simulator of ["0", "1"]) {
      const result = spawnSync(process.execPath, ["-e", probe, config, appRoot], {
        cwd: path.join(__dirname, ".."), encoding: "utf8",
        env: { ...process.env, APP_PLATFORM: "ios", APP_VARIANT: "dev", EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: "123-ios.apps.googleusercontent.com", MOBILE_ENV_PROFILE: "base", DAYLO_IOS_SIMULATOR: simulator },
      });
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(JSON.parse(result.stdout), [simulator === "1" ? "http://127.0.0.1:4000" : "http://device.test:4000", simulator === "1", "com.googleusercontent.apps.123-ios", "123-ios.apps.googleusercontent.com", true]);
    }
  });
});

test("로컬은 개발 Google ID만 공유하고 운영은 별도 ID를 사용한다", () => {
  withFixture((root, runner) => {
    for (const mode of ["development", "production"]) {
      writeFileSync(path.join(root, ".env." + mode),
        `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID=${mode}-ios\nMOBILE_ENV_TEST_PROBE=${mode}\n`);
    }
    for (const [variant, profile, mode] of [["dev", "base", "development"], ["dev", "", "development"], ["prod", "", "production"]]) {
      const result = spawnSync(process.execPath, [runner, variant, process.execPath, "-e",
        "console.log([process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID, process.env.MOBILE_ENV_TEST_PROBE].join(','))"],
        { encoding: "utf8", env: { PATH: process.env.PATH, MOBILE_ENV_PROFILE: profile } });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout.trim(), `${mode}-ios,${profile ? "base" : mode}`);
    }
  });
});

test("기존 iOS 로그인 설정 정리는 일반 앱 링크와 Google 콜백을 보존하며 반복 실행할 수 있다", () => {
  const { cleanLegacyLogin } = require("./sync-native-config");
  const links = "<dict><key>CFBundleURLSchemes</key><array><string>mobile-test</string><string>com.googleusercontent.apps.123-ios</string></array></dict>";
  const oldLinks = [
    "<dict><key>CFBundleURLName</key><string>naver</string><key>CFBundleURLSchemes</key><array><string>legacy</string></array></dict>",
    "<dict><key>CFBundleURLSchemes</key><array><string>kakaotest</string></array></dict>",
    "<key>KAKAO_APP_KEY</key><string>test</string>",
    "<key>LSApplicationQueriesSchemes</key><array><string>kakaolink</string><string>naversearchapp</string></array>",
  ].join("");
  const delegate = [
    "import kakao_login", "import NaverThirdPartyLogin", "import React",
    "  if kakao_login.RNKakaoLogins.isKakaoTalkLoginUrl(url) { return true }",
    '  if (url.scheme == "legacy") {',
    "    return NaverThirdPartyLoginConnection.getSharedInstance().application(app, open: url, options: options)",
    "  }", "  return super.application(app, open: url, options: options)",
  ].join("\n");
  const result = cleanLegacyLogin(links + oldLinks, delegate);
  assert.equal(result.plist, links);
  assert.equal(result.delegate, "import React\n  return super.application(app, open: url, options: options)");
  assert.deepEqual(cleanLegacyLogin(result.plist, result.delegate), result);
});
