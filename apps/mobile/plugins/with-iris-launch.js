const { withMod } = require("expo/config-plugins");

// Expo 54는 이미지가 없어도 기본 로고의 중앙 정렬 제약과 리소스 참조를 남긴다.
// 신규 prebuild와 기존 프로젝트 동기화에서 같은 정적 배경을 생성한다.
function removeSplashLogo(storyboard) {
  const view = storyboard.document.scenes[0].scene[0].objects[0].viewController[0].view[0];
  const resources = storyboard.document.resources[0];
  for (const group of view.constraints ?? []) {
    if (group.constraint) group.constraint = group.constraint.filter(({ $ }) =>
      $.firstItem !== "EXPO-SplashScreen" && $.secondItem !== "EXPO-SplashScreen");
  }
  if (resources.image) resources.image = resources.image.filter(({ $ }) => $.name !== "SplashScreenLogo");
  return storyboard;
}

module.exports = config => withMod(config, {
  platform: "ios",
  mod: "splashScreenStoryboard",
  action(mod) {
    mod.modResults = removeSplashLogo(mod.modResults);
    return mod;
  },
});
module.exports.removeSplashLogo = removeSplashLogo;
