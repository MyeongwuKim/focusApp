import { expect, test, type Page, type Response } from "@playwright/test";

type MockTodo = {
  id: string;
  taskId: string;
  titleSnapshot: string;
  content: string;
  done: boolean;
  order: number;
  startedAt: string | null;
  scheduledStartAt: string | null;
  pausedAt: string | null;
  completedAt: string | null;
  deviationSeconds: number;
  actualFocusSeconds: number | null;
};

type MockDailyLog = {
  revision?: number;
  dateKey: string;
  memo: string;
  restAccumulatedSeconds: number;
  restStartedAt: string | null;
  todos: MockTodo[];
};

type MockNotificationSettings = {
  id: string;
  userId: string;
  pushEnabled: boolean;
  intervalMinutes: number;
  activeStartTime: string;
  activeEndTime: string;
  dayMode: "weekday" | "everyday";
  typeRestEnd: boolean;
  typeIncomplete: boolean;
  typeFocusStart: boolean;
  tone: "soft" | "balanced" | "firm";
  systemPermission: string | null;
  lastEmptyTodoReminderDate: string | null;
  createdAt: string;
  updatedAt: string;
};

type MockGraphqlState = {
  logsByDate: Map<string, MockDailyLog>;
  notificationSettings: MockNotificationSettings;
};

type MeResponseMode = "success" | "unauthorized" | "server-error" | "network-error";

type SetupOptions = {
  meSequence?: MeResponseMode[];
  notificationPermission?: "granted" | "default" | "denied";
  initialRestActive?: boolean;
};

function formatDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function shiftDateKey(dateKey: string, days: number) {
  const [yearRaw, monthRaw, dayRaw] = dateKey.split("-");
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  const day = Number(dayRaw);
  const date = new Date(year, month - 1, day);
  date.setDate(date.getDate() + days);
  return formatDateKey(date);
}

function toMonthKey(dateKey: string) {
  const [year, month] = dateKey.split("-");
  return `${year}-${month}`;
}

function buildDailyLog(dateKey: string, todos: MockTodo[] = []): MockDailyLog {
  return {
    dateKey,
    memo: "",
    restAccumulatedSeconds: 0,
    restStartedAt: null,
    todos,
  };
}

function createGraphqlState(todayKey: string, options?: { initialRestActive?: boolean }): MockGraphqlState {
  const nowIso = new Date().toISOString();
  return {
    logsByDate: new Map([
      [
        todayKey,
        {
          ...buildDailyLog(todayKey, [
            {
              id: "todo-e2e-1",
              taskId: "task-e2e-1",
              titleSnapshot: "E2E 할일",
              content: "E2E 할일",
              done: false,
              order: 0,
              startedAt: null,
              scheduledStartAt: null,
              pausedAt: null,
              completedAt: null,
              deviationSeconds: 0,
              actualFocusSeconds: null,
            },
          ]),
          restStartedAt: options?.initialRestActive ? nowIso : null,
        },
      ],
    ]),
    notificationSettings: {
      id: "notif-e2e-1",
      userId: "user-e2e-1",
      pushEnabled: true,
      intervalMinutes: 60,
      activeStartTime: "09:00",
      activeEndTime: "23:00",
      dayMode: "weekday",
      typeRestEnd: true,
      typeIncomplete: true,
      typeFocusStart: true,
      tone: "soft",
      systemPermission: "granted",
      lastEmptyTodoReminderDate: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  };
}

function cloneLog(log: MockDailyLog): MockDailyLog {
  return {
    ...log,
    todos: log.todos.map((todo) => ({ ...todo })),
  };
}

function monthlySummaryFromLog(log: MockDailyLog) {
  const sortedTodos = [...log.todos].sort((a, b) => a.order - b.order);
  const doneCount = sortedTodos.filter((todo) => todo.done).length;

  return {
    id: `log-${log.dateKey}`,
    userId: "user-e2e-1",
    dateKey: log.dateKey,
    monthKey: toMonthKey(log.dateKey),
    memo: log.memo,
    todoCount: sortedTodos.length,
    doneCount,
    previewTodos: sortedTodos.map((todo) => todo.content),
    todos: sortedTodos.map((todo) => ({
      id: todo.id,
      taskId: todo.taskId,
      titleSnapshot: todo.titleSnapshot,
      content: todo.content,
      done: todo.done,
      order: todo.order,
    })),
  };
}

function getOrCreateLog(state: MockGraphqlState, dateKey: string) {
  const existing = state.logsByDate.get(dateKey);
  if (existing) {
    return existing;
  }

  const created = buildDailyLog(dateKey, []);
  state.logsByDate.set(dateKey, created);
  return created;
}

function applyStartTodo(state: MockGraphqlState, dateKey: string, todoId: string) {
  const log = getOrCreateLog(state, dateKey);
  const nowIso = new Date().toISOString();

  const nextTodos = log.todos.map((todo) => {
    if (todo.id === todoId) {
      return {
        ...todo,
        done: false,
        startedAt: nowIso,
        pausedAt: null,
        completedAt: null,
      };
    }
    return todo;
  });

  const updated = { ...log, todos: nextTodos };
  state.logsByDate.set(dateKey, updated);
  return cloneLog(updated);
}

function applyCompleteTodo(state: MockGraphqlState, dateKey: string, todoId: string) {
  const log = getOrCreateLog(state, dateKey);
  const nowIso = new Date().toISOString();

  const nextTodos = log.todos.map((todo) => {
    if (todo.id === todoId) {
      return {
        ...todo,
        done: true,
        completedAt: nowIso,
        startedAt: todo.startedAt ?? nowIso,
        pausedAt: null,
        actualFocusSeconds: todo.actualFocusSeconds ?? 0,
      };
    }
    return todo;
  });

  const updated = { ...log, todos: nextTodos };
  state.logsByDate.set(dateKey, updated);
  return cloneLog(updated);
}

function applyStartRestSession(state: MockGraphqlState, dateKey: string) {
  const log = getOrCreateLog(state, dateKey);
  const updated = {
    ...log,
    restStartedAt: new Date().toISOString(),
  };
  state.logsByDate.set(dateKey, updated);
  return cloneLog(updated);
}

function applyStopRestSession(state: MockGraphqlState, dateKey: string) {
  const log = getOrCreateLog(state, dateKey);
  const updated = {
    ...log,
    restStartedAt: null,
    restAccumulatedSeconds: Math.max(log.restAccumulatedSeconds, 60),
  };
  state.logsByDate.set(dateKey, updated);
  return cloneLog(updated);
}

async function installGraphqlMock(page: Page, state: MockGraphqlState, options?: { meSequence?: MeResponseMode[] }) {
  const meSequence = [...(options?.meSequence ?? ["success"])];

  await page.route("**/graphql", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") {
      await route.continue();
      return;
    }

    let body: { query?: string; variables?: Record<string, unknown> } | null = null;
    try {
      body = request.postDataJSON() as { query?: string; variables?: Record<string, unknown> };
    } catch {
      body = null;
    }

    const query = body?.query ?? "";
    const variables = body?.variables ?? {};

    if (query.includes("query DayloExecution")) return route.fulfill({ json: { data: { activeFlow: null, activeTimer: null } } });
    if (query.includes("query Me")) {
      const mode = meSequence.length > 0 ? meSequence.shift() ?? "success" : "success";

      if (mode === "unauthorized") {
        await route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({
            errors: [{ message: "Unauthorized" }],
          }),
        });
        return;
      }

      if (mode === "server-error") {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            errors: [{ message: "Service Unavailable" }],
          }),
        });
        return;
      }

      if (mode === "network-error") {
        await route.abort("failed");
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            me: {
              id: "user-e2e-1",
              email: "e2e@focus-hybrid.dev",
            },
          },
        }),
      });
      return;
    }

    if (query.includes("mutation StartRestSession")) {
      const input = (variables.input ?? {}) as { dateKey?: string };
      const updatedLog = applyStartRestSession(state, input.dateKey ?? "");

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            startRestSession: updatedLog,
          },
        }),
      });
      return;
    }

    if (query.includes("mutation StopRestSession")) {
      const input = (variables.input ?? {}) as { dateKey?: string };
      const updatedLog = applyStopRestSession(state, input.dateKey ?? "");

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            stopRestSession: updatedLog,
          },
        }),
      });
      return;
    }

    if (query.includes("query DailyLogsByMonth")) {
      const monthKey = typeof variables.monthKey === "string" ? variables.monthKey : "";
      const logs = Array.from(state.logsByDate.values())
        .filter((log) => toMonthKey(log.dateKey) === monthKey)
        .map((log) => monthlySummaryFromLog(log));

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            dailyLogsByMonth: logs,
          },
        }),
      });
      return;
    }

    if (query.includes("query DailyLogByDate")) {
      const dateKey = typeof variables.dateKey === "string" ? variables.dateKey : "";
      const log = cloneLog(getOrCreateLog(state, dateKey));

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            dailyLog: log,
          },
        }),
      });
      return;
    }

    if (query.includes("query DailyLog(")) {
      const dateKey = typeof variables.dateKey === "string" ? variables.dateKey : "";
      const log = cloneLog(getOrCreateLog(state, dateKey));

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            dailyLog: {
              dateKey: log.dateKey,
              memo: log.memo,
            },
          },
        }),
      });
      return;
    }

    if (query.includes("mutation StartTodo")) {
      const input = (variables.input ?? {}) as { dateKey?: string; todoId?: string };
      const updatedLog = applyStartTodo(state, input.dateKey ?? "", input.todoId ?? "");

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            startTodo: updatedLog,
          },
        }),
      });
      return;
    }

    if (query.includes("mutation CompleteTodo")) {
      const input = (variables.input ?? {}) as { dateKey?: string; todoId?: string };
      const updatedLog = applyCompleteTodo(state, input.dateKey ?? "", input.todoId ?? "");

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            completeTodo: updatedLog,
          },
        }),
      });
      return;
    }

    if (query.includes("query NotificationSettings")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            notificationSettings: state.notificationSettings,
          },
        }),
      });
      return;
    }

    if (query.includes("mutation UpdateNotificationSettings")) {
      const input = (variables.input ?? {}) as Record<string, unknown>;
      state.notificationSettings = {
        ...state.notificationSettings,
        ...input,
        updatedAt: new Date().toISOString(),
      };

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            updateNotificationSettings: state.notificationSettings,
          },
        }),
      });
      return;
    }

    if (query.includes("mutation RegisterPushDeviceToken")) {
      const input = (variables.input ?? {}) as { pushToken?: string; platform?: string };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            registerPushDeviceToken: {
              id: "push-token-e2e-1",
              pushToken: input.pushToken ?? "ExponentPushToken[e2e]",
              platform: input.platform ?? "unknown",
              isActive: true,
              updatedAt: new Date().toISOString(),
            },
          },
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: {} }),
    });
  });
}

async function setupAuthenticatedMockedApp(page: Page, options?: SetupOptions) {
  const todayKey = formatDateKey(new Date());
  const state = createGraphqlState(todayKey, {
    initialRestActive: options?.initialRestActive,
  });
  await installGraphqlMock(page, state, {
    meSequence: options?.meSequence,
  });

  const persistedAuth = JSON.stringify({
    state: {
      token: "e2e-token",
      user: null,
    },
    version: 0,
  });

  await page.addInitScript(
    ([key, value, permission]) => {
      const auth = JSON.parse(value);
      auth.state.apiOrigin = window.location.origin;
      window.localStorage.setItem(key, JSON.stringify(auth));

      function MockNotification(this: { onclick: (() => void) | null }) {
        this.onclick = null;
      }

      MockNotification.permission = permission;
      MockNotification.requestPermission = async () => permission;
      MockNotification.prototype.close = () => {};

      Object.defineProperty(window, "Notification", {
        configurable: true,
        writable: true,
        value: MockNotification,
      });
    },
    ["focus-web-auth", persistedAuth, options?.notificationPermission ?? "granted"]
  );

  return { todayKey, state };
}

test.describe("core app flow", () => {
  // 기존 흐름의 명시적인 GraphQL/REST fixture만 실제 응답 대신 사용한다.
  test.beforeEach(async ({ page }) => {
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (["127.0.0.1", "localhost"].includes(url.hostname) && !/^\/(graphql|api|auth|daily-logs?)(?:\/|$)/.test(url.pathname)) return route.continue();
      return route.abort("blockedbyclient");
    });
  });

  test("오늘 하단의 집중 시간에서 일시정지 구간을 제외함", async ({ page }) => {
    const { todayKey, state } = await setupAuthenticatedMockedApp(page);
    const log = getOrCreateLog(state, todayKey);
    const startMs = new Date(`${todayKey}T12:00:00`).getTime();
    const atMinute = (minute: number) => new Date(startMs + minute * 60_000);
    const pausedTodo = {
      ...log.todos[0],
      startedAt: atMinute(0).toISOString(),
      pausedAt: atMinute(2).toISOString(),
    };
    const resumedTodo = { ...pausedTodo, pausedAt: null, deviationSeconds: 180 };
    const completedTodo = {
      ...resumedTodo, done: true, completedAt: atMinute(7).toISOString(), actualFocusSeconds: 240,
    };
    state.logsByDate.set(todayKey, { ...log, todos: [pausedTodo] });
    await page.route("**/api/motivation/message**", (route) => route.fulfill({
      json: { message: "테스트 안내", ttlSeconds: 60 },
    }));
    await page.route("**/graphql", async (route) => {
      const query = String(route.request().postDataJSON()?.query ?? "");
      const operation = query.includes("mutation ResumeTodo") ? "resumeTodo"
        : query.includes("mutation CompleteTodo") ? "completeTodo" : null;
      if (!operation) {
        await route.fallback();
        return;
      }
      const todo = operation === "resumeTodo" ? resumedTodo : completedTodo;
      const updatedLog = { ...log, todos: [todo] };
      state.logsByDate.set(todayKey, updatedLog);
      await route.fulfill({ json: { data: { [operation]: updatedLog } } });
    });

    await page.clock.install({ time: atMinute(5) });
    await page.goto(`/#/date-tasks?date=${todayKey}`);
    const focusMetric = page.locator(".session-progress-card__metric")
      .filter({ has: page.getByText("집중", { exact: true }) });
    await expect(focusMetric.getByText("2분", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "집중 재개", exact: true }).click();
    await expect(page.getByRole("button", { name: "집중 일시정지", exact: true })).toBeVisible();
    await page.clock.fastForward("02:00");
    await expect(focusMetric.getByText("4분", { exact: true })).toBeVisible();

    const gesture = page.locator(".todo-item-card__gesture-zone").first();
    const box = await gesture.boundingBox();
    if (!box) throw new Error("할 일 그리기 영역이 표시되지 않음");
    await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.3);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.9, { steps: 8 });
    await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.12, { steps: 12 });
    await page.mouse.up();
    await expect(page.getByRole("button", { name: "완료된 할 일", exact: true })).toBeVisible();
    await expect(focusMetric.getByText("4분", { exact: true })).toBeVisible();
  });

  for (const [effect, label] of [["fog", "안개"], ["rain", "비"], ["snow", "눈"]] as const) {
    test(`배경 ${label} 효과를 켜도 할일과 캘린더를 조작할 수 있고 끄면 제거됨`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 390, height: 844 });
      const { todayKey } = await setupAuthenticatedMockedApp(page);
      // 로그인 안내 요청도 샘플 응답으로 처리해 실제 API의 인증 만료 응답이 테스트에 섞이지 않게 한다.
      await page.route("**/api/motivation/message**", (route) => route.fulfill({
        json: { message: "테스트 안내", ttlSeconds: 60 },
      }));
      await page.route("**/graphql", async (route) => {
        const query = String(route.request().postDataJSON()?.query ?? "");
        const emptyLists = ["RoutineTemplateWeekdayAssignments", "RoutineTemplates", "TaskCollections"];
        if (emptyLists.some((name) => query.includes(`query ${name}`))) {
          await route.fulfill({ json: { data: {
            routineTemplateWeekdayAssignments: [], routineTemplates: [], taskCollections: [],
          } } });
        } else {
          await route.fallback();
        }
      });
      const closeToasts = async () => {
        const closeButtons = page.getByRole("button", { name: "토스트 닫기", exact: true });
        // 자동으로 사라지는 알림도 있으므로 현재 표시된 닫기 버튼만 한 번에 눌러 촬영 화면을 정리한다.
        await closeButtons.evaluateAll((buttons) => buttons.forEach((button) => (button as HTMLButtonElement).click()));
      };
      const setWeather = async (effect: "fog" | "rain" | "snow" | null) => {
        await page.evaluate((nextEffect) => {
          window.dispatchEvent(new CustomEvent("focus-hybrid-native-bridge", {
            detail: { type: "RN_PAPER_WEATHER_STATE", payload: { effect: nextEffect, mood: "dreamy", particleClarity: 70 } },
          }));
        }, effect);
      };

      await page.goto(`/#/date-tasks?date=${todayKey}`);
      const startButton = page.getByRole("button", { name: "집중 시작", exact: true });
      await expect(startButton).toBeVisible();
      await setWeather(effect);
      const weatherLayer = page.locator(".sketchbook-root-page-turn-sheet > .paper-weather-layer");
      const marks = weatherLayer.locator(effect === "fog" ? "img" : ".paper-falling-mark");
      if (effect === "fog") await expect(marks).toHaveCount(3);
      else await expect.poll(() => marks.count()).toBeGreaterThanOrEqual(10);
      await expect(weatherLayer).toHaveCSS("pointer-events", "none");
      await expect(weatherLayer).toHaveCSS("z-index", "0");
      const movingMark = marks.first();
      const initialBox = await movingMark.boundingBox();
      if (!initialBox) throw new Error("날씨 입자의 표시 영역이 없음");
      await expect.poll(async () => {
        const nextBox = await movingMark.boundingBox();
        return nextBox ? Math.abs(effect === "fog" ? nextBox.x - initialBox.x : nextBox.y - initialBox.y) : 0;
      }).toBeGreaterThan(5);
      // 글씨·조작부를 포함한 콘텐츠가 날씨 효과보다 앞에 있는지 실제 브라우저의 계산된 스타일로 확인한다.
      await expect(page.locator(".sketchbook-root-page-turn-sheet > .relative").last()).toHaveCSS("z-index", "1");
      await startButton.click();
      await expect(page.getByRole("button", { name: "집중 일시정지", exact: true })).toBeVisible();
      const gesture = page.locator(".todo-item-card__gesture-zone").first();
      const box = await gesture.boundingBox();
      if (!box) throw new Error("할 일 그리기 영역이 표시되지 않음");
      await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.3);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.9, { steps: 8 });
      await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.12, { steps: 12 });
      await page.mouse.up();
      await expect(page.getByRole("button", { name: "완료된 할 일", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "건너뛰기", exact: true }).click();
      await closeToasts();
      await expect.poll(() => weatherLayer.locator("img").evaluateAll((images) =>
        images.every((image) => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0)
      )).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`paper-${effect}-tasks.png`) });
      await setWeather(null);
      await expect(page.locator(".paper-weather-layer")).toHaveCount(0);

      await page.goto("/#/calendar");
      const todayCell = page.locator(`[data-calendar-date-key="${todayKey}"]`);
      await expect(todayCell).toBeVisible();
      await setWeather(effect);
      const calendarWeather = page.locator(".sketchbook-page--calendar > .paper-weather-layer");
      if (effect === "fog") await expect(calendarWeather.locator("img")).toHaveCount(3);
      else await expect.poll(() => calendarWeather.locator(".paper-falling-mark").count()).toBeGreaterThanOrEqual(10);
      await expect(calendarWeather).toHaveCSS("z-index", "0");
      await closeToasts();
      await page.screenshot({ path: testInfo.outputPath(`paper-${effect}-calendar.png`) });
      await todayCell.click();
      await expect(page).toHaveURL(/#\/date-tasks\/calendar\?date=/);
      await expect(page.getByRole("button", { name: "완료된 할 일", exact: true }).last()).toBeVisible();
    });
  }

  test("로그인 상태에서 날짜 선택 시트를 닫으면 홈 메뉴로 돌아감", async ({ page }) => {
    await setupAuthenticatedMockedApp(page);

    await page.goto("/#/calendar");

    await expect(page).toHaveURL(/#\/calendar/);
    const sheet = page.getByRole("dialog", { name: "날짜 선택" });
    await expect(sheet.getByRole("button", { pressed: true })).toBeVisible();
    await sheet.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByRole("button", { name: "메뉴 열기" })).toBeVisible();
  });

  test("오늘 할일에서 시작 후 완료 상태가 유지됨", async ({ page }) => {
    const { todayKey } = await setupAuthenticatedMockedApp(page);

    await page.goto(`/#/date-tasks?date=${todayKey}`);

    await page.getByRole("button", { name: "E2E 할일 메뉴" }).click();
    await page.getByRole("button", { name: "집중 시작", exact: true }).click();
    await expect(page.getByRole("button", { name: /집중 일시정지/ })).toBeVisible();
    await page.getByRole("checkbox", { name: "E2E 할일 완료", exact: true }).click();
    const completed = page.getByRole("checkbox", { name: "E2E 할일 완료 취소" });
    await expect(completed).toHaveAttribute("aria-checked", "true");
    await page.reload();
    await expect(completed).toHaveAttribute("aria-checked", "true");
  });

  test("Live Activity 일시정지를 서버 응답 전에 표시하고 실패 시 복원하며 재전달을 무시함", async ({ page }) => {
    const { todayKey, state } = await setupAuthenticatedMockedApp(page);
    const log = applyStartTodo(state, todayKey, "todo-e2e-1");
    const startedAtMs = Date.now() - 16000;
    log.todos[0].startedAt = new Date(startedAtMs).toISOString();
    log.revision = 5;
    state.logsByDate.set(todayKey, log);
    await page.goto(`/#/date-tasks?date=${todayKey}`);
    const pause = page.getByRole("button", { name: "E2E 할일 집중 일시정지" });
    const resume = page.getByRole("button", { name: "E2E 할일 집중 재개" });
    await expect(pause).toBeVisible();
    const pending = {
      ownerId: "user-e2e-1", dateKey: todayKey, todoId: log.todos[0].id, revision: 5,
      isPaused: true, startedAtMs, timerStartedAtMs: startedAtMs, pausedElapsedSeconds: 16,
      phase: "pending", operationId: "pause-1", occurredAtMs: Date.now(),
    };
    const send = (payload: typeof pending) => page.evaluate(snapshot => {
      window.dispatchEvent(new CustomEvent("focus-hybrid-native-bridge", {
        detail: { type: "RN_FOCUS_LIVE_ACTIVITY_SNAPSHOT", payload: snapshot },
      }));
    }, payload);
    await send({ ...pending, ownerId: "other" });
    await expect(pause).toBeEnabled();
    await send(pending);
    await expect(resume).toBeDisabled();
    await expect(page.getByText("일시정지 · 00:16")).toBeVisible();
    await send({ ...pending, phase: "failed", isPaused: false });
    await send(pending);
    await expect(pause).toBeEnabled();
    const retry = { ...pending, operationId: "pause-2", occurredAtMs: Date.now() };
    await send(retry);
    await send({ ...pending, phase: "failed", isPaused: false });
    await expect(resume).toBeDisabled();
    log.todos[0].pausedAt = new Date(startedAtMs + 17000).toISOString();
    log.revision = 6;
    await send({ ...retry, phase: "confirmed", revision: 6 });
    await expect(resume).toBeEnabled();
    await expect(page.getByText("일시정지 · 00:17")).toBeVisible();
    await send({ ...retry, phase: "pending" });
    await expect(resume).toBeEnabled();
    await send({ ...retry, operationId: "resume", isPaused: false, occurredAtMs: Date.now(), revision: 6 });
    await expect(pause).toBeDisabled();
  });

  test("Live Activity 재개 스냅샷만 도착해도 서버 상태를 다시 조회함", async ({ page }) => {
    const { todayKey, state } = await setupAuthenticatedMockedApp(page);
    const pausedLog = applyStartTodo(state, todayKey, "todo-e2e-1");
    const todo = pausedLog.todos[0];
    todo.pausedAt = new Date().toISOString();
    state.logsByDate.set(todayKey, pausedLog);
    await page.route("**/api/motivation/message**", (route) => route.fulfill({
      json: { message: "테스트 안내", ttlSeconds: 60 },
    }));
    await page.goto(`/#/date-tasks?date=${todayKey}`);
    const recoverButton = page.getByRole("button", { name: "E2E 할일 집중 재개", exact: true });
    await expect(recoverButton).toBeVisible();

    const sendRunningSnapshot = () => page.evaluate(({ dateKey, todoId }) => {
      window.dispatchEvent(new CustomEvent("focus-hybrid-native-bridge", {
        detail: {
          type: "RN_FOCUS_LIVE_ACTIVITY_SNAPSHOT",
          payload: { dateKey, todoId, isPaused: false },
        },
      }));
    }, { dateKey: todayKey, todoId: todo.id });
    const isDailyLogResponse = (response: Response) =>
      response.url().endsWith("/graphql") &&
      String(response.request().postDataJSON()?.query ?? "").includes("query DailyLogByDate");

    // 위젯은 서버 응답 전에 재생 상태를 표시하므로 스냅샷만으로 화면 상태를 바꾸지 않는다.
    const pausedResponse = page.waitForResponse(isDailyLogResponse, { timeout: 3000 });
    await sendRunningSnapshot();
    await (await pausedResponse).finished();
    await expect(recoverButton).toBeVisible();

    const resumedLog = cloneLog(pausedLog);
    resumedLog.todos[0].pausedAt = null;
    state.logsByDate.set(todayKey, resumedLog);
    const resumedResponse = page.waitForResponse(isDailyLogResponse, { timeout: 3000 });
    await sendRunningSnapshot();
    await resumedResponse;
    await expect(page.getByRole("button", { name: "E2E 할일 집중 일시정지", exact: true })).toBeVisible();
  });

  test("Live Activity 결과를 반영한 뒤 늦은 복귀 조회가 할일을 진행 중으로 되돌리지 않음", async ({ page }) => {
    const { todayKey, state } = await setupAuthenticatedMockedApp(page);
    const runningLog = applyStartTodo(state, todayKey, "todo-e2e-1");
    await page.route("**/api/motivation/message**", (route) => route.fulfill({
      json: { message: "테스트 안내", ttlSeconds: 60 },
    }));
    await page.goto(`/#/date-tasks?date=${todayKey}`);
    await expect(page.getByRole("button", { name: "E2E 할일 집중 일시정지", exact: true })).toBeVisible();

    let releaseRefetch!: () => void;
    const refetchGate = new Promise<void>((resolve) => { releaseRefetch = resolve; });
    let interceptedRefetch = false;
    await page.route("**/graphql", async (route) => {
      const query = String(route.request().postDataJSON()?.query ?? "");
      if (interceptedRefetch || !query.includes("query DailyLogByDate")) {
        await route.fallback();
        return;
      }

      interceptedRefetch = true;
      await refetchGate;
      await route.fulfill({ json: { data: { dailyLog: runningLog } } });
    });

    try {
      const refetchStarted = page.waitForRequest((request) =>
        request.url().endsWith("/graphql") &&
        String(request.postDataJSON()?.query ?? "").includes("query DailyLogByDate")
      );
      await page.evaluate(() => {
        window.dispatchEvent(new CustomEvent("focus-hybrid-native-bridge", {
          detail: { type: "RN_APP_STATE_CHANGED", payload: { isActive: true } },
        }));
      });
      await refetchStarted;

      const pausedLog = cloneLog(runningLog);
      pausedLog.todos[0].pausedAt = new Date().toISOString();
      state.logsByDate.set(todayKey, pausedLog);
      await page.evaluate((dailyLog) => {
        const bridgeWindow = window as Window & { ReactNativeWebView?: { postMessage: (serialized: string) => void } };
        bridgeWindow.ReactNativeWebView = {
          postMessage(serialized) {
            const message = JSON.parse(serialized);
            if (message.type === "REST_FOCUS_LIVE_ACTIVITY_CONTROL_EVENT_ACK") {
              const data = document.documentElement.dataset;
              data.focusControlAcknowledged = message.payload.eventId;
              data.focusControlAckCount = String(Number(data.focusControlAckCount ?? 0) + 1);
            }
          },
        };
        window.dispatchEvent(new CustomEvent("focus-hybrid-native-bridge", {
          detail: {
            type: "RN_FOCUS_LIVE_ACTIVITY_CONTROL_EVENT",
            payload: { id: "pause-e2e", dateKey: dailyLog.dateKey, dailyLog },
          },
        }));
      }, pausedLog);

      const resumeButton = page.getByRole("button", { name: "E2E 할일 집중 재개", exact: true });
      await expect(resumeButton).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-focus-control-acknowledged", "pause-e2e");

      const staleResponse = page.waitForResponse((response) =>
        response.url().endsWith("/graphql") &&
        String(response.request().postDataJSON()?.query ?? "").includes("query DailyLogByDate")
      );
      releaseRefetch();
      await (await staleResponse).finished();
      // 조회 응답으로 예약된 React 업데이트까지 반영된 후 화면을 확인한다.
      await page.evaluate(() => new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }));
      await expect(resumeButton).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-focus-control-ack-count", "1");
    } finally {
      releaseRefetch();
    }
  });

  test("지난 날짜에서 오늘로 이동 버튼으로 날짜를 복귀함", async ({ page }) => {
    const { todayKey } = await setupAuthenticatedMockedApp(page);
    const previousDateKey = shiftDateKey(todayKey, -1);

    await page.goto(`/#/date-tasks?date=${previousDateKey}`);

    await expect(page.getByText("이날의 할 일 기록이 없어요")).toBeVisible();
    await page.getByRole("button", { name: "오늘로 이동" }).click();

    await expect(page).toHaveURL(new RegExp(`#\\/date-tasks\\?date=${todayKey}$`));
    await expect(page.getByRole("heading", { name: "오늘 할 일" })).toBeVisible();
  });

  test("리뉴얼 홈에서 휴식을 시작하고 종료할 수 있음", async ({ page }) => {
    const { todayKey, state } = await setupAuthenticatedMockedApp(page);
    await page.goto(`/#/date-tasks?date=${todayKey}`);
    const pageMenu = page.getByRole("button", { name: "페이지 관리" });
    await pageMenu.click();
    const restStart = page.getByRole("button", { name: /^휴식 시작/ });
    await restStart.click();
    const dialog = page.getByRole("dialog", { name: "휴식 시작" });
    const firstOption = dialog.getByRole("button", { name: "시간 제한 없이" });
    await expect(firstOption).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(dialog.getByRole("button", { name: "25분" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(firstOption).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(pageMenu).toBeFocused();
    await pageMenu.click();
    await restStart.click();
    await expect(firstOption).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: /휴식 중.*종료/ })).toBeVisible();
    await expect.poll(() => !!state.logsByDate.get(todayKey)?.restStartedAt).toBe(true);
    await page.getByRole("button", { name: /휴식 중.*종료/ }).click();
    await pageMenu.click();
    await expect(restStart).toBeVisible();
    await expect.poll(() => state.logsByDate.get(todayKey)?.restStartedAt).toBeNull();
  });

  test("restFinished 진입 시 진행 중 휴식을 자동 종료함", async ({ page }) => {
    const { todayKey, state } = await setupAuthenticatedMockedApp(page, { initialRestActive: true });

    await page.goto(`/#/date-tasks?date=${todayKey}&restFinished=1`);

    await expect.poll(() => state.logsByDate.get(todayKey)?.restStartedAt).toBeNull();
    await expect(page.getByRole("button", { name: "휴식 끝내기", exact: true })).toHaveCount(0);
  });

  test("알림 설정 토글은 기기 권한 거부에도 유지하고 즉시 뒤로 가도 간격을 저장한다", async ({ page }) => {
    const { state } = await setupAuthenticatedMockedApp(page, { notificationPermission: "denied" });
    await page.goto("/#/settings/notifications");
    await expect(page.getByText("기기에서 알림이 차단되어 있어요.")).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.getByRole("switch", { name: "푸시 알림" })).toBeChecked();
    await page.getByRole("button", { name: "90분" }).click();
    await page.getByRole("button", { name: "뒤로 가기", exact: true }).click();
    await expect.poll(() => state.notificationSettings.intervalMinutes).toBe(90);
    expect(state.notificationSettings.pushEnabled).toBe(true);
  });

  test("알림 설정 토글이 저장되고 새로고침 후에도 유지됨", async ({ page }, info) => {
    const { state } = await setupAuthenticatedMockedApp(page, { notificationPermission: "granted" });
    state.notificationSettings.intervalMinutes = 90;
    state.notificationSettings.activeStartTime = "08:30";
    await page.setViewportSize({ width:390, height:844 });

    await page.goto("/#/settings/notifications");
    const pushToggle = page.getByRole("switch", { name: "푸시 알림" });
    await expect(pushToggle).toBeChecked();
    await expect(page.getByRole("button", { name: "90분", pressed: true })).toBeVisible();
    await page.getByRole("button", { name: "시작 시간 08:30" }).click();
    await expect(page.getByText("시작 시간 선택", {exact: true})).toBeVisible();
    const picker = page.getByRole("dialog", { name: "시작 시간 선택" });
    await expect(picker).toBeVisible();
    await expect(page.locator(".toast-card")).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("time-picker.png"), animations: "disabled" });
    await page.evaluate(async path => {
      const { toast } = await import(path);
      toast.error("시작 시간을 다시 선택해 주세요.");
    }, "/src/stores/useToastStore.ts");
    const notice = page.locator(".toast-card").last();
    await expect(notice).toBeVisible();
    const bounds = (await notice.boundingBox())!;
    expect(bounds.y + bounds.height).toBeLessThan((await picker.boundingBox())!.y);
    await page.keyboard.press("Escape");
    await expect(picker).toHaveCount(0);
    await page.getByRole("button", { name: "시작 시간 08:30" }).click();
    await page.getByRole("button", { name: "취소", exact: true }).click();

    await page.getByRole("button", { name: "120분" }).click();
    await pushToggle.click();
    await expect(pushToggle).not.toBeChecked();
    await expect(page.getByRole("switch", { name: "휴식 종료" })).toBeDisabled();
    await expect.poll(() => state.notificationSettings.pushEnabled).toBe(false);

    await page.reload();
    await expect(pushToggle).not.toBeChecked();
    await expect(page.getByRole("button", { name: "120분", pressed: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "시작 시간 08:30" })).toBeVisible();
  });

  test("날짜 시트에서 로그인 세션이 만료되면 토스트와 로그인 화면을 표시한다", async ({ page }, info) => {
    await page.setViewportSize({width:390,height:844});
    await setupAuthenticatedMockedApp(page);

    await page.goto("/#/calendar");
    await expect(page).toHaveURL(/#\/calendar/);
    await expect(page.getByRole("dialog", { name: "날짜 선택" })).toBeVisible();

    // 401 응답이 세션을 종료하고 이후 전달되는 만료 이벤트가 토스트를 띄운다.
    await expect(page.locator('.day-index-list[aria-busy="false"]')).toBeVisible();
    await page.route("**/graphql", route => {
      const query = String(route.request().postDataJSON()?.query ?? "");
      return query.includes("query DailyLogsByMonth")
        ? route.fulfill({ status:401, json:{ errors:[{ message:"Unauthorized" }] } })
        : route.fallback();
    });
    await page.getByRole("button", { name: "다음 달" }).click();
    const toast = page.getByRole("alert").filter({ hasText:"로그인 정보가 만료됐어요" });
    await expect(toast).toBeVisible();
    await expect(toast).toHaveCSS("opacity", "1");

    await expect(page).toHaveURL(/#\/login$/);
    await expect(page.getByRole("heading", { name: "로그인" })).toBeVisible();
    await page.screenshot({ path:info.outputPath("expired.png"), animations:"disabled" });
  });

});
