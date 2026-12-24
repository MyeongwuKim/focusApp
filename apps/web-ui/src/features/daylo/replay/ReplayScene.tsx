import type { ReplayTheme } from "./replayScore";
import { duration, type Scene } from "./story";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { parseDateKey } from "../../calendar/utils/date";
import type { useReplay, Period } from "./useReplay";
import "./motion.css";

type Variant = 0 | 1 | 2;
type Summary = ReturnType<typeof useReplay>;
// 각 곡에서 체크가 들어갈 타격점. 장면 시작으로부터의 초 단위다.
const checks = {
  kinetic: [.155, .245, .495, .755, 1, 1.325, 1.495, 1.75, 2, 2.265, 2.5, 2.75],
  swiss: [.235, .72, .96, 1.325, 1.68, 1.915, 2.29, 2.635, 2.88, 3.245, 3.595],
  editorial: [.53, .87, 1.18],
  midnight: [.545, 1.09, 1.63],
};
/** 실제로 마친 일만 잠시 보여 준다. 제목은 공유 문구나 접근성 안내에 넣지 않는다. */
function Checklist({ titles, theme }: { titles: string[]; theme: keyof typeof checks }) {
  const beats = checks[theme];
  const rows = Math.min(6, titles.length, beats.length);
  return <div aria-hidden="true" className="rp-checks">
    {Array.from({ length: rows }, (_, i) => {
      const fraction = i / Math.max(rows - 1, 1);
      const delay = beats[Math.round(fraction * (beats.length - 1))];
      return <div key={i} style={{ animationDelay: delay + "s" }}>
        <i>✓</i><span dir="auto">{titles[Math.round(fraction * (titles.length - 1))]}</span>
      </div>;
    })}
  </div>;
}

/** 자리마다 정답으로 끝나는 숫자 띠를 만들고 스크린 리더에는 실제 수치만 노출한다. */
function Reels({ text, variant }: { text: string; variant: Variant }) {
  return <span className="rp-reels" aria-hidden="true">
    {Array.from(text, (digit, i) => /[0-9]/.test(digit) ?
      <span key={i}>
        <span style={{ animationDelay: i * 90 + "ms" }}>
          {variant !== 2 && Array.from({ length: 7 }, (_, j) => <span key={j}>{(Number(digit) + j + 3) % 10}</span>)}
          <span>{digit}</span>
        </span>
      </span> : digit)}
  </span>;
}

function Count({ value, unit, variant, moving }: {
  value: number; unit?: string; variant: Variant; moving: boolean;
}) {
  const formatted = value.toLocaleString("ko-KR");
  return <strong className="rp-count" style={{ fontSize: "min(24vh, " + Math.min(49, (unit ? 118 : 139) / formatted.length) + "cqw)" }}>
    <span className="sr-only">{formatted}{unit}</span>
    {moving ? <Reels text={formatted} variant={variant} /> :
      <span aria-hidden="true">{formatted}</span>}
    {unit && <small aria-hidden="true">{unit}</small>}
  </strong>;
}

/** 달력은 최다 완료일 이전의 실제 날짜만 넘긴다. */
function BestDay({ data, moving, variant, theme }: { theme: ReplayTheme; data: Summary; moving: boolean; variant: Variant }) {
  const at = data.days.findIndex(day => day.date === data.bestDate);
  const previous = data.days.slice(Math.max(0, at - 5), at);
  return <strong className="rp-best">
    {data.bestDate?.slice(5).replace("-", ".")}
    {moving && variant === 0 && previous.map((day, i) =>
      <span key={day.date} aria-hidden="true" style={{ zIndex: previous.length - i, animationDelay: (theme === "kinetic" ? (i + 1) * 1.82 / previous.length : i * .165) + "s" }}>
        {day.date.slice(5).replace("-", ".")}
      </span>)}
  </strong>;
}

/** 연간은 월별 활동일, 주간과 월간은 날짜별 활동 여부를 나타낸다. */
function Rhythm({ data, period }: { data: Summary; period: Period }) {
  const bars = new Map<string, number>();
  for (const day of data.days) {
    const key = period === "year" ? day.date.slice(5, 7) : day.date.slice(-2);
    bars.set(key, (bars.get(key) ?? 0) + Number(!!(day.seconds || day.done)));
  }
  const max = Math.max(1, ...bars.values());
  return <div className="rp-rhythm" aria-hidden="true">
    {Array.from(bars, ([key, value], index) => <i key={key}
      style={{ height: (value ? 100 * value / max : 4) + "%", animationDelay: index * 18 + "ms" }}>
      {(bars.size <= 12 || index === 0 || index === bars.size - 1) && <span>{key}</span>}
    </i>)}
  </div>;
}

/** 장면 본문의 짧은 탭만 이동으로 처리하고 누르는 동안 재생을 보류한다. */
export function ReplayScene({ data, period, scene, playing, theme, variant, children, hold, move }: {
  data: Summary; period: Period; scene: Scene; playing: boolean; theme: ReplayTheme; variant: Variant; children?: ReactNode; hold: (held: boolean) => void; move: (step: number) => void;
}) {
  // 수동으로 연 장면은 완성된 상태로 읽고, 재생 도중 멈추면 현재 프레임을 유지한다.
  const [moving, setMoving] = useState(() => playing &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const stop = () => { if (media.matches) setMoving(false); };
    media.addEventListener("change", stop);
    return () => media.removeEventListener("change", stop);
  }, []);
  const press = useRef<{ x: number; y: number; time: number } | null>(null);
  const best = data.bestDate && parseDateKey(data.bestDate);
  const showList = moving && !!data.titles.length && (theme === "kinetic" || theme === "swiss");
  const range = period === "week" ? "한 주" : period === "month" ? "한 달" : "한 해";
  return <section className="rp-stage" data-moving={moving}
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0 || scene === "end") return;
      event.currentTarget.setPointerCapture(event.pointerId);
      press.current = { x: event.clientX, y: event.clientY, time: event.timeStamp };
      hold(true);
    }}
    onLostPointerCapture={() => { press.current = null; hold(false); }}
    onPointerUp={event => {
      const start = press.current;
      if (!start || !event.isPrimary) return;
      press.current = null;
      hold(false);
      if (event.timeStamp - start.time > 300 || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) return;
      const box = event.currentTarget.getBoundingClientRect();
      move(event.clientX - box.left < box.width / 2 ? -1 : 1);
    }}>
    {scene === "cover" && theme === "kinetic" && moving && <div className="rp-opening" aria-hidden="true">
      {(data.titles.length ? data.titles.slice(0, 4) : ["Daylo"]).map((title, i) =>
        <span key={i} dir="auto" style={{ animationDelay: [0, .505, 1.01, 1.505][i] + "s" }}>{title}</span>)}
    </div>}
    {children ?? <>
      {scene === "done" && <>
        <h2>완료한 할 일</h2>
        <div className="rp-completed" data-list={showList}>
          {showList && <Checklist theme={theme} titles={data.titles} />}
          <Count key={data.done} moving={moving && !showList} variant={variant} value={data.done} />
        </div>
        <p>{range} 동안 {data.done}개를 마쳤어요.</p>
      </>}
      {scene === "focus" && <>
        <h2>집중한 시간</h2>
        <Count key={data.seconds} moving={moving} variant={variant} value={data.seconds < 60 ? data.seconds : Math.floor(data.seconds / 60)} unit={data.seconds < 60 ? "초" : "분"} />
        <p>{data.seconds >= 3600 ? duration(data.seconds) : `총 ${data.days.filter(day => day.seconds > 0).length}일 동안 집중했어요.`}</p>
      </>}
      {scene === "best" && best && <>
        <h2>가장 많이 마친 날</h2>
        <BestDay theme={theme} data={data} moving={moving} variant={variant} />
        <p>{"일월화수목금토"[best.getDay()]}요일에 {data.bestDone}개를 마쳤어요.</p>
      </>}
      {scene === "days" && <>
        <h2>완료하거나 집중한 날</h2>
        {variant === 0 ? <Rhythm data={data} period={period} /> : <div className="rp-calendar" data-period={period} aria-hidden="true">
          {data.days.map((day, i) => <i key={day.date} data-active={!!(day.done || day.seconds)}
            style={{ animationDelay: 800 * i / data.days.length + "ms" }}>{period !== "year" && Number(day.date.slice(-2))}</i>)}
        </div>}
        <p>{data.days.length}일 중 {data.activeDays}일</p>
      </>}

    </>}
  </section>;
}
