/* global __dirname */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { syncIosBrandAssets } = require("./sync-brand-assets");
const { test: dev, prod } = require("../native.config.json");

test("핍의 배경색과 페이지, 눈은 홈과 런처에서 같은 원화를 쓰며 작은 아이콘은 투명 여백을 유지한다", () => {
  const pip = require("../assets/images/pip.json");
  const { expo } = require("../app.json");
  const images = path.join(__dirname, "../assets/images");
  const live = "../../targets/focus-live-activity/Assets.xcassets/AppIconLive.imageset/AppIconLive";
  assert.equal(expo.android.adaptiveIcon.backgroundColor.toLowerCase(), pip.iris);
  const launch = fs.readFileSync(path.join(images, "daylo-launch.svg"), "utf8");
  for (const value of [pip.iris, pip.face, pip.back, pip.ink, pip.frontPage.transform, pip.backPage.transform,
    pip.eyesTransform, ...pip.sparks.map(spark => spark.d)]) {
    assert.ok(launch.includes(value), "원화와 다른 로그인 심볼: " + value);
  }
  const variants = [
    ["android-icon-foreground", 1024], ["android-icon-monochrome", 1024], ["favicon", 48],
    ["ios/daylo-launch@1x", 180], ["ios/daylo-launch@2x", 360], ["daylo-launch", 540],
    [live, 32], [live + "@2x", 64], [live + "@3x", 96],
  ];
  for (const [name, size] of variants) {
    const png = fs.readFileSync(path.join(images, name + ".png"));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20), png[25]], [size, size, 6], name);
  }
});

for (const { projectName } of [dev, prod]) {
  test(`${projectName}은 핍과 메모가 있는 아이보리 시작 화면과 동일한 운영 아이콘을 사용한다`, async t => {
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
    const art = fs.readFileSync(path.join(logo, "DayloStart@3x.png"));
    assert.deepEqual(art, fs.readFileSync(path.join(__dirname, "../assets/images/daylo-start.png")));
    assert.equal(art.readUInt32BE(16), 1530);
    assert.match(xml, /key="backgroundColor" name="SplashScreenBackground"/);
    assert.match(xml, /image="SplashScreenLogo"/);
    assert.match(xml, /multiplier="0.88"/);
    const icon = fs.readFileSync(path.join(catalog, "AppIcon.appiconset/App-Icon-1024x1024@1x.png"));
    assert.deepEqual(icon, fs.readFileSync(path.join(__dirname, "../assets/images/icon.png")));
    assert.equal(icon.readUInt32BE(16), 1024);
    assert.equal(icon.readUInt32BE(20), 1024);
    assert.equal(icon[25], 2);
    const { colors } = JSON.parse(fs.readFileSync(path.join(catalog, "SplashScreenBackground.colorset/Contents.json"), "utf8"));
    assert.deepEqual(["red", "green", "blue"].map(channel => Math.round(Number(colors[0].color.components[channel]) * 255)), [248, 247, 244]);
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

test("Expo prebuild도 같은 크기와 위치의 시작 화면을 생성한다", async () => {
  const { withPlugins, compileModsAsync } = require("expo/config-plugins");
  const { expo } = require("../app.json");
  const projectRoot = path.resolve(__dirname, "..");
  // Expo가 storyboard provider를 등록하기 전에 정렬 플러그인이 적용되어야 한다.
  const plugins = expo.plugins.filter(plugin =>
    plugin[0] === "expo-splash-screen" || plugin === "./plugins/with-iris-launch");
  const config = withPlugins({ name: dev.projectName, slug: expo.slug, _internal: { projectRoot } }, plugins);
  const result = await compileModsAsync(config, { projectRoot, platforms: ["ios"], introspect: true });
  const prebuild = path.dirname(require.resolve("@expo/prebuild-config", { paths: [require.resolve("expo")] }));
  const ib = require(path.join(prebuild, "plugins/unversioned/expo-splash-screen/InterfaceBuilder"));
  const storyboard = ib.toString(result._internal.modResults.ios.splashScreenStoryboard);
  assert.match(storyboard, /SplashScreenBackground/);
  assert.match(storyboard, /image="SplashScreenLogo"/);
  assert.match(storyboard, /multiplier="0.88"/);
  assert.match(storyboard, /multiplier="0.83"/);
});
