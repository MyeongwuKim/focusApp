import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchDailyLogByDate, type DailyLogPayload } from "../../api/dailyLogApi";
import { dailyLogByDateQueryKey } from "../../queries";
import { formatDateKey } from "../../utils/holidays";
import type { PipExpression } from "./DayloPip";
import { dayloExecutionOptions } from "./dayloExecutionQuery";
import { useNativeFocusPreview } from "./nativeFocusPreview";

/** 이미 끝난 목록을 처음 열거나 남은 일을 삭제했을 때는 윙크를 재생하지 않는다. */
function justCompleted(previous: DailyLogPayload["todos"], current: DailyLogPayload["todos"]) {
  const unfinished = new Set(previous.filter(todo => !todo.done).map(todo => todo.id));
  return current.find(todo => todo.done && unfinished.has(todo.id))?.id;
}

/** 날짜별 Pop은 일지와 실행 캐시를 읽기만 한다. 표정이 바뀌어도 집중과 완료 처리는 건드리지 않는다. */
export function usePipExpression(log: DailyLogPayload | null | undefined, date: string): PipExpression {
  const { data } = useQuery({ ...dayloExecutionOptions, enabled: false });
  // 홈이 이미 조회한 실제 실행 날짜의 일지를 구독해 잠금화면의 임시 조작도 집중 링크와 맞춘다.
  const timer = data?.activeTimer;
  const timerDate = timer?.dateKey ?? formatDateKey(new Date());
  const { data: timerLog } = useQuery({
    queryKey: dailyLogByDateQueryKey(timerDate),
    queryFn: () => fetchDailyLogByDate(timerDate),
    enabled: false,
  });
  const preview = useNativeFocusPreview(timerLog);
  const todos = log?.todos;
  const happy = !!todos?.length && todos.every(todo => todo.done);
  const [seen, setSeen] = useState<{ todos: typeof todos; wink?: string }>({ todos });
  // 페이지 이동과 재조회가 끼어도 같은 날짜의 같은 할 일만 잠시 강조한다.
  if (seen.todos !== todos) {
    const completed = seen.todos && todos && !happy ? justCompleted(seen.todos, todos) : undefined;
    const keep = !happy && todos?.some(todo => todo.id === seen.wink && todo.done);
    setSeen({ todos, wink: completed ?? (keep ? seen.wink : undefined) });
  }
  useEffect(() => {
    if (!seen.wink) return;
    const id = window.setTimeout(() => setSeen(current => ({ todos: current.todos })), 1450);
    return () => window.clearTimeout(id);
  }, [seen.wink]);

  if (happy) return "happy";
  if (seen.wink) return "wink";
  if (timer?.rest || timerLog?.restStartedAt) return "idle";
  if (timer && timerDate !== date) {
    const paused = preview && preview.todoId === timer.todoId ? preview.isPaused : timer.paused;
    return paused ? "idle" : "focus";
  }
  const active = (todos?.find(todo => !todo.done && todo.startedAt)
    ?? timerLog?.todos.find(todo => !todo.done && todo.startedAt));
  if (!active) return "idle";
  const paused = preview?.todoId === active.id ? preview.isPaused : active.pausedAt;
  return paused ? "idle" : "focus";
}
