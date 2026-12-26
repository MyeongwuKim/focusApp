/** 앱과 같은 채널의 App Group에만 공유 대기열을 저장한다. */
module.exports = (config) => ({
  type: "share",
  name: "DayloShare",
  displayName: "데일로",
  deploymentTarget: "16.1",
  bundleIdentifier: ".DayloShare",
  entitlements: {
    "com.apple.security.application-groups":
      config.ios?.entitlements?.["com.apple.security.application-groups"] ?? [],
  },
});
