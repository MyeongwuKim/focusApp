import base from "../../apps/web-ui/playwright.config";
import path from "node:path";

const url = process.env.DAYLO_QA_MODE === "ui" ? "http://127.0.0.1:4176" : "http://127.0.0.1:4175";
const web = path.resolve(__dirname, "../../apps/web-ui");
const out = process.env.DAYLO_QA_OUTPUT || path.resolve(__dirname, "../../.qa/latest");

// 기존 chromium 프로젝트와 fixture를 그대로 사용하고 QA 결과만 별도 보관한다.
export default {
  ...base,
  testDir: path.join(web, "e2e"),
  outputDir: path.join(out, "evidence"),
  forbidOnly: true,
  failOnFlakyTests: true,
  workers: 2,
  retries: 1,
  reporter: [
    ["list"],
    ["json", { outputFile: path.join(out, "browser.json") }],
    ["html", { outputFolder: path.join(out, "browser"), open: "never" }],
  ],
  use: { ...base.use, baseURL: url, trace: "retain-on-failure", serviceWorkers: "block", timezoneId: "Asia/Seoul" },
  webServer: {
    ...base.webServer,
    cwd: web,
    url,
    command: "node ../../scripts/qa/vite.mjs",
    reuseExistingServer: false,
  },
};
