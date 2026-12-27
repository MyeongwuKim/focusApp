import { existsSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters as clean } from "node:util";

const escape = text => String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const link = (file, title) => `<a href="${file.split("/").map(encodeURIComponent).join("/")}">${escape(title)}</a>`;
const check = (name, ok, error = "") => ({ name, ok, error: clean(String(error)) });

// 도구가 만든 판정과 오류 원문을 사용한다. 결과가 없거나 skip/flaky면 성공으로 집계하지 않는다.
export function results(dir, id, format) {
  if (!format) return [];
  if (format === "node") {
    const log = clean(readFileSync(join(dir, id + ".log"), "utf8"));
    const rows = [...log.matchAll(/^([✔✖﹣⚠]) (.+?) \([\d.]+ms\)$/gm)]
      .map(([,mark,name]) => check(name, mark === "✔"));
    const count = Number(log.match(/^ℹ tests (\d+)/m)?.[1]);
    if (!count || rows.length !== count)
      throw Error("Node 테스트 결과 누락 또는 실패·취소·미실행. 로그를 확인하세요.");
    if (/^ℹ (skipped|cancelled|todo|fail) [1-9]/m.test(log) && rows.every(r=>r.ok))
      throw Error("Node 결과와 집계가 다릅니다.");
    return rows;
  }
  const data = JSON.parse(readFileSync(join(dir, id + ".json"), "utf8"));
  if (format === "vitest") {
    return data.testResults.flatMap(file => file.assertionResults.map(test =>
      check(test.fullName, test.status === "passed", test.failureMessages.join("\n"))));
  }
  function suiteRows(suite) {
    return [...(suite.suites ?? []).flatMap(suiteRows), ...(suite.specs ?? []).flatMap(spec =>
      spec.tests.map(test => check(spec.file + " · " + spec.title, test.status === "expected",
        test.results.flatMap(r => r.errors.map(e => e.message ?? e.value)).join("\n"))))];
  }
  return data.suites.flatMap(suiteRows);
}

export function report(dir, mode, steps, state) {
  const failed = steps.filter(s => !s.ok);
  const lines = [`## Daylo QA · ${mode} · ${state}`, "", "|검사|결과|통과 / 전체|소요|", "|---|---|---|---|"];
  let content = "";
  for (const s of steps) {
    const prefix = s.folder ? s.folder + "/" : "";
    const count = s.rows.length ? s.rows.filter(r => r.ok).length + " / " + s.rows.length : "—";
    const status = s.ok ? "통과" : "실패";
    lines.push(`| ${s.title} | ${status} | ${count} | ${s.seconds}s |`);
    const rows = s.rows.slice().sort((a,b) => Number(a.ok)-Number(b.ok)).map(r =>
      `<li class="${r.ok ? "pass" : "fail"}">${r.ok ? "통과" : "확인 필요"} · ${escape(r.name)}${r.error ? "<pre>" + escape(r.error) + "</pre>" : ""}</li>`).join("");
    content += `<details ${s.ok ? "" : "open"}><summary class="${s.ok ? "pass" : "fail"}">${status} · ${escape(s.title)} · ${count} · ${s.seconds}s</summary>
      <p>${existsSync(join(dir,prefix,s.id+".log")) ? link(prefix+s.id+".log","실행 로그") : "로그 없음"} ${s.id==="browser" && existsSync(join(dir,prefix,"browser/index.html")) ? link(prefix+"browser/index.html","Playwright 상세 · Trace") : ""}</p>
      ${s.problem ? "<pre>"+escape(s.problem)+"</pre>" : ""}<ol>${rows}</ol></details>`;
  }
  for (const s of failed) {
    lines.push("", "### " + s.title + " · " + (s.folder ? s.folder + "/" : "") + s.id + ".log");
    for (const row of s.rows.filter(r=>!r.ok).slice(0,20))
      lines.push("- " + row.name.replace(/[<>\r\n]/g," ").slice(0,180));
  }
  if (mode === "CI") lines.push("", "통합 보고서의 각 Chromium 항목에서 해당 분할의 Playwright 상세와 Trace를 열 수 있습니다.");
  else lines.push("", "실패 및 미완료 항목은 로그와 index.html에서 확인하세요. 브라우저 증거는 browser/ 및 evidence/에 있습니다.");
  const files = existsSync(join(dir,"evidence")) ? readdirSync(join(dir,"evidence"),{recursive:true})
    .filter(f => /\.(png|webm|zip|md)$/.test(f)).sort() : [];
  const html = `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Daylo QA · ${state}</title><style>body{max-width:980px;margin:4vh auto;padding:0 18px;color:#242437;background:#f8f7f4;font:16px/1.6 system-ui}details{margin:12px 0;background:white;padding:16px;border-radius:14px}summary{cursor:pointer;font-weight:650}.pass{color:#17654a}.fail{color:#b42637}a{color:#5543cf}pre{white-space:pre-wrap;background:#f5f4fa;padding:12px;color:#332940}li{margin:.5em 0;overflow-wrap:anywhere}input{padding:10px;border:1px solid #ddd;border-radius:10px;width:85%}</style>
  <h1>Daylo QA · ${state}</h1><p>${mode} · ${new Date().toLocaleString("ko-KR",{timeZone:"Asia/Seoul"})} KST · 검사 ${steps.length}개 중 실패 ${failed.length}개</p>
  <p>각 사례의 이름이 기대 동작입니다. 실패한 경우 도구가 제공한 실제 결과와 비교 내용을 확인하세요.</p>
  <input type="search" placeholder="기능 또는 오류 검색" aria-label="결과 검색">${content}
  ${mode === "CI" ? "<p>각 Chromium 분할의 Playwright 상세에서 스크린샷, 영상과 Trace를 확인하세요.</p>" : `<details><summary>스크린샷 · 영상 · Trace · 오류 기록 (${files.length})</summary><ul>${files.map(f=>"<li>"+link("evidence/"+f,f)+"</li>").join("")}</ul></details>`}
  <script>document.querySelector('input').oninput=e=>{const q=e.target.value.toLowerCase();for(const item of document.querySelectorAll('li'))item.hidden=!item.textContent.toLowerCase().includes(q);for(const d of document.querySelectorAll('details'))d.open=!!q&&!!d.querySelector('li:not([hidden])')}</script></html>`;
  writeFileSync(join(dir,"index.html"),html);
  writeFileSync(join(dir,"summary.md"),lines.join("\n")+"\n");
}
