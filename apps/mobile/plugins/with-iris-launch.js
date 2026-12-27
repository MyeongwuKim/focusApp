const { withMod } = require("expo/config-plugins");

// LaunchPages와 같은 폭 min(화면 폭, 높이 × 0.83, 510pt), 중심 높이 44%를 사용한다.
function alignSplash(storyboard) {
  const view = storyboard.document.scenes[0].scene[0].objects[0].viewController[0].view[0];
  const image = view.subviews[0].imageView.find(item => item.$.id === "EXPO-SplashScreen");
  const firstItem = image.$.id;
  const secondItem = view.$.id;
  const constraint = (firstAttribute, extra = {}) => ({ $: {
    firstItem, firstAttribute, secondItem, secondAttribute:firstAttribute,
    id:"daylo-" + firstAttribute, ...extra,
  }});
  view.constraints = [{ constraint:[
    constraint("centerX"),
    constraint("centerY", { multiplier:"0.88" }),
    constraint("width", { relation:"lessThanOrEqual" }),
    constraint("width", { id:"daylo-height-limit", relation:"lessThanOrEqual", secondAttribute:"height", multiplier:"0.83" }),
    constraint("height", { secondItem:firstItem, secondAttribute:"width" }),
  ] }];
  image.constraints = [{constraint:[
    { $:{ firstAttribute:"width", relation:"lessThanOrEqual", constant:"510", id:"daylo-max" } },
    { $:{ firstAttribute:"width", constant:"510", priority:"999", id:"daylo-preferred" } },
  ]}];
  return storyboard;
}

module.exports = config => withMod(config, {
  platform: "ios",
  mod: "splashScreenStoryboard",
  action(mod) {
    mod.modResults = alignSplash(mod.modResults);
    return mod;
  },
});
module.exports.alignSplash = alignSplash;
