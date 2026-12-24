import { parseDateKey } from "../../calendar/utils/date";
import { duration, type Chapter, type Edition } from "./story";
import type { Period, useReplay } from "./useReplay";
import "./edition.css";

type Summary = ReturnType<typeof useReplay>;
type EditionProps = {
  theme: Edition;
  chapter: Chapter;
  data: Summary;
  period: Period;
  final: boolean;
  preview: boolean;
};
const dateLabel = (date: string) => date.slice(5).replace("-", ".");
const weekdays = ["월", "화", "수", "목", "금", "토", "일"];

/** 요일은 월요일부터 고정하고 기록이 있는 날만 켠다. 아직 오지 않은 날은 비워 둔다. */
function WeekStrip({ days }: Pick<Summary, "days">) {
  return <ol className="ed-strip" aria-label="요일별 활동">
    {weekdays.map((label, i) => {
      const day = days[i];
      const active = !!(day?.done || day?.seconds);
      return <li key={label} data-active={active} style={{ animationDelay: i * .234 + "s" }}
        aria-label={label + "요일" + (day ? active ? " 활동" : " 기록 없음" : " 예정")}>{label}</li>;
    })}
  </ol>;
}

function Front({ theme, data, final }: EditionProps) {
  const [year, month] = data.start.split("-");
  if (theme === "pulse") return <>
    <div className="ed-line"><span>WEEKLY</span><span>{dateLabel(data.start)} — {dateLabel(data.end)}</span></div>
    <div className="ed-pulse-name">PULSE</div>
    <WeekStrip days={data.days} />
  </>;
  if (theme === "archive") return <>
    <div className="ed-line"><span>DAYLO PRESS</span><span>{year} &nbsp; Nº {month}</span></div>
    <div className="ed-archive-name">Archive</div>
    <div className="ed-colophon">{Number(month)}월의 기록 &nbsp; / &nbsp; {final ? "월말 완성판" : "지금까지"}</div>
  </>;
  return <>
    <div className="ed-title">{final ? "THE YEAR IN REVIEW" : "THE YEAR SO FAR"}</div>
    <div className="ed-year">{year}</div>
    <div className="ed-film">{final ? "연말 회고" : "중간 회고"}</div>
  </>;
}

/** 월요일을 기준으로 나눈 각 주에서 이번 달에 속한 날짜만 집계한다. */
function Weeks({ data }: { data: Summary }) {
  const offset = (parseDateKey(data.start).getDay() + 6) % 7;
  const weeks: { start: string; end: string; done: number; seconds: number }[] = [];
  data.days.forEach(({ date, done, seconds }, i) => {
    const index = Math.floor((i + offset) / 7);
    weeks[index] ??= { start: date, end: date, done: 0, seconds: 0 };
    const week = weeks[index];
    week.end = date;
    week.done += done;
    week.seconds += seconds;
  });
  return <>
    <div className="ed-index">By week</div>
    <ol className="ed-weeks">{weeks.map(({ start, end, done, seconds }, i) =>
      <li key={start} style={{ animationDelay: .25 + .3 * i + "s" }}>
        <span>{start.slice(-2)}–{end.slice(-2)}일</span>
        <b>{done}개 완료</b>
        <span>{seconds ? duration(seconds) + " 집중" : "—"}</span>
      </li>)}</ol>
  </>;
}

function Months({ data }: { data: Summary }) {
  const counts = Array<number>(Number(data.end.slice(5, 7))).fill(0);
  for (const day of data.days) if (day.done || day.seconds) counts[Number(day.date.slice(5, 7)) - 1]++;
  const most = Math.max(...counts);
  const best = counts.indexOf(most) + 1;
  return <>
    <div className="ed-title">활동한 날이 가장 많았던 달</div>
    <div className="ed-figure">{best}<span>월</span></div>
    <ol className="ed-months">{counts.map((n, i) =>
      <li key={i} data-best={n === most} style={{ animationDelay: .17 * i + "s" }}>
        <span>{i + 1}월</span><b>{n}일</b>
      </li>)}</ol>
  </>;
}

/** 완료 제목이 없는 집중 기록만으로도 한 해의 마지막 장면을 구성한다. */
function Credits({ data }: { data: Summary }) {
  const rows = data.samples.length ? data.samples : data.days.filter(day => day.seconds).map(day => ({
    date: day.date, title: duration(day.seconds) + " 집중",
  }));
  const count = Math.min(6, rows.length);
  return <>
    <div className="ed-title">END CREDITS</div>
    <ol className="ed-credits">{Array.from({ length: count }, (_, i) => {
      const { date, title } = rows[Math.round(i * (rows.length - 1) / Math.max(count - 1, 1))];
      return <li key={i} style={{ animationDelay: i * .46 + "s" }}>
        <time dateTime={date}>{dateLabel(date)}</time><b dir="auto">{title}</b>
      </li>;
    })}</ol>
  </>;
}

function Stat({ chapter, data, period }: EditionProps) {
  const { done, seconds, days, activeDays, longest, bestDate, bestDone } = data;
  if (chapter === "weeks") return <Weeks data={data} />;
  if (chapter === "months") return <Months data={data} />;
  if (chapter === "credits") return <Credits data={data} />;
  if (chapter === "highlight" && data.samples.length) {
    const first = data.samples[0];
    const last = data.samples[data.samples.length - 1];
    return <>{(first === last ? [first] : [first, last]).map(({ title, date }, i) =>
      <div key={i} className="ed-highlight">
        <time dateTime={date}>{dateLabel(date)} &nbsp; 완료</time>
        <b dir="auto">{title}</b>
      </div>)}</>;
  }
  const peak = days.reduce((a, b) => b.seconds > a.seconds ? b : a, days[0]);
  const [title, figure, unit, detail] = chapter === "done" ? ["완료한 일", done, "개", ""] :
    chapter === "focus" ? ["집중한 시간", seconds < 60 ? seconds : Math.floor(seconds / 60), seconds < 60 ? "초" : "분", seconds >= 3600 ? duration(seconds) : ""] :
    chapter === "peak" && peak ? ["가장 오래 집중한 날", dateLabel(peak.date), "", duration(peak.seconds) + " 집중"] :
    chapter === "best" && bestDate ? ["가장 많이 마친 날", dateLabel(bestDate), "", bestDone + "개 완료"] :
    chapter === "streak" ? ["가장 길게 이어진 기록", longest, "일", "연속 활동"] :
    [days.length + "일 중 활동한 날", activeDays, "일", ""];
  return <>
    <div className="ed-title">{title}</div>
    <div className="ed-figure" style={{ fontSize: "min(" + Math.min(45, 115 / String(figure).length) + "cqw, 25vh)" }}>
      {figure}<span>{unit}</span>
    </div>
    {detail && <div className="ed-detail">{detail}</div>}
    {period === "week" && chapter === "days" && <WeekStrip days={days} />}
  </>;
}

/** 기간 전용 장면도 공통 타임라인에서 재생·정지하고, 표지에서는 같은 조판을 정지 상태로 보여 준다. */
export function EditionScene(props: EditionProps) {
  return <div className="ed-scene" data-edition={props.theme} data-cover={props.chapter === "cover"}
    data-preview={props.preview}>
    {props.chapter === "cover" ? <Front {...props} /> : <Stat {...props} />}
  </div>;
}
