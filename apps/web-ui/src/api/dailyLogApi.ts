import {
  TypedDocumentString,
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
import { requestGraphql } from "./graphqlClient";

export type DailyPage = { id: string; order: number; createdAt: string; todoCount: number; doneCount: number };

export type DailyLogTodo = {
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
        dateKey memo restAccumulatedSeconds restStartedAt ${PAGE_DETAIL}
        todos { id pageId taskId titleSnapshot content done order startedAt scheduledStartAt targetFocusMinutes pausedAt completedAt deviationSeconds resumeCount actualFocusSeconds muteReminderDateKey }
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
type CacheFields = "pages" | "revision" | "restAccumulatedSeconds";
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
