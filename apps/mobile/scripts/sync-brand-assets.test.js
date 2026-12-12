/* global __dirname */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { syncIosBrandAssets } = require("./sync-brand-assets");
const { test: dev, prod } = require("../native.config.json");

for (const { projectName } of [dev, prod]) {
  test(`${projectName}은 중앙 정렬된 180pt 스플래시와 동일한 운영 아이콘을 사용한다`, async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "align-ios-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const source = path.join(root, projectName);
    const catalog = path.join(source, "Images.xcassets");
    const legacy = path.join(catalog, "SplashScreenLegacy.imageset");
    fs.mkdirSync(legacy, { recursive: true });
    fs.writeFileSync(path.join(legacy, "image.png"), "legacy");
    const storyboard = path.join(source, "SplashScreen.storyboard");
    await syncIosBrandAssets(source);
    const xml = fs.readFileSync(storyboard, "utf8");
    assert.equal(fs.existsSync(legacy), false);
    const cache = path.join(root, ".expo");
    const [backup] = fs.readdirSync(cache);
    assert.equal(fs.readFileSync(path.join(cache, backup, "SplashScreenLegacy.imageset/image.png"), "utf8"), "legacy");
    assert.match(xml, /firstAttribute="centerX" secondItem="EXPO-ContainerView"/);
    assert.match(xml, /firstAttribute="centerY" secondItem="EXPO-ContainerView"/);
    assert.match(xml, /name="SplashScreenLogo" width="180" height="180"/);
    assert.doesNotMatch(xml, /scaleAspectFill|SplashScreenLegacy/);
    for (const [i, name] of ["image.png", "image@2x.png", "image@3x.png"].entries()) {
      const bytes = fs.readFileSync(path.join(catalog, "SplashScreenLogo.imageset", name));
      assert.equal(bytes.readUInt32BE(16), (i + 1) * 180);
      assert.equal(bytes.readUInt32BE(20), (i + 1) * 180);
    }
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
