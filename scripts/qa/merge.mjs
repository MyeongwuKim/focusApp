import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { report } from "./report.mjs";

// 작업별 디렉터리를 유지해 같은 이름의 로그, 영상, Trace가 서로 덮어쓰이지 않게 한다.
const dir = ".qa/combined";
const expected = {
  api: ["scripts","prisma","api","api-build"],
  "web-native": ["web","web-lint","web-build","mobile-type","native"],
  ...Object.fromEntries([1,2,3,4].map(n => ["browser-"+n, ["browser"]])),
};
const steps = [];
let failed = process.env.REGRESSION_RESULT !== "success";
for (const [part, ids] of Object.entries(expected)) {
  const folder = "part-"+part;
  const path = join(dir,folder,"result.json");
  try {
    const result = JSON.parse(readFileSync(path,"utf8"));
    if (result.part !== part || result.steps.length !== ids.length ||
        result.steps.some((step,i) => step.id !== ids[i] || !existsSync(join(dir,folder,step.id+".log"))))
      throw Error("필수 검사 또는 로그 누락");
    if (result.state !== "통과" || result.steps.some(step => !step.ok)) failed = true;
    for (const step of result.steps) {
      const title = step.id === "browser" ? "Chromium "+part.slice(-1)+"/4" : step.title;
      steps.push({ ...step, title, folder });
    }
  } catch (error) {
    failed = true;
    console.error(part, error.message);
    steps.push({ id:part, title:part+" 결과 누락", ok:false, rows:[], seconds:0, problem:error.message });
  }
}
report(dir,"CI",steps,failed ? "실패" : "통과");
if (failed) process.exitCode = 1;
