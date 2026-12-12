import type { TodoItemRecord } from "./daily-log.repository.js";

export interface DailyPageRecord {
  id: string;
  order: number;
  createdAt: Date;
}

export interface DatePageSource {
  id: string;
  createdAt: Date;
  pages?: DailyPageRecord[] | null;
  todos: TodoItemRecord[];
}

/** 레거시 날짜 문서에서 항상 같은 첫 페이지 ID를 만들기 위해 사용한다. */
export function legacyPageId(logId: string) {
  return `legacy:${logId}`;
}

/**
 * 기존 날짜의 단일 todo 배열에 페이지 소속을 보완한다. 조회나 저장 모두 같은 ID를
 * 사용하고, 비어 있는 날짜에는 자동 페이지를 만들지 않는다. 소속 참조가 유실된
 * 항목도 버리지 않고 해당 ID의 복구 페이지에 포함한다. 원본 객체는 수정하지 않는다.
 */
export function normalizeDatePages(log: DatePageSource) {
  const pages = [...(log.pages ?? [])].sort((a, b) => a.order - b.order).map((page) => ({ ...page }));
  const pageIds = new Set(pages.map((page) => page.id));
  const legacyId = legacyPageId(log.id);
  if (log.todos.some((todo) => !todo.pageId) && !pageIds.has(legacyId)) {
    pages.unshift({ id: legacyId, order: (pages[0]?.order ?? 1) - 1, createdAt: log.createdAt });
    pageIds.add(legacyId);
  }
  const recoveredPageIds: string[] = [];
  const todos = log.todos.map((todo) => {
    const pageId = todo.pageId || legacyId;
    if (!pageIds.has(pageId)) {
      pages.push({ id: pageId, order: (pages.at(-1)?.order ?? -1) + 1, createdAt: log.createdAt });
      pageIds.add(pageId);
      recoveredPageIds.push(pageId);
    }
    return { ...todo, pageId };
  });
  return { pages, todos, recoveredPageIds };
}

/** 명시적 정렬·페이지 변경 시 페이지 순서와 내부 상대 순서를 하나의 flat 순서로 반영한다. */
export function orderTodosByPages(pages: DailyPageRecord[], todos: TodoItemRecord[]) {
  const pageOrder = new Map(pages.map((page, index) => [page.id, index]));
  return [...todos]
    .sort((a, b) => (pageOrder.get(a.pageId ?? "") ?? Number.MAX_SAFE_INTEGER) -
      (pageOrder.get(b.pageId ?? "") ?? Number.MAX_SAFE_INTEGER) || a.order - b.order)
    .map((todo, order) => ({ ...todo, order }));
}

/** 전체가 완료되고 비어 있지 않은 페이지인지 파생한다. 저장된 과거 완료 이력과는 별개다. */
export function isPageComplete(todos: TodoItemRecord[], pageId: string) {
  const members = todos.filter((todo) => todo.pageId === pageId);
  return members.length > 0 && members.every((todo) => todo.done);
}

/** 실제 현재 목록과 동일한 ID 집합인지 검증한다. 다른 페이지/날짜 ID를 포함한 변경은 실패한다. */
export function assertSameIds(current: string[], proposed: string[], error: string) {
  const expected = new Set(current);
  if (current.length !== proposed.length || expected.size !== current.length ||
      new Set(proposed).size !== proposed.length || proposed.some((id) => !expected.has(id))) {
    throw new Error(error);
  }
}
