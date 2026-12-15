/* global __dirname */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { syncIosBrandAssets } = require("./sync-brand-assets");
const { test: dev, prod } = require("../native.config.json");

for (const { projectName } of [dev, prod]) {
  test(`${projectName}은 아이콘 없는 Electric Iris 시작 화면과 동일한 운영 아이콘을 사용한다`, async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "align-ios-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const source = path.join(root, projectName);
    const catalog = path.join(source, "Images.xcassets");
    const legacy = path.join(catalog, "SplashScreenLegacy.imageset");
    fs.mkdirSync(legacy, { recursive: true });
    fs.writeFileSync(path.join(legacy, "image.png"), "legacy");
    const logo = path.join(catalog, "SplashScreenLogo.imageset");
    fs.mkdirSync(logo);
    fs.writeFileSync(path.join(logo, "image.png"), "previous");
    const storyboard = path.join(source, "SplashScreen.storyboard");
    await syncIosBrandAssets(source);
    const xml = fs.readFileSync(storyboard, "utf8");
    assert.equal(fs.existsSync(legacy), false);
    const cache = path.join(root, ".expo");
    const [backup] = fs.readdirSync(cache);
    assert.equal(fs.readFileSync(path.join(cache, backup, "SplashScreenLegacy.imageset/image.png"), "utf8"), "legacy");
    assert.equal(fs.readFileSync(path.join(cache, backup, "SplashScreenLogo.imageset/image.png"), "utf8"), "previous");
    assert.equal(fs.existsSync(logo), false);
    assert.match(xml, /key="backgroundColor" name="SplashScreenBackground"/);
    assert.doesNotMatch(xml, /imageView|SplashScreenLogo|SplashScreenLegacy|EXPO-SplashScreen/);
    const icon = fs.readFileSync(path.join(catalog, "AppIcon.appiconset/App-Icon-1024x1024@1x.png"));
    assert.deepEqual(icon, fs.readFileSync(path.join(__dirname, "../assets/images/icon.png")));
    assert.equal(icon.readUInt32BE(16), 1024);
    assert.equal(icon.readUInt32BE(20), 1024);
    assert.equal(icon[25], 2);
    const { colors } = JSON.parse(fs.readFileSync(path.join(catalog, "SplashScreenBackground.colorset/Contents.json"), "utf8"));
    assert.deepEqual(["red", "green", "blue"].map(channel => Math.round(Number(colors[0].color.components[channel]) * 255)), [99, 82, 232]);
    await syncIosBrandAssets(source);
    assert.equal(fs.readFileSync(storyboard, "utf8"), xml);
  });
}

test("Android는 어두운 화면에서도 동일한 캔버스와 런처 배경을 사용한다", async t => {
  const { syncAndroidBrandAssets } = require("./sync-brand-assets");
  const project = fs.mkdtempSync(path.join(os.tmpdir(), "align-android-"));
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  const res = path.join(project, "android/app/src/main/res");
  for (const dir of ["values", "values-night"]) {
    fs.mkdirSync(path.join(res, dir), { recursive: true });
    fs.writeFileSync(path.join(res, dir, "colors.xml"), '<resources><color name="splashscreen_background">#000000</color></resources>');
  }
  await syncAndroidBrandAssets(project);
  assert.match(fs.readFileSync(path.join(res, "values/colors.xml"), "utf8"), /iconBackground">#6352E8</);
  assert.match(fs.readFileSync(path.join(res, "values-night/colors.xml"), "utf8"), /splashscreen_background">#F8F7F4</);
  for (const [dpi, scale] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
    for (const name of ["ic_launcher", "ic_launcher_round", "ic_launcher_foreground", "ic_launcher_monochrome"]) {
      // Expo 54의 기본 생성기는 .webp 경로에 PNG 바이트를 쓴다.
      const bytes = fs.readFileSync(path.join(res, "mipmap-" + dpi, name + ".webp"));
      const pixels = (["ic_launcher", "ic_launcher_round"].includes(name) ? 48 : 108) * scale;
      assert.equal(bytes.readUInt32BE(16), pixels);
      assert.equal(bytes.readUInt32BE(20), pixels);
    }
    for (const prefix of ["drawable-", "drawable-night-"]) {
      const image = fs.readFileSync(path.join(res, prefix + dpi, "splashscreen_logo.png"));
      assert.equal(image.readUInt32BE(16), 288 * scale);
    }
  }
});

test("Expo prebuild도 로고와 잔여 제약 없이 시작 화면을 생성한다", async () => {
  const { withPlugins, compileModsAsync } = require("expo/config-plugins");
  const { expo } = require("../app.json");
  const projectRoot = path.resolve(__dirname, "..");
  // Expo가 storyboard provider를 등록하기 전에 정리 플러그인이 적용되어야 한다.
  const plugins = expo.plugins.filter(plugin =>
    plugin[0] === "expo-splash-screen" || plugin === "./plugins/with-iris-launch");
  const config = withPlugins({ name: dev.projectName, slug: expo.slug, _internal: { projectRoot } }, plugins);
  const result = await compileModsAsync(config, { projectRoot, platforms: ["ios"], introspect: true });
  const storyboard = JSON.stringify(result._internal.modResults.ios.splashScreenStoryboard);
  assert.match(storyboard, /SplashScreenBackground/);
  assert.doesNotMatch(storyboard, /imageView|SplashScreenLogo|EXPO-SplashScreen/);
});
