import type { useReplay } from "./useReplay";
import { duration, type Chapter, type Scene } from "./story";

type Summary = ReturnType<typeof useReplay>;
type Moment = Exclude<Chapter, Scene>;
const shortDate = (date: string) => date.slice(5).replace("-", ".");

/** 날짜별 실제 기록만 사용한다. 제목과 날짜는 화면 안에서만 읽고 공유 요약에는 넣지 않는다. */
export function ReplayMoment({ data, chapter }: { data: Summary; chapter: Moment }) {
  if (chapter === "streak") {
    const end = data.days.findIndex(day => day.date === data.streakEnd);
    return <>
      <h2>하루하루 이어진 기록</h2>
      <strong>{data.longest}<small>일</small></strong>
      <p>{shortDate(data.days[end - data.longest + 1].date)} — {shortDate(data.streakEnd)}<br />매일 완료하거나 집중했어요.</p>
    </>;
  }
  if (chapter === "peak") {
    const peak = data.days.reduce((a, b) => b.seconds > a.seconds ? b : a);
    return <>
      <h2>가장 오래 집중한 날</h2>
      <strong>{shortDate(peak.date)}</strong>
      <p>이날 집중한 시간은 {duration(peak.seconds)}이에요.</p>
    </>;
  }
  if (chapter === "months") {
    const months = Array.from({ length: Number(data.end.slice(5, 7)) }, () => 0);
    for (const day of data.days) {
      if (day.done || day.seconds) months[Number(day.date.slice(5, 7)) - 1]++;
    }
    return <>
      <h2>{data.start.slice(0, 4)}년, 달마다 쌓인 기록</h2>
      <ol className="rp-months">{months.map((days, i) =>
        <li key={i} style={{ animationDelay: i * 100 + "ms" }}><span>{i + 1}월</span><b>{days}일</b></li>)}
      </ol>
      <p>{months.filter(Boolean).length}개월 동안 기록을 남겼어요.</p>
    </>;
  }
  const first = data.samples[0];
  const last = data.samples[data.samples.length - 1];
  if (!first) return null;
  return <div className="rp-quotes">
    <h2>{first === last ? "내가 마친 일" : "내가 마친 일들"}</h2>
    {(last === first ? [first] : [first, last]).map(({ title, date }, i) =>
      <div key={i}><time dateTime={date}>{shortDate(date)}</time><p dir="auto">{title}</p></div>)}
  </div>;
}
