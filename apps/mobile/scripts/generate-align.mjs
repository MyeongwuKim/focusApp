import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const mobile = fileURLToPath(new URL("../", import.meta.url));
const images = join(mobile, "assets/images");
const pip = createRequire(import.meta.url)("../assets/images/pip.json");
const { chromium } = createRequire(new URL("../../web-ui/package.json", import.meta.url))("@playwright/test");

function attrs(shape) {
  return Object.entries(shape).map(([key, value]) => `${key}="${value}"`).join(" ");
}

/** 홈 Pop과 같은 핍 원화에서 각 플랫폼의 아이콘을 만든다. 모서리는 앱 내부 이미지에만 적용한다. */
function svg({ rounded = false, adaptive = false, mono = false, background = false } = {}) {
  const { viewBox, iris, back, face, ink, backPage, frontPage, sparks, gap, eyes, eyesTransform } = pip;
  const canvas = `<rect width="512" height="512" rx="${rounded ? 124 : 0}" fill="${iris}"/>`;
  const pages = `<rect ${attrs(backPage)} fill="${mono ? "black" : back}"/>
    <rect ${attrs(frontPage)} fill="${mono ? "black" : face}"${adaptive ? "" : ` stroke="${iris}" stroke-width="${gap}"`}/>
    ${sparks.map(spark => `<path ${attrs(spark)} fill="${mono ? "black" : face}"/>`).join("\n    ")}`;
  const pupils = `<g transform="${eyesTransform}" fill="${mono ? "black" : ink}">
      ${eyes.map(eye => `<ellipse ${attrs(eye)}/>`).join("\n      ")}
    </g>`;
  // Android 전경은 빛살까지 66/108 안전 원에 담는다. 두 장 사이와 단색 아이콘의 눈은 배경이 비쳐야 한다.
  const foreground = adaptive ? `<defs>
    <mask id="cutouts" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
      <rect width="512" height="512" fill="white"/>
      <rect ${attrs(frontPage)} fill="none" stroke="black" stroke-width="${gap}"/>
      ${mono ? pupils : ""}
    </mask>
  </defs>
  <g transform="translate(256 256) scale(.64) translate(-256 -256)" mask="url(#cutouts)">
    ${pages}
    ${mono ? "" : pupils}
  </g>` : `${pages}
    ${pupils}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">
  ${adaptive ? "" : canvas}
  ${background ? "" : foreground}
</svg>\n`;
}

const browser = await chromium.launch();
try {
  const tab = await browser.newPage();
  const launch = svg({ rounded:true });
  writeFileSync(join(images, "daylo-launch.svg"), launch);
  writeFileSync(join(mobile, "../web-ui/public/favicon.svg"), launch);
  async function render(name, size, source, opaque = false) {
    await tab.setViewportSize({ width:size, height:size });
    await tab.setContent(`<style>body{margin:0}svg{display:block;width:100%}</style>${source}`);
    await tab.screenshot({ path:join(images, name), omitBackground:!opaque });
  }
  await render("icon.png", 1024, svg(), true);
  await render("favicon.png", 48, launch);
  await render("android-icon-background.png", 1024, svg({background:true}), true);
  await render("android-icon-foreground.png", 1024, svg({adaptive:true}));
  await render("android-icon-monochrome.png", 1024, svg({adaptive:true,mono:true}));
  for (const scale of [1,2,3]) {
    await render(`${scale === 3 ? "" : "ios/"}daylo-launch${scale === 3 ? "" : "@" + scale + "x"}.png`, 180 * scale, launch);
    await render(`../../targets/focus-live-activity/Assets.xcassets/AppIconLive.imageset/AppIconLive${scale === 1 ? "" : "@" + scale + "x"}.png`, 32 * scale, launch);
  }
} finally {
  await browser.close();
}
