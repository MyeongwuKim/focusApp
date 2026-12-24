import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";
import { formatDateKey } from "../../../utils/holidays";
import { parseDateKey } from "../../calendar/utils/date";
import { useReplay, type Period } from "./useReplay";
import { EditionScene } from "./EditionScene";
import { editions, isFinal, replayVariant, timelineFor, trackFor } from "./story";
import { useReplayTimeline } from "./useReplayTimeline";
import { ReplayStyles } from "./ReplayStyles";
import { lengths, type ReplayTheme } from "./replayScore";
import { ReplayEnding } from "./ReplayEnding";
import { ReplayCover } from "./ReplayCover";
import { ReplayMoment } from "./ReplayMoment";
import { ReplayScene } from "./ReplayScene";
import { getAuthSessionGeneration } from "../../../api/authSession";
import { defaultTone, narrate, type Tone } from "./narration";
import { scriptInput, type ScriptLines } from "./replayScript";
import "./replay.css";
import { ReplayTone } from "./ReplayTone";

const periods = { week: "주간", month: "월간", year: "연간" } as const;

/** 월말에서 이동해도 짧은 달을 건너뛰지 않도록 기간 시작일을 기준으로 한다. */
function shift(start: string, period: Period, by: number) {
  const date = parseDateKey(start);
  if (period === "week") date.setDate(date.getDate() + by * 7);
  if (period === "month") date.setMonth(date.getMonth() + by);
  if (period === "year") date.setFullYear(date.getFullYear() + by);
  return formatDateKey(date);
}

/** 활동 기록에서 선택한 월을 열고 주·월·연간 전환 시 같은 기준일을 유지한다. */
export function Replay({ anchor, today, close }: { anchor: string; today: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [period, setPeriod] = useState<Period>("month");
  const [date, setDate] = useState(anchor);
  const data = useReplay(date, period);
  const next = shift(data.start, period, 1);
  const previous = shift(data.start, period, -1);
  const variant = replayVariant(data.start, period);
  const recommended = editions[period];
  const final = isFinal(period, data.end);
  const [selection, setSelection] = useState<ReplayTheme | null>(null);
  const theme = selection ?? recommended;
  const track = trackFor(theme, data);
  const scenes = timelineFor(data, period, theme);
  const [chosenTone, choose] = useState<Tone | null>(null);
  const tone = chosenTone ?? defaultTone(theme);
  const length = lengths[track];
  const input = scriptInput(data, period, theme, tone, scenes, length);
  const inputKey = JSON.stringify([getAuthSessionGeneration(), input]);
  const [script, setScript] = useState<{ key: string; lines: ScriptLines } | null>(null);
  const lines = script?.key === inputKey ? script.lines : null;
  const ready = !data.loading && !data.error && data.activeDays > 0;
  const [mode, setMode] = useState<"preview" | "playing" | "paused">("preview");
  const preview = mode === "preview";
  const paused = mode === "paused";
  const [held, setHeld] = useState(false);
  // 표시된 대화상자에서만 첫 장면의 CSS 모션을 찾을 수 있다.
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  const { current, finished, running, chapter, music, live, progress, seek } =
    useReplayTimeline(track, period + data.start + track, scenes, ready && !preview, paused || held);
  const last = chapter === "end";
  const farewell = last && !finished && !preview;
  const line = ready && !preview ? narrate(data, period, tone, scenes, length)[chapter] : null;
  const text = lines?.[chapter] ?? line?.text;
  const extra = chapter === "weeks" || chapter === "credits";
  const moment = chapter === "peak" || chapter === "streak" || chapter === "highlight" || chapter === "months";
  // 기간 탐색 중에는 표지만 보여 주고 명시적으로 재생할 때 첫 박자부터 시작한다.
  function selectPeriod(p: Period, anchor: string) {
    setMode("preview");
    setHeld(false);
    setSelection(null);
    setPeriod(p);
    setDate(anchor);
    seek(0);
  }
  function move(step: number) {
    if (!ready || preview) return;
    setHeld(false);
    if (current + step >= 0 && current + step < scenes.length) seek(current + step);
  }

  useEffect(() => {
    function suspend() {
      if (document.hidden) { setMode(current => current === "playing" ? "paused" : current); setHeld(false); }
    }
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    function reduce() {
      if (media.matches) setMode(current => current === "playing" ? "paused" : current);
    }
    media.addEventListener("change", reduce);
    document.addEventListener("visibilitychange", suspend);
    return () => {
      media.removeEventListener("change", reduce);
      document.removeEventListener("visibilitychange", suspend);
    };
  }, []);

  const edition = theme === recommended && !last
    ? <EditionScene theme={recommended} chapter={preview ? "cover" : chapter} data={data}
        period={period} preview={preview} final={final} />
    : null;
  const cover = <ReplayCover theme={theme} start={data.start} period={period} seconds={data.seconds} activeDays={data.activeDays} />;
  return <dialog ref={dialog} aria-label="Daylo Replay" className="replay"
    data-tone={tone} data-farewell={farewell}
    data-theme-name={theme} data-variant={variant} data-playing={running} data-preview={preview}
    data-edition={final ? "final" : "progress"} data-scene={ready ? chapter : "empty"}
    onCancel={event => { event.preventDefault(); close(); }}
    onKeyDown={event => {
      if (event.key === "ArrowRight") move(1);
      if (event.key === "ArrowLeft") move(-1);
    }}>
    <div className="rp-shell">
      <div className="rp-progress" aria-hidden="true">
        {ready && !preview && scenes.map((_, i) => <i key={i}><span ref={current === i ? progress : null}
          style={{ transform: i < current ? "scaleX(1)" : "scaleX(0)" }} /></i>)}
      </div>
      <header>
        {(Object.keys(periods) as Period[]).map(p => <button key={p} aria-pressed={p === period}
          onClick={() => { if (p !== period) selectPeriod(p, date); }}>{periods[p]}</button>)}
        {ready && !preview && <button className="rp-edit" onClick={() => {
          setMode("preview");
          setHeld(false);
          seek(0);
        }}>스타일</button>}
        <button className="rp-sound" disabled={music.unavailable} aria-pressed={music.enabled}
          aria-label={music.unavailable ? "음악 미지원" : music.enabled ? "음악 끄기" : "음악 켜기"}
          onClick={music.toggle}>{music.unavailable ? "음악 미지원" : music.enabled ? "음악 켬" : "음악 끔"}</button>
        <button className="rp-close" aria-label="닫기" onClick={close}>×</button>
      </header>
      <div className="rp-range">
        <button aria-label="이전 기간" disabled={previous < "1000-01-01" || previous.length !== 10}
          onClick={() => selectPeriod(period, previous)}>‹</button>
        {data.start.replaceAll("-", ".")} — {data.end.replaceAll("-", ".")}
        <button aria-label="다음 기간" disabled={next > today}
          onClick={() => selectPeriod(period, next)}>›</button>
      </div>
      <div ref={live} className="rp-live" aria-live="polite" aria-atomic="true">
        {ready && preview ? <section key={theme} className="rp-stage" data-moving="false">{edition ?? cover}</section> :
          ready ? <ReplayScene key={date + period + chapter + finished} scene={moment || extra ? "days" : chapter} period={period} variant={variant}
          data={data} theme={theme} playing={running} hold={setHeld} move={move}>
          {edition ?? (moment ? <ReplayMoment data={data} chapter={chapter} /> : chapter === "cover" ?
            cover :
            farewell ? <div className="rp-farewell" style={{ "--closing": (length - scenes[current].at) + "s" } as CSSProperties}>
              <span>{text}</span><b>Daylo</b>
            </div> : last ? <ReplayEnding data={data} theme={theme} period={period} /> : null)}
        </ReplayScene> :
          <section className="rp-message" role="status">
            {data.error ? <>기록을 불러오지 못했어요.<button onClick={data.retry}>다시 시도</button></> :
              data.loading ? "기록을 모으고 있어요…" : <>완료하거나 집중한 기록이 없어요.<br />다른 기간을 선택해 보세요.</>}
          </section>}
        {line && !last && <div className="rp-narration" key={chapter}>
          {line.award && <b className="rp-award">{line.award}</b>}
          <span>{text}</span>
        </div>}
      </div>
      {ready && preview && <ReplayStyles theme={theme} recommended={recommended} start={data.start} onChoose={setSelection} />}
      {ready && preview && <ReplayTone key={inputKey} input={input} applied={!!lines} choose={choose}
        apply={result => setScript(result ? { key: inputKey, lines: result } : null)} />}
      {ready && preview && <button className="rp-start" onClick={() => setMode("playing")}>
        재생 <span aria-hidden="true">· {lengths[track]}초</span>
      </button>}
      {ready && !preview && <footer>
        <button aria-label="이전 장면" disabled={!current} onClick={() => move(-1)}>←</button>
        {!finished && <button onClick={() => setMode(paused ? "playing" : "paused")}>{paused ? "재생" : "일시정지"}</button>}
        {finished && <button onClick={() => { seek(0); setMode("playing"); }}>다시 보기</button>}
        <button aria-label="다음 장면" disabled={last} onClick={() => move(1)}>→</button>
      </footer>}
    </div>
  </dialog>;
}
