import type { fetchDailyLogsByMonth } from "../../api/dailyLogApi";
import { fetchThoughtArchive } from "../../api/thoughtApi";
import { assertCurrentAuthSession, captureAuthSession } from "../../api/authSession";

export type Logs = Awaited<ReturnType<typeof fetchDailyLogsByMonth>>;
type Day = {key:string; done:number; incomplete:number; seconds:number};

/** 한 달의 전반과 후반을 날짜 수로 보정하고 기록 없는 기간은 임의로 비교하지 않는다. */
export function monthlyReview(rows: Day[]) {
  const active = rows.filter(row=>row.done || row.seconds);
  const best = [...active].sort((a,b)=>b.seconds-a.seconds || b.done-a.done || a.key.localeCompare(b.key))[0];
  const mean = (days:Day[])=>days.reduce((sum,d)=>sum+d.done,0)/days.length;
  const halves = Math.floor(rows.length/2);
  const before = rows.slice(-halves);
  const after = rows.slice(0,halves);
  const change = halves>=7 && [before,after].every(part=>part.some(d=>d.done))
    ? Math.round(10*(mean(after)-mean(before)))/10 : null;
  const pending = rows.reduce((sum,row)=>sum+row.incomplete,0);
  return { best, days:active.length, pending, change, halves };
}

/** 동의한 경우에만 선택한 달의 보관함 원문을 읽는다. 중간 실패 시 불완전한 파일을 만들지 않는다. */
export async function loadNotes(dates:string[],signal:AbortSignal) {
  const session = captureAuthSession();
  const notes = new Map<string,string[]>();
  let length = 0;
  for (const date of dates) {
    let cursor:string|null = null;
    const lines:string[] = [];
    do {
      assertCurrentAuthSession(session);
      signal.throwIfAborted();
      const page = await fetchThoughtArchive(cursor,signal,date);
      for (const item of page.items) {
        if (item.recordedDateKey !== date || item.state === "legacy") continue;
        length += item.sourceText.length;
        if (length>200000) throw new RangeError();
        lines.push(item.sourceText);
      }
      cursor = page.nextCursor;
    } while(cursor);
    notes.set(date,lines);
  }
  return notes;
}

/** Markdown에서 사용자가 적은 HTML과 이미지 링크는 실행되지 않는 일반 텍스트로 내보낸다. */
export function renderMonth(month:string,logs:Logs,notes:Map<string,string[]>|null,markdown:boolean) {
  const escape = (value:string)=>markdown ? value.replace(/[\\`*_{}[\]()<>#+.!|~-]/g,"\\$&").replace(/\r?\n/g,"\n    ") : value;
  const lines = [(markdown ? "# " : "")+"Daylo · "+month];
  const byDate = new Map(logs.map(log=>[log.dateKey,log]));
  const keys = new Set([...byDate.keys(),...(notes?.keys() ?? [])]);
  for (const date of [...keys].sort()) {
    if (!date.startsWith(month+"-")) continue;
    const log = byDate.get(date);
    const tasks = (log?.todos ?? []).map(t=>(markdown?"- ":"")+(t.done?"[x] ":"[ ] ")+escape(t.content));
    const memos = notes ? [log?.memo,...(notes.get(date) ?? [])].flatMap(text=>text?.trim() ? [escape(text)] : []) : [];
    if (tasks.length || memos.length) lines.push("",(markdown?"## ":"")+date,"",...tasks,...memos.flatMap(m=>["",m]));
  }
  return lines.length===1 ? "" : lines.join("\n");
}
