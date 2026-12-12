import type { DailyLogPayload } from "../../api/dailyLogApi";

export const VIRTUAL_PAGE_ID = "daylo-virtual-page";

/** 저장된 페이지 순서와 할 일 소속을 읽는다. 빈 날짜에서는 첫 할 일을 작성할 가상 면만 생성한다. */
export function projectDayloPages(log: DailyLogPayload | null | undefined) {
  const todos = [...(log?.todos ?? [])].sort((a, b) => a.order - b.order);
  const pages = [...(log?.pages ?? [])].sort((a, b) => a.order - b.order);
  if (!pages.length) {
    return [{ id: VIRTUAL_PAGE_ID, todoIds: todos.map((todo) => todo.id) }];
  }
  return pages.map((page, index) => ({
    id: page.id,
    todoIds: todos.filter((todo) => todo.pageId === page.id || (index === 0 && !todo.pageId)).map((todo) => todo.id),
  }));
}

/** 마지막 완료 뒤에는 다음 미완료 면을 찾고 뒤에 없으면 앞의 미완료 면을 찾는다. */
export function nextIncompletePage(log: DailyLogPayload, currentPageId: string) {
  const pages = projectDayloPages(log);
  const index = pages.findIndex((page) => page.id === currentPageId);
  if (index < 0) return null;
  const done = new Set(log.todos.filter((todo) => todo.done).map((todo) => todo.id));
  if (!pages[index].todoIds.length || pages[index].todoIds.some((id) => !done.has(id))) return null;
  return [...pages.slice(index + 1), ...pages.slice(0, index)].find((page) => page.todoIds.some((id) => !done.has(id)))?.id ?? null;
}

/** URL에 지정된 명시 페이지 또는 예전 Native 알림의 todoId가 실제 소속하는 페이지를 찾는다. */
export function resolveDayloPage(log: DailyLogPayload | null | undefined, search: string) {
  const pages = projectDayloPages(log);
  const params = new URLSearchParams(search);
  const explicit = params.get("page");
  const byTodo = pages.find(page => page.todoIds.includes(params.get("todoId") ?? ""));
  const requestedId = pages.find(page => page.id === explicit)?.id ?? byTodo?.id;
  const index = Math.max(0, pages.findIndex(page => page.id === requestedId));
  return { pages, index, page: pages[index] };
}
