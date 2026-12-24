import { parseDateKey } from "../../calendar/utils/date";
import type { ReplayTheme } from "./replayScore";
import { isFinal, type Chapter, type timelineFor } from "./story";
import type { Period, useReplay } from "./useReplay";

export type Tone = "plain" | "playful" | "warm" | "chic";
type Summary = ReturnType<typeof useReplay>;
type Cues = ReturnType<typeof timelineFor>;
type Script = Partial<Record<Chapter, { text: string; award?: string }>>;

const defaults: Record<ReplayTheme, Tone> = {
  pulse: "playful", archive: "plain", rewind: "warm",
  kinetic: "playful", editorial: "warm", swiss: "chic", midnight: "chic",
};

/** 말투를 직접 고르기 전에는 표지와 원곡의 분위기에 맞춘다. */
export function defaultTone(theme: ReplayTheme): Tone {
  return defaults[theme];
}

type Lines = Record<Tone, string>;
function lines(plain: string, playful: string, warm: string, chic: string): Lines {
  return { plain, playful, warm, chic };
}

/** 지난 기간을 다시 열 때도 그때의 날짜를 기준으로 인사한다. */
function bookends({ start, end }: Summary, period: Period) {
  if (period === "week") {
    const sunday = parseDateKey(end).getDay() === 0;
    return {
      cover: lines("월요일부터 살펴볼까요?", "주간 하이라이트, 출발!", "한 주의 기록을 펼쳐 볼까요?", "한 주의 리듬."),
      end: sunday
        ? lines("한 주를 마칩니다.", "다음 주에 또 만나요!", "한 주도 수고 많으셨어요.", "한 주의 마지막 컷.")
        : lines("여기까지가 주간 기록이에요.", "이번 주는 아직 진행 중!", "남은 한 주도 편안하길 바라요.", "한 주, 계속."),
    };
  }
  if (period === "month") {
    const month = Number(start.slice(5, 7)) + "월";
    return {
      cover: lines(month + "의 기록을 펼칩니다.", month + "호, 첫 장을 넘겨 볼까요?", month + "에 남긴 날들을 모았어요.", month + "호 발행."),
      end: isFinal(period, end)
        ? lines(month + "의 기록을 마칩니다.", "다음 호에서 또 만나요!", "한 달 동안 수고하셨어요.", month + "호, 끝.")
        : lines(month + "의 중간 기록이에요.", "아직 다음 장이 남았어요!", "남은 날들도 천천히 채워 가요.", month + "호, 계속."),
    };
  }
  const year = start.slice(0, 4);
  const december = isFinal(period, end);
  return {
    cover: lines(year + "년의 기록을 돌아봅니다.", december ? "연말 시상식을 시작합니다!" : "중간 시상식을 시작합니다!",
      "어떤 날이 먼저 떠오르세요?", year + "년, 첫 장면."),
    end: end.endsWith("-12-31")
      ? lines("한 해의 기록을 마칩니다.", "올해의 주인공께 박수를!", "올 한 해도 고생 많으셨어요.", year + "년, 마지막 컷.")
      : december
        ? lines("한 해의 끝이 가까워졌어요.", "남은 연말도 즐겁게!", "올 한 해도 고생 많으셨어요.", "어느새 연말.")
        : lines(year + "년의 중간 기록이에요.", "다음 시상식은 연말에!", "남은 한 해도 잘 부탁해요.", year + "년, 계속."),
  };
}

const prizes = [
  ["streak", "꾸준함상", "달력에 빈틈이 없던 구간!"],
  ["best", "하루 최다 완료상", "이날 체크 버튼이 바빴네요!"],
  ["focus", "몰입상", "타이머가 증인입니다!"],
  ["months", "이달의 주인공", "달력에서 가장 빛난 달!"],
  ["done", "완주상", "체크 표시가 곧 메달이죠!"],
] as const;

/** 시상 순위는 장면의 재생 순서와 무관하며 실제 근거와 장면이 모두 있어야 한다. */
function selectPrizes(data: Summary, cues: Cues) {
  const eligible = {
    streak: data.longest >= 2,
    best: data.bestDone > 0 && data.bestDate !== null,
    focus: data.seconds > 0,
    months: data.activeDays > 0,
    done: data.done > 0,
  };
  return prizes.filter(([key]) => eligible[key] && cues.some(cue => cue.chapter === key)).slice(0, 3);
}

function captions(data: Summary, period: Period): Record<Chapter, Lines> {
  const best = data.bestDate && parseDateKey(data.bestDate);
  const weekday = best ? "일월화수목금토"[best.getDay()] + "요일" : "이날";
  const solo = data.bestDone >= 2 && data.days.filter(day => day.done === data.bestDone).length === 1;
  const nickname = period === "week" ? weekday + " 해결사 등장!" : "이달의 " + weekday + " 에이스!";
  const peak = data.days.reduce((max, day) => Math.max(max, day.seconds), 0);
  const uniquePeak = data.days.filter(day => day.seconds === peak).length === 1;
  const first = data.days.find(day => day.done || day.seconds)?.date;
  const date = first ? Number(first.slice(5, 7)) + "월 " + Number(first.slice(-2)) + "일" : "";
  return {
    ...bookends(data, period),
    days: data.activeDays === 1
      ? lines(date + "에 남긴 기록이에요.", "주인공은 " + date + "!", "이날을 잠시 떠올려 보세요.", date + ", 한 장면.")
      : lines("첫 기록은 " + date + "이에요.", "시작은 " + date + "!", "이렇게 하루씩 모였어요.", date + "부터."),
    done: data.done === 1
      ? lines("완료 표시가 하나 남았어요.", "딱 하나, 체크!", "마친 일이 하나 있어요.", "체크 하나.")
      : lines("마친 일을 모두 모았어요.", "체크 표시를 모아 보니!", "하나씩 마친 일들이에요.", "완료, 한눈에."),
    focus: lines("집중한 시간을 더했어요.", "타이머를 합쳐 보니!", "집중했던 시간이 모였어요.", "몰입의 합."),
    best: lines(weekday + "에 가장 많이 마쳤어요.", solo && period !== "year" ? nickname : "이날의 체크 기록은?", "이날은 어떤 하루였나요?", weekday + ", 최다 완료."),
    peak: uniquePeak
      ? lines("가장 오래 집중한 날이에요.", "타이머가 가장 바빴던 날!", "이날은 무엇에 집중하셨나요?", "가장 긴 몰입.")
      : lines("집중 시간이 같은 날도 있어요.", "공동 1위가 또 있어요!", "같이 떠오르는 날이 있나요?", "공동 1위."),
    highlight: lines("마친 일을 다시 꺼내 봤어요.", "기억나시나요?", "이 일을 마친 순간이 떠오르세요?", "기억할 장면."),
    streak: lines("기록이 끊기지 않은 날들이에요.", "연속 출석의 달인!", "연이어 남긴 기록이에요.", "연속 기록."),
    weeks: lines("주마다 기록을 나눠 봤어요.", "주간 기록을 한자리에!", "한 주씩 넘겨 볼까요?", "주별 기록."),
    months: lines("월별로 활동한 날을 모았어요.", "달력 한 장씩 펼쳐 볼까요?", "어느 달이 가장 기억나세요?", "월별 기록."),
    credits: lines("기록에 남은 장면들이에요.", "마지막으로 한 번 더!", "한 번 더 기억하고 싶은 순간들.", "엔딩 크레딧."),
  };
}

/** AI를 요청하지 않았거나 사용할 수 없는 장면에 실제 기록으로 만든 짧은 대사를 붙인다. */
export function narrate(data: Summary, period: Period, tone: Tone, cues: Cues, length: number): Script {
  const script: Script = {};
  const copy = captions(data, period);
  const winners = tone === "playful" && period === "year" ? selectPrizes(data, cues) : [];
  cues.forEach(({ chapter, at }, i) => {
    const prize = winners.find(([key]) => key === chapter);
    const seconds = (cues[i + 1]?.at ?? length) - at;
    const text = prize?.[2] ?? copy[chapter][tone];
    // 다음 박자까지 여유가 적으면 문장 중간을 자르지 않고 짧은 카피를 사용한다.
    const brief = chapter !== "end" && !prize && seconds < 2.5 && text.length > 13;
    script[chapter] = {
      text: brief ? copy[chapter].chic : text,
      ...(prize && { award: prize[1] }),
    };
  });
  return script;
}
