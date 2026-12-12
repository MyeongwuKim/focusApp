/* global __dirname */
const { Buffer } = require("node:buffer");
const fs = require("node:fs");
const path = require("node:path");
const { expo } = require("../app.json");

const root = path.resolve(__dirname, "..");
const [, splash] = expo.plugins.find(plugin => plugin[0] === "expo-splash-screen");

// 전체 prebuild로 네이티브 변경을 덮어쓰지 않고 설치된 Expo의 리소스 생성기만 호출한다.
const plugins = path.join(path.dirname(require.resolve("@expo/prebuild-config", {
  paths: [require.resolve("expo")],
})), "plugins");
const splashPlugins = path.join(plugins, "unversioned/expo-splash-screen");

function writeAsset(target, content) {
  if (fs.existsSync(target) && fs.readFileSync(target).equals(Buffer.from(content))) return;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

function writeCatalog(directory, entries) {
  const content = { ...entries, info: { version: 1, author: "expo" } };
  writeAsset(path.join(directory, "Contents.json"), JSON.stringify(content, null, 2) + "\n");
}

/** DEV와 PROD 모두 프로젝트 이름 변경 후의 앱 타깃만 갱신한다. 각 배율의 고유 크기가 동일한 pt가 되도록 한다. */
async function syncIosBrandAssets(source) {
  const { getTemplateAsync } = require(path.join(splashPlugins, "withIosSplashScreenStoryboard"));
  const { applySplashScreenStoryboard } = require(path.join(splashPlugins, "withIosSplashScreenStoryboardImage"));
  const ib = require(path.join(splashPlugins, "InterfaceBuilder"));
  const storyboard = applySplashScreenStoryboard(await getTemplateAsync(), splash);
  const catalog = path.join(source, "Images.xcassets");
  const icon = path.join(catalog, "AppIcon.appiconset");
  const filename = "App-Icon-1024x1024@1x.png";
  writeAsset(path.join(icon, filename), fs.readFileSync(path.resolve(root, expo.icon)));
  writeCatalog(icon, { images: [{ idiom: "universal", platform: "ios", size: "1024x1024", filename }] });

  const logo = path.join(catalog, "SplashScreenLogo.imageset");
  const images = [1, 2, 3].map(scale => {
    const filename = scale === 1 ? "image.png" : `image@${scale}x.png`;
    const file = scale === 3 ? splash.image : `assets/images/ios/daylo-launch@${scale}x.png`;
    const bytes = fs.readFileSync(path.resolve(root, file));
    const pixels = scale * splash.imageWidth;
    if (bytes.readUInt32BE(16) !== pixels || bytes.readUInt32BE(20) !== pixels) {
      throw new Error(`Expected ${file} to be ${pixels} × ${pixels} px`);
    }
    writeAsset(path.join(logo, filename), bytes);
    return { idiom: "universal", filename, scale: `${scale}x` };
  });
  writeCatalog(logo, { images });
  const components = { alpha: "1.000", ...ib.parseColor(splash.backgroundColor).rgb };
  writeCatalog(path.join(catalog, "SplashScreenBackground.colorset"), {
    colors: [{ idiom: "universal", color: { "color-space": "srgb", components } }],
  });
  writeAsset(path.join(source, "SplashScreen.storyboard"), ib.toString(storyboard));

  // 사용하지 않는 전체 화면 이미지가 앱 번들에 포함되지 않도록 생성 캐시로 옮겨 둔다.
  const legacy = path.join(catalog, "SplashScreenLegacy.imageset");
  if (fs.existsSync(legacy)) {
    const cache = path.join(path.dirname(source), ".expo");
    fs.mkdirSync(cache, { recursive: true });
    const backup = fs.mkdtempSync(path.join(cache, "legacy-launch-"));
    fs.renameSync(legacy, path.join(backup, path.basename(legacy)));
  }
}

/** 기존 Android 프로젝트도 새 prebuild와 동일한 런처, 5개 밀도, 라이트·다크 배경을 사용한다. */
async function syncAndroidBrandAssets(project = root) {
  const { setIconAsync } = require(path.join(plugins, "icons/withAndroidIcons"));
  const { setSplashImageDrawablesForThemeAsync } = require(path.join(splashPlugins, "withAndroidSplashImages"));
  const { getAndroidSplashConfig } = require(path.join(splashPlugins, "getAndroidSplashConfig"));
  const { foregroundImage, monochromeImage, backgroundColor } = expo.android.adaptiveIcon;
  await setIconAsync(project, {
    icon: path.resolve(root, foregroundImage),
    monochromeImage: path.resolve(root, monochromeImage),
    backgroundImage: null,
    backgroundColor,
    isAdaptive: true,
  });
  const config = getAndroidSplashConfig(expo, { ...splash, image: path.resolve(root, splash.image) });
  for (const theme of ["light", "dark"]) {
    await setSplashImageDrawablesForThemeAsync(config, theme, project, splash.imageWidth);
    const folder = theme === "light" ? "values" : "values-night";
    const file = path.join(project, "android/app/src/main/res", folder, "colors.xml");
    let xml = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "<resources>\n</resources>";
    const colors = { splashscreen_background: splash.backgroundColor };
    if (theme === "light") colors.iconBackground = backgroundColor;
    for (const [name, value] of Object.entries(colors)) {
      const tag = `<color name="${name}">${value}</color>`;
      const pattern = new RegExp(`<color name="${name}">[^<]*</color>`);
      xml = pattern.test(xml) ? xml.replace(pattern, tag) : xml.replace("</resources>", `  ${tag}\n</resources>`);
    }
    writeAsset(file, xml);
  }
}

module.exports = { syncIosBrandAssets, syncAndroidBrandAssets };
