import {
  TypedDocumentString,
  StartFlowDocument,
  ControlFlowDocument,
  StopTodoFocusDocument,
  DayloExecutionDocument,
  type StartFlowInput,
  type ControlFlowInput,
  type StopTodoFocusInput,
  ApplyTodoBreakdownDocument,
  SetTodoSubtaskDoneDocument,
  SuggestTodoBreakdownDocument,
  type ApplyTodoBreakdownInput,
  type SetTodoSubtaskDoneInput,
  type SuggestTodoBreakdownInput,
  AddTodosDocument,
  CompleteTodoDocument,
  DailyLogByDateDocument,
  DailyLogDocument,
  DailyLogsByMonthDocument,
  type DailyLogsByMonthQuery,
  DailyLogsWithMemoDocument,
  DeleteTodoDocument,
  MuteTodoReminderTodayDocument,
  PauseTodoDocument,
  ReorderTodosDocument,
  ResetTodoDocument,
  ResumeTodoDocument,
  StartRestSessionDocument,
  StartTodoDocument,
  StopRestSessionDocument,
  UnmuteTodoReminderDocument,
  UpdateTodoActualFocusDocument,
  UpdateTodoScheduleDocument,
  UpdateTodoTargetFocusDocument,
  UpsertDailyLogDocument,
  type AddTodosInput,
  type MovePageTodosInput,
  type ReorderTodosInput,
  type RestSessionInput,
  type TodoActionInput,
  type UpdateTodoActualFocusInput,
  type UpdateTodoScheduleInput,
  type UpdateTodoTargetFocusInput,
  type UpsertDailyLogInput,
} from "../graphql/generated";
import { assertCurrentAuthSession, captureAuthSession } from "./authSession";
import { isBackendAvailabilityError } from "./backendConnectivity";
import { requestGraphql } from "./graphqlClient";

export type DailyPage = { id: string; order: number; createdAt: string; todoCount: number; doneCount: number };

export type DailySubtask = { id: string; title: string; done: boolean; completedAt: string | null };

export type DailyLogTodo = {
  // 이전 버전 캐시의 항목에는 추천과 하위 목록이 없을 수 있다.
  suggestBreakdown?: boolean;
  subtasks?: DailySubtask[];
  pageId?: string | null;
  id: string;
  taskId: string | null;
  titleSnapshot: string | null;
  content: string;
  done: boolean;
  order: number;
  startedAt: string | null;
  scheduledStartAt: string | null;
  targetFocusMinutes: number | null;
  pausedAt: string | null;
  completedAt: string | null;
  deviationSeconds: number;
  resumeCount: number;
  actualFocusSeconds: number | null;
  muteReminderDateKey: string | null;
};

export type DailyLogPayload = {
  revision?: number;
  pages?: DailyPage[];
  dateKey: string;
  memo: string | null;
  stoppedFocusSeconds?: number;
  restAccumulatedSeconds: number;
  restStartedAt: string | null;
  todos: DailyLogTodo[];
};

type DailyLogMemo = {
  dateKey: string;
  memo: string | null;
};

type DailyLogsWithMemoResult = {
  items: Array<{
    id: string;
    dateKey: string;
    monthKey: string;
    memo: string | null;
    todoCount: number;
    doneCount: number;
    previewTodos: string[];
  }>;
  nextCursorDateKey: string | null;
  hasNextPage: boolean;
};

const PAGE_DETAIL = "pages { id order createdAt todoCount doneCount } revision";

/** 기존 mutation 이름·인자를 유지하면서 서버의 페이지/버전 정보를 함께 받는다. */
function pageAwareDocument<TResult, TVariables>(document: TypedDocumentString<TResult, TVariables>) {
  if (document.toString().includes("pages {")) return document;
  return new TypedDocumentString<TResult, TVariables>(document.toString()
    .replace("fragment DailyLogTodoFields on TodoItem {", "fragment DailyLogTodoFields on TodoItem { pageId")
    .replace("fragment DailyLogDetailFields on DailyLog {", `fragment DailyLogDetailFields on DailyLog { ${PAGE_DETAIL}`));
}

/** 페이지 편집은 레거시 daily log와 동일한 목록·집중 정보 응답을 사용한다. */
async function pageMutation<TInput>(name: string, type: string, input: TInput) {
  const operation = name.charAt(0).toUpperCase() + name.slice(1);
  const document = new TypedDocumentString<Record<string, DailyLogPayload>, { input: TInput }>(`
    mutation ${operation}($input: ${type}!) {
      ${name}(input: $input) {
        dateKey memo stoppedFocusSeconds restAccumulatedSeconds restStartedAt ${PAGE_DETAIL}
        todos { id pageId taskId titleSnapshot content done order startedAt scheduledStartAt targetFocusMinutes pausedAt completedAt deviationSeconds resumeCount actualFocusSeconds muteReminderDateKey suggestBreakdown subtasks { id title done completedAt } }
      }
    }
  `);
  const response = await requestGraphql(document, { input });
  return response[name];
}

export const createTodoPage = (input: { dateKey: string }) => pageMutation("createTodoPage", "CreateTodoPageInput", input);
export const deleteTodoPage = (input: { dateKey: string; pageId: string }) => pageMutation("deleteTodoPage", "DeleteTodoPageInput", input);
export const reorderTodoPages = (input: { dateKey: string; pageIds: string[] }) => pageMutation("reorderTodoPages", "ReorderTodoPagesInput", input);
export const movePageTodos = (input: MovePageTodosInput) => pageMutation("movePageTodos", "MovePageTodosInput", input);
export const reorderPageTodos = (input: { dateKey: string; pageId: string; todoIds: string[] }) => pageMutation("reorderPageTodos", "ReorderPageTodosInput", input);
export const addTodoToPage = (input: { dateKey: string; pageId?: string; content: string }) => pageMutation("addTodoToPage", "AddTodoToPageInput", input);
export const updateTodoContent = (input: { dateKey: string; todoId: string; content: string }) => pageMutation("updateTodoContent", "UpdateTodoContentInput", input);

export async function fetchPageCompletionActivity(fromDateKey: string, toDateKey: string) {
  const document = new TypedDocumentString<{pageCompletionActivity: {dateKey: string; completedPageCount: number}[];pageCompletionTotal: number}, {fromDateKey: string; toDateKey: string}>(`query PageCompletionActivity($fromDateKey: String!, $toDateKey: String!) { pageCompletionActivity(fromDateKey:$fromDateKey, toDateKey:$toDateKey) { dateKey completedPageCount } pageCompletionTotal(fromDateKey:$fromDateKey,toDateKey:$toDateKey) }`);
  const result = await requestGraphql(document, { fromDateKey, toDateKey });
  return { days: result.pageCompletionActivity, total: result.pageCompletionTotal };
}

// 이전 앱의 월 캐시와 메모만 저장한 날짜에는 페이지·타이머 필드가 없을 수 있다.
type MonthRow = DailyLogsByMonthQuery["dailyLogsByMonth"][number];
type CacheFields = "stoppedFocusSeconds" | "pages" | "revision" | "restAccumulatedSeconds";
type MonthlyLog = Omit<MonthRow, CacheFields> & Partial<Pick<MonthRow, CacheFields>>;

export async function fetchDailyLogsByMonth(monthKey: string): Promise<MonthlyLog[]> {
  const data = await requestGraphql(DailyLogsByMonthDocument, { monthKey });
  return data.dailyLogsByMonth;
}

export type FetchDailyLogsWithMemoInput = {
  limit?: number;
  cursorDateKey?: string | null;
  monthKey?: string | null;
  search?: string | null;
  sortOrder?: "asc" | "desc";
};

export async function fetchDailyLogsWithMemo(input: FetchDailyLogsWithMemoInput = {}) {
  const data = await requestGraphql(DailyLogsWithMemoDocument, {
    limit: input.limit ?? 30,
    cursorDateKey: input.cursorDateKey ?? null,
    monthKey: input.monthKey ?? null,
    search: input.search ?? null,
    sortOrder: input.sortOrder ?? "desc",
  });

  return (data.dailyLogsWithMemo ?? {
    items: [],
    nextCursorDateKey: null,
    hasNextPage: false,
  }) as DailyLogsWithMemoResult;
}

export async function fetchDailyLogMemo(dateKey: string) {
  const data = await requestGraphql(DailyLogDocument, { dateKey });
  return (data.dailyLog ?? null) as DailyLogMemo | null;
}

export async function upsertDailyLogMemo(input: UpsertDailyLogInput & { memo: string }) {
  const data = await requestGraphql(UpsertDailyLogDocument, { input });
  return data.upsertDailyLog as DailyLogMemo;
}

export async function fetchDailyLogByDate(dateKey: string) {
  const data = await requestGraphql(pageAwareDocument(DailyLogByDateDocument), { dateKey });
  return (data.dailyLog ?? null) as DailyLogPayload | null;
}

export async function addTodosToDailyLog(input: AddTodosInput) {
  const data = await requestGraphql(pageAwareDocument(AddTodosDocument), { input });
  return data.addTodos as DailyLogPayload;
}

export async function deleteTodoFromDailyLog(input: TodoActionInput) {
  const data = await requestGraphql(pageAwareDocument(DeleteTodoDocument), { input });
  return data.deleteTodo as DailyLogPayload;
}

export async function startTodoFromDailyLog(input: TodoActionInput) {
  const data = await requestGraphql(pageAwareDocument(StartTodoDocument), { input });
  return data.startTodo as DailyLogPayload;
}

export async function pauseTodoFromDailyLog(input: TodoActionInput) {
  const data = await requestGraphql(pageAwareDocument(PauseTodoDocument), { input });
  return data.pauseTodo as DailyLogPayload;
}

export async function resumeTodoFromDailyLog(input: TodoActionInput) {
  const data = await requestGraphql(pageAwareDocument(ResumeTodoDocument), { input });
  return data.resumeTodo as DailyLogPayload;
}

export async function completeTodoFromDailyLog(input: TodoActionInput) {
  const data = await requestGraphql(pageAwareDocument(CompleteTodoDocument), { input });
  return data.completeTodo as DailyLogPayload;
}

export async function resetTodoFromDailyLog(input: TodoActionInput) {
  const data = await requestGraphql(pageAwareDocument(ResetTodoDocument), { input });
  return data.resetTodo as DailyLogPayload;
}

export async function reorderTodosFromDailyLog(input: ReorderTodosInput) {
  const data = await requestGraphql(pageAwareDocument(ReorderTodosDocument), { input });
  return data.reorderTodos as DailyLogPayload;
}

export async function updateTodoActualFocusFromDailyLog(input: UpdateTodoActualFocusInput) {
  const data = await requestGraphql(pageAwareDocument(UpdateTodoActualFocusDocument), { input });
  return data.updateTodoActualFocus as DailyLogPayload;
}

export async function updateTodoScheduleFromDailyLog(input: UpdateTodoScheduleInput) {
  const data = await requestGraphql(pageAwareDocument(UpdateTodoScheduleDocument), { input });
  return data.updateTodoSchedule as DailyLogPayload;
}

export async function updateTodoTargetFocusFromDailyLog(input: UpdateTodoTargetFocusInput) {
  const data = await requestGraphql(pageAwareDocument(UpdateTodoTargetFocusDocument), { input });
  return data.updateTodoTargetFocus as DailyLogPayload;
}

export async function muteTodoReminderTodayFromDailyLog(input: TodoActionInput) {
  const data = await requestGraphql(pageAwareDocument(MuteTodoReminderTodayDocument), { input });
  return data.muteTodoReminderToday as DailyLogPayload;
}

export async function unmuteTodoReminderFromDailyLog(input: TodoActionInput) {
  const data = await requestGraphql(pageAwareDocument(UnmuteTodoReminderDocument), { input });
  return data.unmuteTodoReminder as DailyLogPayload;
}

export async function startRestSession(input: RestSessionInput) {
  const data = await requestGraphql(pageAwareDocument(StartRestSessionDocument), { input });
  return data.startRestSession as DailyLogPayload;
}

export async function stopRestSession(input: RestSessionInput) {
  const data = await requestGraphql(pageAwareDocument(StopRestSessionDocument), { input });
  return data.stopRestSession as DailyLogPayload;
}

/** 서버가 확인한 상위 제목으로 제안만 요청한다. 취소할 때 응답 대기를 중단한다. */
export async function suggestTodoBreakdown(input: SuggestTodoBreakdownInput, signal: AbortSignal) {
  const data = await requestGraphql(SuggestTodoBreakdownDocument, { input }, { signal });
  return data.suggestTodoBreakdown;
}

/** 저장 요청만 통신 오류 때 같은 요청 ID로 한 번 더 확인한다. 계정 변경 후 재전송은 금지한다. */
async function saveWithRequestId<T>(operation: (signal: AbortSignal) => Promise<T>) {
  // 응답이 없는 연결에서도 시트를 계속 잠그지 않도록 각 저장 시도의 대기를 제한한다.
  async function send() {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12000);
    try {
      return await operation(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) throw new Error("Save timeout");
      throw error;
    } finally {
      window.clearTimeout(timer);
    }
  }
  const session = captureAuthSession();
  try {
    return await send();
  } catch (error) {
    if (!isBackendAvailabilityError(error) || (error instanceof Error && error.name === "AbortError")) throw error;
    assertCurrentAuthSession(session);
    return send();
  }
}

/** 검토한 제목을 기존 하위 목록에 추가하고 페이지·revision을 포함한 날짜 기록을 받는다. */
export async function applyTodoBreakdown(input: ApplyTodoBreakdownInput): Promise<DailyLogPayload> {
  return saveWithRequestId(async signal => {
    const data = await requestGraphql(pageAwareDocument(ApplyTodoBreakdownDocument), { input }, { signal });
    return data.applyTodoBreakdown as DailyLogPayload;
  });
}

/** 상위 완료와 별개로 지정한 하위 UUID의 체크 상태만 저장한다. */
export async function setTodoSubtaskDone(input: SetTodoSubtaskDoneInput): Promise<DailyLogPayload> {
  return saveWithRequestId(async signal => {
    const data = await requestGraphql(pageAwareDocument(SetTodoSubtaskDoneDocument), { input }, { signal });
    return data.setTodoSubtaskDone as DailyLogPayload;
  });
}


/** 화면에서 선택한 날짜에 관계없이 로그인한 계정의 페이지 실행과 타이머 대상을 조회한다. */
export function fetchDayloExecution(signal: AbortSignal) {
  return requestGraphql(DayloExecutionDocument, {}, { signal });
}

/** 요청한 페이지의 미완료 순서는 서버가 확정한다. */
export function startFlow(input: StartFlowInput) {
  return saveWithRequestId(async signal => (await requestGraphql(StartFlowDocument, { input }, { signal })).startFlow);
}

/** 같은 실행 버전의 현재 항목만 전환하고 원래 날짜의 전체 로그와 갱신된 실행 상태를 받는다. */
export function controlFlow(input: ControlFlowInput) {
  return saveWithRequestId(async signal => {
    const { controlFlow: result } = await requestGraphql(pageAwareDocument(ControlFlowDocument), { input }, { signal });
    return { ...result, dailyLog: result.dailyLog as DailyLogPayload };
  });
}

/** 할 일은 미완료로 유지하면서 현재 집중 시간만 날짜에 확정한다. */
export function stopTodoFocus(input: StopTodoFocusInput) {
  return saveWithRequestId(async signal => {
    const data = await requestGraphql(pageAwareDocument(StopTodoFocusDocument), { input }, { signal });
    return data.stopTodoFocus as DailyLogPayload;
  });
}
