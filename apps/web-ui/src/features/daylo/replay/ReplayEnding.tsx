import { useState } from "react";
import type { ReplayTheme } from "./replayScore";
import { duration } from "./story";
import type { Period, useReplay } from "./useReplay";
import "./themes.css";

type Summary = ReturnType<typeof useReplay>;
const monthName = new Intl.DateTimeFormat("en-US", { month: "long" });

/** 테마가 강조하는 수치를 먼저 배치한다. 공유에는 제목과 개별 날짜를 제외한 합계만 사용한다. */
export function ReplayEnding({ data, theme, period }: { data: Summary; theme: ReplayTheme; period: Period }) {
  const [notice, setNotice] = useState("");
  const share = typeof navigator.share === "function";
  const text = ["Daylo Replay", data.start + " — " + data.end, "활동 " + data.activeDays + "일",
    "완료 " + data.done + "개", "집중 " + duration(data.seconds)].join("\n");
  const title = period === "week" ? "Weekly" : period === "year" ? data.start.slice(0, 4)
    : monthName.format(new Date(2000, Number(data.start.slice(5, 7)) - 1, 1));
  const done = ["완료한 일", data.done + "개"];
  const focus = ["집중 시간", duration(data.seconds)];
  const days = ["활동한 날", data.activeDays + "일"];
  const details = theme === "midnight" && data.seconds ? [focus, days, done]
    : theme === "editorial" || !data.done ? [days, done, focus] : [done, focus, days];

  /** 복사 권한이 없는 WebView에서는 직접 선택할 수 있도록 같은 문구를 표시한다. */
  async function send() {
    try {
      if (share) await navigator.share({ text });
      else { await navigator.clipboard.writeText(text); setNotice("복사했어요."); }
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) setNotice(text);
    }
  }
  return <>
    <div className="rp-poster">
      <h2><span>{title}</span> Replay</h2>
      {theme === "kinetic" && <b>{data.longest >= 2 ? data.longest + "일 연속 활동" :
        data.done ? data.done + "개 완료" : duration(data.seconds) + " 집중"}</b>}
    </div>
    <dl>{details.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <button onClick={send}>{share ? "요약 공유하기" : "요약 복사하기"}</button>
    <small role="status">{notice}</small>
  </>;
}
