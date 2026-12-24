import type { ReplayTheme } from "./replayScore";
import type { Period } from "./useReplay";
import "./themes.css";

type Props = { theme: ReplayTheme; start: string; period: Period; seconds: number; activeDays: number };

/** 같은 기간의 표지는 테마가 정한 날짜나 누적 집중 시간을 중심으로 구성한다. */
export function ReplayCover({ theme, start, period, seconds, activeDays }: Props) {
  const [year, month, day] = start.split("-");
  const range = period === "week" ? "한 주" : period === "month" ? "한 달" : "한 해";
  const date = period === "week" ? month + "." + day : period === "month" ? month : year;
  if (theme === "editorial") {
    return <div className="rp-editorial">
      <div>DAYLO JOURNAL <span>{year}</span></div>
      <h2>나의 {range}</h2>
      <b>Replay</b>
      <p>{period === "year" ? year + "년의 기록" : Number(month) + "월" + (period === "week" ? " " + Number(day) + "일에 시작한 주" : "의 기록")}</p>
    </div>;
  }
  if (theme === "swiss") {
    return <div className="rp-swiss">
      <h2>Daylo<br />Replay</h2>
      <div>{year} <span>{range} 동안의 기록</span></div>
      <b data-long={date.length > 2}>{date}</b>
    </div>;
  }
  if (theme === "midnight") {
    const clock = seconds >= 3600 ? [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60]
      : [Math.floor(seconds / 60), seconds % 60];
    return <div className="rp-midnight">
      <h2>Daylo Replay</h2>
      <div>{!seconds ? <b style={{ fontSize: "min(45cqw,21vh,32cqh)" }}>{activeDays}<small>일</small></b> : clock.map((value, i) =>
        <b key={i} style={{ fontSize: value > 99 ? "min(34cqw,17vh,30cqh)" : undefined }}>
          {String(value).padStart(2, "0")}<small>{seconds >= 3600 ? ["시간", "분"][i] : ["분", "초"][i]}</small>
        </b>)}</div>
      <p>{range} 동안 {seconds ? "집중한 시간" : "활동한 날"}</p>
    </div>;
  }
  return <>
    <h2>{range} 동안의 기록</h2>
    <div className="rp-type" aria-label="Replay">
      {[0,1,2,3,4].map(i => <b key={i} aria-hidden="true" style={{ animationDelay: i * 65 + "ms" }}>Replay</b>)}
    </div>
    <p>Daylo &nbsp; / &nbsp; {year}</p>
  </>;
}
