import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const modes = { all: "latest", quick: "quick" };
const requested = args.filter(a => a !== "--browser");
if (requested.length > 1 || requested.some(a => !Object.hasOwn(modes,a)))
  throw Error("pnpm qa:report [quick|all] [--browser]");
const dirs = (requested.length ? requested : Object.keys(modes))
  .map(a => resolve(".qa",modes[a])).filter(d => existsSync(join(d,"summary.md")));
const time = d => statSync(join(d,"summary.md")).mtimeMs;
const dir = dirs.sort((a,b) => time(b)-time(a))[0];
if (!dir) throw Error("결과가 없습니다. 먼저 qa:quick 또는 qa:all을 실행하세요.");
console.log(readFileSync(join(dir,"summary.md"),"utf8"));
console.log(pathToFileURL(join(dir,"index.html")).href);
if (args.includes("--browser")) {
  const browser = join(dir,"browser");
  if (!existsSync(join(browser,"index.html"))) throw Error("해당 실행의 Playwright 리포트가 없습니다.");
  execFileSync("pnpm",["-C","apps/web-ui","exec","playwright","show-report",browser,"--host","127.0.0.1"],{stdio:"inherit"});
}
