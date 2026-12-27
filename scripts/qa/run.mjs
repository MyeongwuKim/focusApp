import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, globSync, mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { startMongo } from "./mongo.mjs";
import { report, results } from "./report.mjs";

const [mode, ...args] = process.argv.slice(2);
// CI만 역할별로 분할한다. 로컬 qa:all은 항상 Swift를 포함한 전체 검사를 실행한다.
const ci = mode === "ci";
const all = mode === "all" || ci;
const part = ci ? args[0] : "";
if (ci && (args.length !== 1 || !/^(api|web-native|browser-[1-4])$/.test(part)))
  throw Error("CI 검사 범위를 확인하세요.");
if (!["all","quick","ui","ci"].includes(mode) || (mode === "all" && args.length))
  throw Error("qa:all은 필터 없이 실행하세요. 범위 선택은 qa:quick을 사용하세요.");
const dir = resolve(".qa", ci ? "part-"+part : all ? "latest" : mode);
const areas = ["api", "web", "native", "scripts", "browser", "swift"];

// 외부 연결 정보는 상속하지 않는다. Prisma 스키마 생성은 별도 임시 DB 주소에서만 수행한다.
const env = { ...process.env, TZ:"Asia/Seoul", DAYLO_QA_MODE:mode, DAYLO_QA_OUTPUT:dir, DAYLO_QA_TEMPLATE:"1",
  DATABASE_URL:"mongodb://127.0.0.1:1/daylo_unit_test", OPENAI_API_KEY:"qa-mock-no-live",
  VITE_API_ORIGIN:"", VITE_SENTRY_DSN:"", EXPO_NO_DOTENV:"1", NOTIFICATION_BATCH_ENABLED:"false" };
for (const key of ["DAYLO_DB_ENV","DAYLO_TEST_MONGO_URL","DISCORD_WEBHOOK_URL","REPLAY_CAPTURE_DIR",
  "PLAYWRIGHT_HTML_OUTPUT_DIR","PLAYWRIGHT_JSON_OUTPUT_FILE","SENTRY_AUTH_TOKEN","EXPO_TOKEN"]) delete env[key];

function changedFiles() {
  const git = (...args) => execFileSync("git",args,{encoding:"utf8"}).split("\0").filter(Boolean);
  const changes = [...git("diff","--name-only","-z","HEAD"), ...git("ls-files","-z","--others","--exclude-standard")];
  if (process.env.QA_BASE) changes.push(...git("diff","--name-only","-z","--end-of-options",process.env.QA_BASE+"...HEAD","--"));
  else if (!changes.length) changes.push(...git("show","--format=","--name-only","-z","HEAD"));
  return [...new Set(changes)];
}

// 명시 범위가 없으면 작업 트리와 지정한 기준 브랜치에서 바뀐 모듈을 선택한다.
function plan() {
  if (ci) {
    if (part === "api") return new Set(["scripts","api"]);
    if (part === "web-native") return new Set(["web","native"]);
    return new Set(["browser"]);
  }
  if (all) return new Set(areas);
  if (mode === "ui") return new Set(["browser"]);
  if (args.length) {
    if (args.some(a => !areas.includes(a))) throw Error("가능한 범위: " + areas.join(", "));
    return new Set(args);
  }
  const selected = new Set();
  for (const file of changes) {
    if (file.startsWith("apps/api/scripts/thought-eval/")) selected.add("scripts");
    else if (file.startsWith("apps/api/")) selected.add("api");
    else if (file.startsWith("apps/web-ui/e2e/")) selected.add("browser");
    else if (file.startsWith("apps/web-ui/")) selected.add("web");
    else if (file.startsWith("apps/mobile/")) {
      selected.add("native");
      if (file.endsWith(".swift") || file.includes("daylo-share")) selected.add("swift");
    } else if (/^(scripts\/|\.github\/|package.json|pnpm-|patches\/)/.test(file)) {
      selected.add("scripts").add("native").add("web").add("api");
    }
  }
  if (!selected.size) {
    console.log("관련 변경이 없어 기본 Web 및 릴리스·평가 fixture 검사를 실행합니다.");
    selected.add("web").add("scripts");
  }
  return selected;
}
const changes = mode === "quick" && !args.length ? changedFiles() : [];
const selected = plan();
const specs = changes.filter(f => f.startsWith("apps/web-ui/e2e/") && f.endsWith(".spec.ts") && existsSync(f))
  .map(f => f.slice("apps/web-ui/".length).replace(/[.*+?^${}()|[\]\\]/g,"\\$&"));
const steps = [];
let active;
let interrupted;
for (const signal of ["SIGINT","SIGTERM"]) process.once(signal, () => {
  interrupted = signal;
  active?.kill(signal);
});

function execute(cmd, log, extra = {}) {
  if (interrupted) throw Error(interrupted);
  appendFileSync(log, "$ " + cmd.join(" ") + "\n");
  return new Promise((ok, fail) => {
    active = spawn(cmd[0],cmd.slice(1),{ env:{ ...env, ...extra }, stdio:["ignore","pipe","pipe"] });
    for (const stream of [active.stdout,active.stderr]) stream.on("data", chunk => {
      appendFileSync(log,chunk);
      if (mode === "ui") process.stdout.write(chunk);
    });
    active.once("error", fail);
    active.once("close", (code,signal) => {
      active = undefined;
      if (code === 0 && !interrupted) ok();
      else fail(Error(signal || interrupted || "exit " + code));
    });
  });
}

// 독립 검사는 계속 실행한다. 선행 검사 실패와 취소도 최종 결과에서 실패로 남긴다.
async function step(id,title,task,format) {
  if (interrupted) return false;
  const start = Date.now();
  const log = join(dir,id+".log");
  writeFileSync(log,"");
  const item = {id,title,rows:[],ok:false};
  console.log("▶ " + title);
  try {
    await (Array.isArray(task) ? execute(task,log) : task(log));
    item.ok = true;
  } catch (err) {
    item.problem = err.message;
    appendFileSync(log,"\n"+err.message+"\n");
  }
  if (format) {
    try {
      item.rows = results(dir,id,format);
      if (!item.rows.length || item.rows.some(row=>!row.ok)) item.ok = false;
    } catch (err) {
      item.ok = false;
      item.problem ||= err.message;
    }
  }
  item.seconds = Math.round((Date.now()-start)/100)/10;
  steps.push(item);
  console.log(item.ok ? "✓" : "✗", title, item.seconds+"s", log);
  if (!item.ok) console.error(stripVTControlCharacters(readFileSync(log,"utf8")).slice(-1000));
  report(dir,mode,steps,"진행 중");
  return item.ok;
}
const pnpm = (area,...args) => ["pnpm","-C","apps/"+area,...args];
// 단일 기능 영역에 테스트가 없거나 공통 코드가 섞이면 해당 앱 전체를 검사한다.
function filters(area) {
  if (mode !== "quick" || args.length || changes.some(f=>!f.startsWith("apps/") && !f.startsWith("docs/"))) return [];
  const root = "apps/"+area+"/";
  const pattern = area === "api" ? /^src\/modules\/[\w-]+\// : /^src\/features\/[\w-]+\//;
  const folders = new Set();
  for (const file of changes.filter(f=>f.startsWith(root))) {
    const folder = file.slice(root.length).match(pattern)?.[0];
    if (!folder || !globSync(root+folder+"**/*.test.{ts,tsx}").length) return [];
    folders.add(folder);
  }
  return [...folders];
}
const vitest = (area,id) => pnpm(area,"test","--maxWorkers=2","--reporter=default","--reporter=json",
  "--outputFile="+join(dir,id+".json"),...filters(area));
const nodeTests = ["node","--test","--test-reporter=spec"];
const config = ["--config","../../scripts/qa/playwright.config.ts"];
async function run() {
  if (selected.has("scripts")) await step("scripts","배포 서명 · AI 평가 fixture",
    [...nodeTests,"scripts/*.test.mjs","apps/api/scripts/thought-eval/*.test.mjs"],"node");
  if (selected.has("api")) {
    const generated = await step("prisma","Prisma Client 생성",pnpm("api","prisma:generate"));
    await step("api","API Vitest · 격리 MongoDB 통합",async log => {
      if (!generated) throw Error("Prisma Client 생성 실패");
      const db = await startMongo();
      try { await execute(vitest("api","api"),log,{ DAYLO_TEST_MONGO_URL:db.url }); }
      finally { await db.stop(); }
    },"vitest");
    if (all) await step("api-build","API TypeScript · 빌드",pnpm("api","build"));
  }
  if (selected.has("web")) {
    await step("web","Web Vitest · 단위 및 컴포넌트",vitest("web-ui","web"),"vitest");
    if (all) await step("web-lint","Web ESLint",pnpm("web-ui","lint"));
  }
  if (all && selected.has("web")) {
    const built = await step("web-build","Web TypeScript · Vite 빌드",["pnpm","web:build"]);
    await step("mobile-type","웹 번들 동기화 · Native TypeScript 및 Expo lint",async log => {
      if (!built) throw Error("Web 빌드 실패로 이전 번들 사용 금지");
      // 기존 로컬 번들은 업로드 대상 밖에 보관하고 성공·실패 모두 복구한다.
      const originals = ["apps/mobile/web-dist","apps/mobile/src/features/webui/embeddedWebUiBundle.ts"];
      const backup = resolve(".qa","bundle-"+process.pid);
      mkdirSync(backup);
      const moved = [];
      try {
        for (const [i,file] of originals.entries()) {
          const saved = join(backup,"saved-"+i);
          if (existsSync(file)) renameSync(file,saved);
          moved.push({file,saved,i});
        }
        await execute(["pnpm","web:sync-mobile"],log);
        // 새 체크아웃에는 임베디드 모듈이 없으므로 두 검사 모두 번들 복원 전에 실행한다.
        const typeError = await execute(pnpm("mobile","exec","tsc","--noEmit"),log).catch(error => error);
        await execute(pnpm("mobile","lint"),log);
        if (typeError) throw typeError;
      } finally {
        for (const {file,saved,i} of moved) {
          if (existsSync(file)) renameSync(file,join(backup,"generated-"+i));
          if (existsSync(saved)) renameSync(saved,file);
        }
        rmSync(backup,{recursive:true});
      }
    });
  }
  if (selected.has("native")) await step("native","Native 브리지 · iOS 설정 fixture",
    ["node","--import","./scripts/qa/native.mjs",...nodeTests.slice(1),"apps/mobile/tests/*.test.mjs","apps/mobile/scripts/*.test.js"],"node");
  if (selected.has("swift")) await step("swift","Swift 공유 저장소 fixture",["bash","scripts/qa/swift.sh"]);
  if (selected.has("browser")) {
    const ui = mode === "ui";
    const filters = ci ? ["--shard="+part.slice(-1)+"/4"] : ui ? args : specs;
    await step("browser",ui ? "Playwright UI 세션" : "Chromium · 모의 API",
      pnpm("web-ui",ui ? "e2e:ui" : "e2e",...config,...filters),ui ? undefined : "browser");
  }
}

mkdirSync(".qa",{recursive:true});
const lock = resolve(".qa",mode === "ui" ? "ui.lock" : "regression.lock");
writeFileSync(lock,String(process.pid),{flag:"wx"});
process.on("exit",()=>unlinkSync(lock));
if (existsSync(dir)) renameSync(dir,dir+"-"+Date.now());
mkdirSync(dir);
report(dir,mode,steps,"진행 중");
await run();
const failed = interrupted || !steps.length || steps.some(s=>!s.ok);
const state = failed ? interrupted ? "취소" : "실패" : mode === "ui" ? "UI 종료 · 자동 판정 없음" : "통과";
report(dir,part || mode,steps,state);
if (ci) writeFileSync(join(dir,"result.json"), JSON.stringify({part,state,steps}));
console.log(state,join(dir,"index.html"));
if (failed) process.exitCode = 1;
