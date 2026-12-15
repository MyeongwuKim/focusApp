import { afterEach, describe, expect, it, vi } from "vitest";
import { DailyLogService } from "./daily-log.service.js";
import type { DailyLogRepository, TodoItemRecord } from "./daily-log.repository.js";
import { normalizeDatePages } from "./daily-log.pages.js";

function createTodo(overrides: Partial<TodoItemRecord> = {}): TodoItemRecord {
  return {
    id: "todo-1",
    content: "할 일",
    done: false,
    order: 0,
    createdAt: new Date("2026-04-29T00:00:00.000Z"),
    startedAt: null,
    scheduledStartAt: null,
    pausedAt: null,
    completedAt: null,
    deviationSeconds: 0,
    resumeCount: 0,
    actualFocusSeconds: null,
    ...overrides,
  };
}

function createLog(todos: TodoItemRecord[], overrides: Record<string, unknown> = {}) {
  return {
    id: "legacy-log-1",
    createdAt: new Date("2026-04-29T00:00:00.000Z"),
    userId: "user-1",
    dateKey: "2026-04-29",
    monthKey: "2026-04",
    memo: null,
    todos,
    todoCount: todos.length,
    doneCount: todos.filter((todo) => todo.done).length,
    previewTodos: todos.map((todo) => todo.content).slice(0, 3),
    restStartedAt: null,
    restAccumulatedSeconds: 0,
    ...overrides,
  };
}

function createService() {
  const repository = {
    findByDate: vi.fn(),
    replaceTodos: vi.fn(),
    upsertDailyLog: vi.fn(),
    findTasksByIds: vi.fn(),
    updateTaskLastUsedAt: vi.fn(),
    startRestSession: vi.fn(),
    stopRestSession: vi.fn(),
  };
  const service = new DailyLogService(repository as unknown as DailyLogRepository);
  return { service, repository };
}

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("DailyLogService", () => {
  it("startTodo 호출 시 대상 todo를 진행 중 상태로 변경한다", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-29T10:00:00.000Z"));

    const { service, repository } = createService();
    const log = createLog([createTodo()]);
    repository.findByDate.mockResolvedValue(log);
    repository.replaceTodos.mockImplementation(async (_userId, _dateKey, todos) => createLog(todos));

    await service.startTodo({ userId: "user-1", dateKey: "2026-04-29", todoId: "todo-1" });

    expect(repository.replaceTodos).toHaveBeenCalledTimes(1);
    const [, , nextTodos] = repository.replaceTodos.mock.calls[0] as [string, string, TodoItemRecord[]];
    expect(nextTodos[0]).toMatchObject({
      id: "todo-1",
      done: false,
      pausedAt: null,
      completedAt: null,
      scheduledStartAt: null,
    });
    expect(nextTodos[0].startedAt?.toISOString()).toBe("2026-04-29T10:00:00.000Z");
  });

  it("다른 todo가 이미 진행 중이면 startTodo에서 에러를 반환한다", async () => {
    const { service, repository } = createService();
    repository.findByDate.mockResolvedValue(
      createLog([
        createTodo({ id: "todo-1" }),
        createTodo({
          id: "todo-2",
          startedAt: new Date("2026-04-29T09:00:00.000Z"),
          pausedAt: null,
          done: false,
        }),
      ])
    );

    await expect(
      service.startTodo({ userId: "user-1", dateKey: "2026-04-29", todoId: "todo-1" })
    ).rejects.toThrow("ANOTHER_TODO_ALREADY_IN_PROGRESS");
    expect(repository.replaceTodos).not.toHaveBeenCalled();
  });

  it("미래 날짜의 todo는 시작할 수 없다", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-29T10:00:00.000Z"));

    const { service, repository } = createService();

    await expect(
      service.startTodo({ userId: "user-1", dateKey: "2026-04-30", todoId: "todo-1" })
    ).rejects.toThrow("FUTURE_TODO_CANNOT_START");
    expect(repository.findByDate).not.toHaveBeenCalled();
    expect(repository.replaceTodos).not.toHaveBeenCalled();
  });

  it("이미 일시정지된 todo는 pauseTodo 호출 시 원본 로그를 반환한다", async () => {
    const { service, repository } = createService();
    const log = createLog([
      createTodo({
        id: "todo-1",
        startedAt: new Date("2026-04-29T09:00:00.000Z"),
        pausedAt: new Date("2026-04-29T09:10:00.000Z"),
      }),
    ]);
    repository.findByDate.mockResolvedValue(log);

    const result = await service.pauseTodo({ userId: "user-1", dateKey: "2026-04-29", todoId: "todo-1" });

    expect(result).toBe(log);
    expect(repository.replaceTodos).not.toHaveBeenCalled();
  });

  it("오늘 날짜의 과거 시각 예약은 updateTodoSchedule에서 거부한다", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-04-29T10:00:00.000Z");
    vi.setSystemTime(now);

    const { service, repository } = createService();
    repository.findByDate.mockResolvedValue(createLog([createTodo({ id: "todo-1" })]));

    const todayDateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
      now.getDate()
    ).padStart(2, "0")}`;

    await expect(
      service.updateTodoSchedule({
        userId: "user-1",
        dateKey: todayDateKey,
        todoId: "todo-1",
        scheduledStartAt: "2026-04-29T09:59:59.000Z",
      })
    ).rejects.toThrow("SCHEDULE_MUST_BE_FUTURE_FOR_TODAY");
    expect(repository.replaceTodos).not.toHaveBeenCalled();
  });

  it("completeTodo 호출 시 실제 집중 시간과 완료 시각을 반영한다", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-29T10:10:00.000Z"));

    const { service, repository } = createService();
    repository.findByDate.mockResolvedValue(
      createLog([
        createTodo({
          id: "todo-1",
          startedAt: new Date("2026-04-29T10:00:00.000Z"),
          pausedAt: new Date("2026-04-29T10:09:30.000Z"),
          deviationSeconds: 60,
        }),
      ])
    );
    repository.replaceTodos.mockImplementation(async (_userId, _dateKey, todos) => createLog(todos));

    await service.completeTodo({ userId: "user-1", dateKey: "2026-04-29", todoId: "todo-1" });

    const [, , nextTodos] = repository.replaceTodos.mock.calls[0] as [string, string, TodoItemRecord[]];
    expect(nextTodos[0]).toMatchObject({
      id: "todo-1",
      done: true,
      pausedAt: null,
      deviationSeconds: 90,
      actualFocusSeconds: 510,
    });
    expect(nextTodos[0].completedAt?.toISOString()).toBe("2026-04-29T10:10:00.000Z");
  });

  it("resumeTodo 호출 시 paused 구간을 deviationSeconds에 누적한다", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-29T10:10:00.000Z"));

    const { service, repository } = createService();
    repository.findByDate.mockResolvedValue(
      createLog([
        createTodo({
          id: "todo-1",
          startedAt: new Date("2026-04-29T10:00:00.000Z"),
          pausedAt: new Date("2026-04-29T10:09:30.000Z"),
          deviationSeconds: 60,
        }),
      ])
    );
    repository.replaceTodos.mockImplementation(async (_userId, _dateKey, todos) => createLog(todos));

    await service.resumeTodo({ userId: "user-1", dateKey: "2026-04-29", todoId: "todo-1" });

    const [, , nextTodos] = repository.replaceTodos.mock.calls[0] as [string, string, TodoItemRecord[]];
    expect(nextTodos[0]).toMatchObject({
      id: "todo-1",
      pausedAt: null,
      scheduledStartAt: null,
      deviationSeconds: 90,
    });
  });

  it("미래 날짜의 todo는 재개할 수 없다", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-29T10:00:00.000Z"));

    const { service, repository } = createService();

    await expect(
      service.resumeTodo({ userId: "user-1", dateKey: "2026-04-30", todoId: "todo-1" })
    ).rejects.toThrow("FUTURE_TODO_CANNOT_START");
    expect(repository.findByDate).not.toHaveBeenCalled();
    expect(repository.replaceTodos).not.toHaveBeenCalled();
  });

  it("reorderTodos 호출 시 유효하지 않은 todoIds를 거부한다", async () => {
    const { service, repository } = createService();
    repository.findByDate.mockResolvedValue(
      createLog([createTodo({ id: "todo-1", order: 0 }), createTodo({ id: "todo-2", order: 1 })])
    );

    await expect(
      service.reorderTodos({
        userId: "user-1",
        dateKey: "2026-04-29",
        todoIds: ["todo-1", "todo-1"],
      })
    ).rejects.toThrow("INVALID_TODO_ORDER_IDS");
    expect(repository.replaceTodos).not.toHaveBeenCalled();
  });

  it("updateTodoActualFocusSeconds 호출 시 완료되지 않은 todo를 거부한다", async () => {
    const { service, repository } = createService();
    repository.findByDate.mockResolvedValue(
      createLog([
        createTodo({
          id: "todo-1",
          done: false,
          startedAt: new Date("2026-04-29T10:00:00.000Z"),
        }),
      ])
    );

    await expect(
      service.updateTodoActualFocusSeconds({
        userId: "user-1",
        dateKey: "2026-04-29",
        todoId: "todo-1",
        actualFocusSeconds: 120,
      })
    ).rejects.toThrow("TODO_NOT_DONE");
    expect(repository.replaceTodos).not.toHaveBeenCalled();
  });

  it("updateTodoActualFocusSeconds 호출 시 음수 입력을 0으로 보정한다", async () => {
    const { service, repository } = createService();
    repository.findByDate.mockResolvedValue(
      createLog([
        createTodo({
          id: "todo-1",
          done: true,
          startedAt: new Date("2026-04-29T10:00:00.000Z"),
          completedAt: new Date("2026-04-29T10:05:00.000Z"),
          deviationSeconds: 20,
          actualFocusSeconds: 300,
        }),
      ])
    );
    repository.replaceTodos.mockImplementation(async (_userId, _dateKey, todos) => createLog(todos));

    await service.updateTodoActualFocusSeconds({
      userId: "user-1",
      dateKey: "2026-04-29",
      todoId: "todo-1",
      actualFocusSeconds: -15,
    });

    const [, , nextTodos] = repository.replaceTodos.mock.calls[0] as [string, string, TodoItemRecord[]];
    expect(nextTodos[0].actualFocusSeconds).toBe(0);
    expect(nextTodos[0].completedAt?.toISOString()).toBe("2026-04-29T10:00:20.000Z");
  });

  it("addTodos 호출 시 taskId 및 content 중복 항목을 제외한다", async () => {
    const { service, repository } = createService();
    repository.upsertDailyLog.mockResolvedValue(
      createLog([
        createTodo({ id: "todo-existing-task", taskId: "task-1", content: "기존 task" }),
        createTodo({ id: "todo-existing-content", taskId: null, content: "중복 콘텐츠", order: 1 }),
      ])
    );
    repository.findTasksByIds.mockResolvedValue([
      { id: "task-1", title: "기존 task" },
      { id: "task-2", title: "새 task" },
    ]);
    repository.replaceTodos.mockImplementation(async (_userId, _dateKey, todos) => createLog(todos));
    repository.updateTaskLastUsedAt.mockResolvedValue(undefined);

    await service.addTodos({
      userId: "user-1",
      dateKey: "2026-04-29",
      items: [
        { content: "추가-1", taskId: "task-1" },
        { content: "중복 콘텐츠", taskId: null },
        { content: "추가-2", taskId: "task-2" },
        { content: "새 텍스트", taskId: null },
        { content: "   ", taskId: null },
      ],
    });

    const [, , nextTodos] = repository.replaceTodos.mock.calls[0] as [string, string, TodoItemRecord[]];
    expect(nextTodos).toHaveLength(4);
    expect(nextTodos.map((todo) => todo.content)).toEqual(["기존 task", "중복 콘텐츠", "추가-2", "새 텍스트"]);
    expect(repository.updateTaskLastUsedAt).toHaveBeenCalledTimes(1);
    expect(repository.updateTaskLastUsedAt).toHaveBeenCalledWith(
      "user-1",
      "task-2",
      expect.any(Date)
    );
  });

  it("startRestSession 호출 시 이미 휴식 중이면 변경 없이 반환한다", async () => {
    const { service, repository } = createService();
    const restLog = createLog([], { restStartedAt: new Date("2026-04-29T10:00:00.000Z") });
    repository.upsertDailyLog.mockResolvedValue(restLog);

    const result = await service.startRestSession({
      userId: "user-1",
      dateKey: "2026-04-29",
    });

    expect(result).toBe(restLog);
    expect(repository.startRestSession).not.toHaveBeenCalled();
  });

  it("stopRestSession 호출 시 경과 시간을 누적 반영한다", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-29T10:03:30.000Z"));

    const { service, repository } = createService();
    repository.upsertDailyLog.mockResolvedValue(
      createLog([], {
        restStartedAt: new Date("2026-04-29T10:00:00.000Z"),
        restAccumulatedSeconds: 120,
      })
    );
    repository.stopRestSession.mockResolvedValue(createLog([], { restStartedAt: null, restAccumulatedSeconds: 330 }));

    await service.stopRestSession({
      userId: "user-1",
      dateKey: "2026-04-29",
    });

    expect(repository.stopRestSession).toHaveBeenCalledWith("user-1", "2026-04-29", 330, expect.objectContaining({ restAccumulatedSeconds: 120 }));
  });

  it("legacy todo를 원래 ID, 집중 및 메모 상태가 동일한 첫 페이지로 투영한다", () => {
    const completed = createTodo({
      id: "legacy-todo",
      order: 17,
      taskId: "linked-task",
      done: true,
      resumeCount: 2,
      actualFocusSeconds: 240,
      completedAt: new Date("2026-04-29T10:00:00.000Z")
    });
    const log = createLog([completed], { memo: "old memo", revision: null });
    const result = normalizeDatePages(log);
    expect(result.pages).toEqual([{ id: "legacy:legacy-log-1", order: 0, createdAt: log.createdAt }]);
    expect(result.todos).toEqual([{ ...completed, pageId: "legacy:legacy-log-1" }]);
    expect(log.memo).toBe("old memo");
    expect(completed.pageId).toBeUndefined();
    expect(normalizeDatePages(log)).toEqual(result);
    expect(normalizeDatePages(createLog([])).pages).toEqual([]);
  });

  it("직접 추가는 빈 날짜에 첫 페이지를 만들고 선택 페이지가 존재하면 그곳에만 추가한다", async () => {
    const { service, repository } = createService();
    const first = createLog([]);
    repository.upsertDailyLog.mockResolvedValue(first);
    repository.replaceTodos.mockImplementation(async (_userId, _dateKey, todos, _snapshot, pages) =>
      createLog(todos, { pages })
    );
    const emptyResult = await service.addTodoToPage({ userId: "user-1", dateKey: "2026-04-29", content: " 첫 항목 " });
    expect(emptyResult.todos[0]).toMatchObject({ content: "첫 항목", pageId: emptyResult.pages[0].id });
    expect(emptyResult.pages).toHaveLength(1);

    const pages = [
      { id: "page-1", order: 0, createdAt: first.createdAt },
      { id: "page-2", order: 1, createdAt: first.createdAt }
    ];
    repository.findByDate.mockResolvedValue(createLog([createTodo({ pageId: "page-1" })], { pages }));
    const result = await service.addTodoToPage({ userId: "user-1", dateKey: "2026-04-29", pageId: "page-2", content: "둘째 페이지" });
    expect(result.todos.map((todo) => [todo.content, todo.pageId])).toEqual([["할 일", "page-1"], ["둘째 페이지", "page-2"]]);
    expect(result.pages).toEqual(pages);
  });

  it("페이지 소속이 다른 항목은 페이지 정렬에 사용할 수 없고 집중 중 페이지는 삭제할 수 없다", async () => {
    const { service, repository } = createService();
    const pages = [
      { id: "first", order: 0, createdAt: new Date() },
      { id: "second", order: 1, createdAt: new Date() }
    ];
    repository.findByDate.mockResolvedValue(createLog([
      createTodo({ pageId: "first", startedAt: new Date(), pausedAt: new Date() }),
      createTodo({ id: "todo-2", pageId: "second", order: 1 })
    ], { pages }));
    await expect(service.reorderPageTodos({ userId: "user-1", dateKey: "2026-04-29", pageId: "first", todoIds: ["todo-2"] }))
      .rejects.toThrow("INVALID_TODO_ORDER_IDS");
    await expect(service.deleteTodoPage({ userId: "user-1", dateKey: "2026-04-29", pageId: "first" }))
      .rejects.toThrow("PAGE_HAS_ACTIVE_TODO");
    expect(repository.replaceTodos).not.toHaveBeenCalled();
  });

  it("legacy flat reorder는 페이지 간 소속을 바꾸지 않고 각 페이지 안의 상대 순서를 변경한다", async () => {
    const { service, repository } = createService();
    const pages = [
      { id: "first", order: 0, createdAt: new Date() },
      { id: "second", order: 1, createdAt: new Date() },
    ];
    repository.findByDate.mockResolvedValue(createLog([
      createTodo({ pageId: "first", id: "a", order: 0 }),
      createTodo({ pageId: "first", id: "b", order: 1 }),
      createTodo({ pageId: "second", id: "c", order: 2 }),
    ], { pages }));
    repository.replaceTodos.mockImplementation(async (_userId, _dateKey, todos, _snapshot, nextPages) =>
      createLog(todos, { pages: nextPages })
    );
    const result = await service.reorderTodos({ userId: "user-1", dateKey: "2026-04-29", todoIds: ["c", "b", "a"] });
    expect(result.todos.map((todo) => [todo.id, todo.pageId, todo.order])).toEqual([
      ["b", "first", 0], ["a", "first", 1], ["c", "second", 2]
    ]);
    expect(result.pages).toEqual(pages);
  });

  it("revision 충돌에서 최신 목록으로 작업을 재계산하므로 다른 기기에서 추가한 항목이 사라지지 않는다", async () => {
    const { service, repository } = createService();
    const before = createLog([createTodo()], { revision: 1 });
    const added = createTodo({ id: "concurrent", order: 1, content: "새 기기 추가" });
    const subtasks = [{ id: "child", title: "자료 확인", done: true, completedAt: new Date() }];
    const concurrent = createLog([createTodo({ suggestBreakdown: true, subtasks, startedAt: new Date("2026-04-29T08:00:00Z") }), added], { revision: 2 });
    repository.findByDate.mockResolvedValueOnce(before).mockResolvedValueOnce(concurrent);
    repository.replaceTodos
      .mockRejectedValueOnce(new Error("DAILY_LOG_CONFLICT"))
      .mockImplementationOnce(async (_userId, _dateKey, todos) => createLog(todos, { revision: 3 }));
    const result = await service.updateTodoContent({ userId: "user-1", dateKey: "2026-04-29", todoId: "todo-1", content: "수정 제목" });
    expect(repository.findByDate).toHaveBeenCalledTimes(2);
    expect(repository.replaceTodos.mock.calls[1][3]).toBe(concurrent);
    expect(result.todos).toEqual([
      expect.objectContaining({ id: "todo-1", content: "수정 제목", suggestBreakdown: false, subtasks, startedAt: new Date("2026-04-29T08:00:00Z") }),
      added
    ]);
  });

  it("실제 마지막 할 일을 완료한 경우 한 번만 페이지 완료 사건을 저장하고 반복 요청은 건너뛴다", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-29T10:00:00Z"));
    const { service, repository } = createService();
    let current = createLog([createTodo()]);
    repository.findByDate.mockImplementation(async () => current);
    repository.replaceTodos.mockImplementation(async (_userId, _dateKey, todos, _snapshot, pages) => {
      current = createLog(todos, { pages });
      return current;
    });
    await service.completeTodo({ userId: "user-1", dateKey: "2026-04-29", todoId: "todo-1" });
    await service.completeTodo({ userId: "user-1", dateKey: "2026-04-29", todoId: "todo-1" });
    expect(repository.replaceTodos).toHaveBeenCalledTimes(1);
    expect(repository.replaceTodos.mock.calls[0][5]).toEqual({ pageId: "legacy:legacy-log-1", occurredAt: new Date("2026-04-29T10:00:00Z"), occurrenceDateKey: "2026-04-29" });
  });

});

describe("DailyLogService.movePageTodos", () => {
  const input = {
    userId: "user-1", dateKey: "2026-04-29", expectedRevision: 7,
    sourcePageId: "first", targetPageId: "second", todoIds: ["c", "a"],
  };
  const pages = ["first", "second", "third"].map((id, order) => ({ id, order, createdAt: new Date() }));
  const todos = [
    createTodo({ id: "a", pageId: "first", order: 0, startedAt: new Date(), pausedAt: new Date(), resumeCount: 3 }),
    createTodo({ id: "b", pageId: "first", order: 1 }),
    createTodo({ id: "c", pageId: "first", order: 2, done: true, completedAt: new Date(), actualFocusSeconds: 90, muteReminderDateKey: input.dateKey }),
    createTodo({ id: "d", pageId: "second", order: 3 }),
    createTodo({ id: "e", pageId: "second", order: 4 }),
    createTodo({ id: "f", pageId: "third", order: 5 }),
  ];
  const log = createLog(todos, { pages, revision: 7 });
  function setup() {
    const { service, repository } = createService();
    repository.findByDate.mockResolvedValue(log);
    repository.replaceTodos.mockImplementation(async (_userId, _dateKey, next, snapshot, nextPages) =>
      createLog(next, { pages: nextPages, revision: (snapshot.revision ?? 0) + 1 })
    );
    return { service, repository };
  }

  it("비연속 선택도 원래 순서와 필드를 유지해 대상 위치에 한 번에 저장한다", async () => {
    const { service, repository } = setup();
    const result = await service.movePageTodos({ ...input, beforeTodoId: "e" });
    expect(repository.findByDate).toHaveBeenCalledWith(input.userId, input.dateKey);
    expect(repository.replaceTodos).toHaveBeenCalledTimes(1);
    expect(repository.replaceTodos).toHaveBeenCalledWith(input.userId, input.dateKey, result.todos, log, pages);
    expect(result.todos).toEqual([
      { ...todos[1], order: 0 }, { ...todos[3], order: 1 }, { ...todos[0], pageId: "second", order: 2 },
      { ...todos[2], pageId: "second", order: 3 }, todos[4], todos[5],
    ]);
  });

  it("새 페이지를 한 번에 만들고 실행 취소 시 비연속 항목을 원래 위치로 되돌린다", async () => {
    const { service, repository } = setup();
    const moved = await service.movePageTodos({ ...input, targetPageId: null });
    const created = moved.pages.at(-1)!;
    expect(moved.pages).toHaveLength(4);
    expect(created).toMatchObject({ order: 3, createdAt: expect.any(Date) });
    expect(moved.todos.filter(todo => todo.pageId === created.id).map(todo => todo.id)).toEqual(["a", "c"]);
    repository.findByDate.mockResolvedValue(moved);
    const restored = await service.movePageTodos({
      ...input, sourcePageId: created.id, targetPageId: "first", targetOrderIds: ["a", "b", "c"],
      expectedRevision: 8, removeEmptySource: true,
    });
    expect(restored.pages).toEqual(pages);
    expect(restored.todos).toEqual(todos);
    expect(repository.replaceTodos).toHaveBeenCalledTimes(2);
  });

  it("전체를 이동해도 출발 페이지는 유지하고 목적지 맨 뒤에 추가한다", async () => {
    const { service } = setup();
    const moved = await service.movePageTodos({ ...input, todoIds: ["c", "b", "a"] });
    expect(moved.pages).toEqual(pages);
    expect(moved.todos.map(todo => todo.id)).toEqual(["d", "e", "a", "b", "c", "f"]);
    expect(moved.todos.some(todo => todo.pageId === "first")).toBe(false);
  });

  it.each([
    { expectedRevision: 6 }, { sourcePageId: "missing" }, { targetPageId: "missing" },
    { targetPageId: "first" }, { beforeTodoId: "a" }, { beforeTodoId: "f" },
    { todoIds: [] }, { todoIds: ["a", "a"] }, { todoIds: ["d"] }, { todoIds: ["unknown"] },
    { targetOrderIds: ["d", "e", "a", "a"] }, { targetOrderIds: ["d", "e", "a", "f"] },
    { beforeTodoId: "e", targetOrderIds: ["d", "e", "a", "c"] },
    { removeEmptySource: true, targetOrderIds: ["d", "e", "a", "c"] },
  ])("오래되거나 잘못된 이동은 변경하지 않는다 %j", async overrides => {
    const { service, repository } = setup();
    await expect(service.movePageTodos({ ...input, ...overrides })).rejects.toThrow(/DAILY_LOG_CONFLICT|INVALID_PAGE_MOVE|PAGE_NOT_FOUND/);
    expect(repository.replaceTodos).not.toHaveBeenCalled();
  });

  it("legacy 첫 페이지의 null 버전은 0으로 검증하고 동일한 ID로 유지한다", async () => {
    const { service, repository } = setup();
    repository.findByDate.mockResolvedValue(createLog([createTodo()], { revision: null }));
    const moved = await service.movePageTodos({
      ...input, sourcePageId: "legacy:legacy-log-1", targetPageId: null, todoIds: ["todo-1"], expectedRevision: 0,
    });
    expect(moved.pages[0].id).toBe("legacy:legacy-log-1");
    expect(moved.todos[0]).toEqual(createTodo({ pageId: moved.pages[1].id }));
  });
});

describe("홈 위젯 완료", () => {
  const task = { userId: "user-1", dateKey: "2026-04-29", todoId: "todo-1" };
  const widget = { pageId: "legacy:legacy-log-1", expectedRevision: 0 };

  it("서울 자정 경계를 넘은 어제 위젯은 완료하지 않는다", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-29T15:00:00Z"));
    const { service, repository } = createService();
    repository.findByDate.mockResolvedValue(createLog([createTodo()]));
    await expect(service.completeTodo(task, widget)).rejects.toThrow("STALE_WIDGET");
    expect(repository.replaceTodos).not.toHaveBeenCalled();
  });

  it.each([
    { ...widget, pageId: "moved" },
    { ...widget, expectedRevision: 1 },
  ])("다른 페이지 또는 버전의 위젯은 저장하지 않는다 %o", async (snapshot) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-29T14:59:59Z"));
    const { service, repository } = createService();
    repository.findByDate.mockResolvedValue(createLog([createTodo()], { revision: null }));
    await expect(service.completeTodo(task, snapshot)).rejects.toThrow("STALE_WIDGET");
    expect(repository.replaceTodos).not.toHaveBeenCalled();
  });

  it.each(["Unknown/City", "+09:00", "", "A".repeat(100)])("잘못된 기기 시간대는 저장하지 않는다 %s", async (timeZone) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-29T14:59:59Z"));
    const { service, repository } = createService();
    repository.findByDate.mockResolvedValue(createLog([createTodo()]));
    await expect(service.completeTodo(task, { ...widget, timeZone })).rejects.toThrow("INVALID_WIDGET_TIME_ZONE");
    expect(repository.replaceTodos).not.toHaveBeenCalled();
  });

  it("legacy 위젯 완료도 일시정지 시간을 제외해 저장한다", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-29T14:59:59Z"));
    const { service, repository } = createService();
    repository.findByDate.mockResolvedValue(createLog([createTodo({
      startedAt: new Date("2026-04-29T14:57:00Z"),
      pausedAt: new Date("2026-04-29T14:58:00Z"),
      deviationSeconds: 10,
    })], { revision: null }));
    repository.replaceTodos.mockImplementation(async (_userId, _date, todos) => createLog(todos));
    const log = await service.completeTodo(task, widget);
    expect(log.todos[0]).toMatchObject({ done: true, pausedAt: null, actualFocusSeconds: 50 });
  });
});
