/* global __dirname */
const fs = require("node:fs");
const path = require("node:path");
const { expo } = require("../app.json");
const targets = path.dirname(require.resolve("@bacons/apple-targets/package.json"));
const { XcodeProject } = require(require.resolve("@bacons/xcode", { paths: [targets] }));
const xcodeJson = require(require.resolve("@bacons/xcode/json", { paths: [targets] }));
const plist = require(require.resolve("@expo/plist", { paths: [targets] })).default;
const { withXcodeChanges } = require(path.join(targets, "build/with-xcode-changes"));

function update(file, content) {
  if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === content) return false;
  fs.writeFileSync(file, content);
  return true;
}

/** 기존 iOS 프로젝트에 prebuild와 같은 공유 타깃을 추가하고 채널별 권한·입력 코드를 동기화한다. */
async function syncIosCapture(root, { projectPath, plistPath }, input) {
  const project = XcodeProject.open(projectPath);
  const host = project.rootObject.getMainAppTarget("ios");
  const { bundleIdentifier, version } = input;
  const directory = path.join(root, "targets/daylo-share");
  const configPath = path.join(directory, "expo-target.config.js");
  const config = {
    _internal: { projectRoot: root }, version,
    ios: { bundleIdentifier, entitlements: {
      "com.apple.security.application-groups": ["group."+bundleIdentifier+".focus-live-activity"],
    }},
  };
  const target = require(configPath)(config);
  let changed = update(path.join(directory, "generated.entitlements"), plist.build(target.entitlements));
  let changedProject = false;
  // 전체 prebuild는 수동 Xcode 설정까지 교체하므로 빠진 타깃에만 기존 플러그인을 적용한다.
  if (!project.rootObject.props.targets.some(item => item.props.name === target.name)) {
    const plugin = withXcodeChanges(config, {
      ...target,
      configPath,
      productName: target.name,
      cwd: "../targets/daylo-share",
      bundleId: bundleIdentifier + target.bundleIdentifier,
      deviceFamilies: ["phone"],
      currentProjectVersion: Number(host.getDefaultBuildSetting("CURRENT_PROJECT_VERSION")) || 1,
      frameworks: [],
    });
    await plugin.mods.ios.xcodeProjectBeta2({ ...config, modResults: project });
    changedProject = true;
  }

  const app = path.dirname(plistPath);
  const group = project.rootObject.props.mainGroup.props.children.find(child => child.props.name === path.basename(app));
  const sources = host.getSourcesBuildPhase();
  for (const file of ["FocusLiveActivityModule.swift", "FocusLiveActivityModule.m", "DayloCapture.swift", "DayloExport.swift"]) {
    const exported = fs.readFileSync(path.join(__dirname, "../plugins/focus-live-activity", file), "utf8");
    changed = update(path.join(app, file), exported) || changed;
    if (!sources.getFileReferences().some(ref => ref && path.basename(ref.props.path ?? "") === file)) {
      if (!group) throw new Error("Missing iOS application source group.");
      const fileRef = group.createFile({
        name: file,
        path: path.join(path.basename(app), file),
        sourceTree: "<group>",
        lastKnownFileType: file.endsWith(".m") ? "sourcecode.c.objc" : "sourcecode.swift",
      });
      sources.ensureFile({ fileRef });
      changedProject = true;
    }
  }
  const current = fs.readFileSync(plistPath, "utf8");
  let next = current;
  // Expo 이미지·파일 모듈이 사진 API를 참조하므로 기존 앱 타깃에도 접근 목적을 포함한다.
  for (const key of ["NSMicrophoneUsageDescription", "NSSpeechRecognitionUsageDescription", "NSPhotoLibraryUsageDescription"]) {
    if (!next.includes("<key>"+key+"</key>")) {
      next = next.replace(/<dict>/, "<dict>\n    <key>"+key+"</key>\n    <string>"+expo.ios.infoPlist[key]+"</string>");
    }
  }
  if (next !== current) changed = update(plistPath, next) || changed;
  if (changedProject) changed = update(projectPath, xcodeJson.build(project.toJSON())) || changed;
  return changed;
}

module.exports = { syncIosCapture };
