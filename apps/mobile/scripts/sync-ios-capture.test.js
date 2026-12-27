/* global __dirname */
const assert = require("node:assert/strict");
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
  const project = fs.existsSync(ios) && fs.readdirSync(ios).find(name => name.endsWith(".xcodeproj"));
  if (!project) return t.skip("Expo prebuild 프로젝트가 필요합니다.");
  const name = project.replace(/\.xcodeproj$/, "");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "daylo-share-"));
  t.after(() => fs.rmSync(temp, { recursive:true, force:true }));
  const projectPath = path.join(temp,"ios",project,"project.pbxproj");
  const app = path.join(temp,"ios",name);
  fs.mkdirSync(app, {recursive:true});
  fs.mkdirSync(path.dirname(projectPath), {recursive:true});
  fs.copyFileSync(path.join(ios,project,"project.pbxproj"),projectPath);
  for (const target of ["daylo-share", "focus-live-activity"]) {
    fs.cpSync(path.join(root,"targets",target),path.join(temp,"targets",target), { recursive:true });
  }
  const plistPath = path.join(app,"Info.plist");
  fs.writeFileSync(plistPath,'<plist version="1.0"><dict></dict></plist>');
  const input = {bundleIdentifier:"com.example.daylo",version:"2.0.0"};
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
