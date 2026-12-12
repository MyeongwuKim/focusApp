import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const mobile = fileURLToPath(new URL("../", import.meta.url));
const images = join(mobile, "assets/images");
const logo = createRequire(import.meta.url)("../assets/images/align.json");
const { chromium } = createRequire(new URL("../../web-ui/package.json", import.meta.url))("@playwright/test");

// 정적 화면과 Skia가 같은 패스를 사용한다. 앱 아이콘 마스크는 OS에 맡긴다.
function svg({ rounded = false, adaptive = false, mono = false, background = false } = {}) {
  const { size, radius, iris, paper, page, dot, line, curve } = logo;
  const paths = [page, dot, line, curve].join(" ");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">
  ${adaptive ? "" : `<rect width="${size}" height="${size}" rx="${rounded ? radius : 0}" fill="${iris}"/>`}
  ${background ? "" : `<path fill="${mono ? "#000000" : paper}" fill-rule="evenodd" d="${paths}"${adaptive ? ' transform="translate(102.4 102.4) scale(.8)"' : ""}/>`}
</svg>\n`;
}

const browser = await chromium.launch();
try {
  const tab = await browser.newPage();
  const launch = svg({ rounded:true });
  writeFileSync(join(images, "daylo-launch.svg"), launch);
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
