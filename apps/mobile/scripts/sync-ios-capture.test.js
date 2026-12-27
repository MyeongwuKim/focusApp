/* global __dirname */
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { infoPlist } = require("../app.json").expo.ios;

test("Expo의 iOS 설정에 사진 보관함 접근 목적이 포함된다", () => {
  assert.ok(infoPlist.NSPhotoLibraryUsageDescription?.trim());
});

test("공유 확장과 위젯은 번들 이름 변경 시에도 각자의 식별자를 유지한다", () => {
  const { replaceIosBundleIdentifiers } = require("./sync-native-config");
  const project = ["", ".DayloShare", ".FocusLiveActivityWidget"]
    .map(suffix => "PRODUCT_BUNDLE_IDENTIFIER = app.dev"+suffix+";").join("\n");
  assert.equal(replaceIosBundleIdentifiers(project, "app.prod"), project.replaceAll("app.dev", "app.prod"));
});

test("iOS 동기화는 테스트용 프로젝트에 공유 확장과 입력 모듈을 한 번만 추가한다", async t => {
  const { syncIosCapture } = require("./sync-ios-capture");
  const root = path.resolve(__dirname, "..");
  const ios = path.join(root, "ios");
  // 새 체크아웃에는 ios/가 없다. 설치된 Expo의 실제 프로젝트 템플릿을 임시 폴더에서만 검증한다.
  const local = !process.env.DAYLO_QA_TEMPLATE && fs.existsSync(ios) &&
    fs.readdirSync(ios).find(name => name.endsWith(".xcodeproj"));
  const project = local || "HelloWorld.xcodeproj";
  const name = project.replace(/\.xcodeproj$/, "");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "daylo-share-"));
  t.after(() => fs.rmSync(temp, { recursive:true, force:true }));
  const projectPath = path.join(temp,"ios",project,"project.pbxproj");
  const app = path.join(temp,"ios",name);
  fs.mkdirSync(app, {recursive:true});
  fs.mkdirSync(path.dirname(projectPath), {recursive:true});
  if (local) fs.copyFileSync(path.join(ios,project,"project.pbxproj"),projectPath);
  else {
    const archive = path.join(path.dirname(require.resolve("expo/package.json")), "template.tgz");
    fs.writeFileSync(projectPath, execFileSync("tar", ["-xOzf", archive, "package/ios/HelloWorld.xcodeproj/project.pbxproj"]));
  }
  for (const target of ["daylo-share", "focus-live-activity"]) {
    fs.cpSync(path.join(root,"targets",target),path.join(temp,"targets",target), { recursive:true });
  }
  const plistPath = path.join(app,"Info.plist");
  fs.writeFileSync(plistPath,'<plist version="1.0"><dict></dict></plist>');
  const input = {bundleIdentifier:"com.example.daylo",version:"2.0.0"};
  if (!local) {
    // 기존 위젯이 있는 프로젝트에서 공유 확장을 추가하는 조건도 동일하게 맞춘다.
    const targets = path.dirname(require.resolve("@bacons/apple-targets/package.json"));
    const { XcodeProject } = require(require.resolve("@bacons/xcode", { paths: [targets] }));
    const xcodeJson = require(require.resolve("@bacons/xcode/json", { paths: [targets] }));
    const { withXcodeChanges } = require(path.join(targets, "build/with-xcode-changes"));
    const config = { _internal: { projectRoot: temp }, version: input.version, ios: input };
    const configPath = path.join(temp, "targets/focus-live-activity/expo-target.config.js");
    const target = require(configPath)(config);
    const widget = withXcodeChanges(config, {
      ...target, configPath, productName: target.name, cwd: "../targets/focus-live-activity",
      bundleId: input.bundleIdentifier + target.bundleIdentifier, deviceFamilies: ["phone"],
      currentProjectVersion: 1, frameworks: [],
    });
    const xcode = XcodeProject.open(projectPath);
    await widget.mods.ios.xcodeProjectBeta2({ ...config, modResults: xcode });
    fs.writeFileSync(projectPath, xcodeJson.build(xcode.toJSON()));
  }
  const sync = () => syncIosCapture(temp, { projectPath, plistPath }, input);
  await sync();
  const once = fs.readFileSync(projectPath, "utf8");
  await sync();
  const twice = fs.readFileSync(projectPath, "utf8");
  assert.equal(once, twice);
  assert.match(twice,/DayloShare.appex in Embed Foundation Extensions/);
  assert.match(twice,/DayloCapture.swift in Sources/);
  assert.match(twice,/DayloExport.swift in Sources/);
  assert.match(twice,/_shared\/DayloCaptureStore.swift/);
  assert.match(twice,/DayloShare\.appex/);
  assert.match(twice,/FocusLiveActivityWidget\.appex/);
  const plist = fs.readFileSync(plistPath,"utf8");
  assert.match(plist,/NSSpeechRecognitionUsageDescription/);
  assert.match(plist,/NSMicrophoneUsageDescription/);
  const photoValues = plist.matchAll(/<key>NSPhotoLibraryUsageDescription<\/key>\s*<string>([^<]*)<\/string>/g);
  assert.deepEqual(Array.from(photoValues, match => match[1]), [infoPlist.NSPhotoLibraryUsageDescription]);
  assert.match(fs.readFileSync(path.join(temp,"targets/daylo-share/generated.entitlements"),"utf8"),/group\.com\.example\.daylo\.focus-live-activity/);
});
