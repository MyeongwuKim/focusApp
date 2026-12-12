import { expect, test, type Page } from "@playwright/test";
import type { DailyLogPayload, DailyLogTodo } from "../src/api/dailyLogApi";

function dateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function todo(id: string, pageId: string, content: string, order: number): DailyLogTodo {
  return { id, pageId, content, order, taskId: null, titleSnapshot: null, done: false, startedAt: null, scheduledStartAt: null, targetFocusMinutes: null, pausedAt: null, completedAt: null, deviationSeconds: 0, resumeCount: 0, actualFocusSeconds: null, muteReminderDateKey: null };
}

/** 모바일 터치 입력의 실제 DOM 이벤트 경계를 따라 축·시작 영역을 검증한다. */
async function swipe(page: Page, target: string, dx: number, dy: number, edge = false) {
  await page.locator(target).evaluate(async (element, delta) => {
    const rect=element.getBoundingClientRect();
    const x=rect.left+(delta.edge ? 8 : Math.min(rect.width*.7,220)), y=rect.top+Math.min(rect.height*.35,100);
    const touch=(clientX:number,clientY:number)=>new Touch({identifier:1,target:element,clientX,clientY});
    element.dispatchEvent(new TouchEvent("touchstart",{bubbles:true,cancelable:true,touches:[touch(x,y)]}));
    await new Promise(resolve=>setTimeout(resolve,40));
    element.dispatchEvent(new TouchEvent("touchmove",{bubbles:true,cancelable:true,touches:[touch(x+delta.dx,y+delta.dy)]}));
    await new Promise(resolve=>setTimeout(resolve,40));
    element.dispatchEvent(new TouchEvent("touchend",{bubbles:true,cancelable:true,touches:[],changedTouches:[touch(x+delta.dx,y+delta.dy)]}));
  },{dx,dy,edge});
}

/** 실제 API 요청 이름과 응답 형태를 사용하는 독립적인 테스트용 데이터다. 운영 API에 연결하지 않는다. */
async function installFixture(page: Page, options?: { mixedPages?: boolean; counts?: [number, number]; onReady?: (log: DailyLogPayload) => void }) {
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (["127.0.0.1", "localhost"].includes(url.hostname) && !/^\/(graphql|api|auth|daily-logs?)(?:\/|$)/.test(url.pathname)) return route.continue();
    return route.abort("blockedbyclient");
  });
  const today = dateKey();
  const logs = new Map<string, DailyLogPayload>([[today, { dateKey: today, memo: null, restAccumulatedSeconds: 0, restStartedAt: null, revision: 0, pages: [{ id: "page-a", order: 0, createdAt: new Date().toISOString(), todoCount: 2, doneCount: 0 }, { id: "page-b", order: 1, createdAt: new Date().toISOString(), todoCount: 1, doneCount: 0 }], todos: [todo("a1", "page-a", "읽던 책 마저 읽기", 0), todo("a2", "page-a", "저녁 장보기", 1), todo("b1", "page-b", "내일 준비하기", 2)] }]]);
  if (options?.mixedPages) {
    const log = logs.get(today)!;
    const createdAt = new Date().toISOString();
    log.pages = [
      { id: "page-a", order: 0, createdAt, todoCount: 4, doneCount: 2 },
      { id: "page-b", order: 1, createdAt, todoCount: 2, doneCount: 0 },
      { id: "page-c", order: 2, createdAt, todoCount: 2, doneCount: 2 },
    ];
    log.todos = [
      { ...todo("a1", "page-a", "아침 산책하기", 0), done: true, completedAt: createdAt },
      { ...todo("a2", "page-a", "세탁물 찾아오기", 1), done: true, completedAt: createdAt },
      todo("a3", "page-a", "도서관에 책 반납하기", 2),
      todo("a4", "page-a", "저녁 장보기", 3),
      todo("b1", "page-b", "내일 발표 자료에서 마지막 장의 문구와 도표 다시 확인하기", 4),
      todo("b2", "page-b", "책 읽기", 5),
      { ...todo("c1", "page-c", "일기 쓰기", 6), done: true, completedAt: createdAt },
      { ...todo("c2", "page-c", "스트레칭하기", 7), done: true, completedAt: createdAt },
    ];
  }
  if (options?.counts) {
    const [done, total] = options.counts;
    const log = logs.get(today)!;
    log.todos = Array.from({ length: total }, (_, i) => ({
      ...todo("task-" + i, "page-a", "할 일 " + (i + 1), i),
      done: i < done, completedAt: i < done ? new Date().toISOString() : null,
    }));
    log.pages = [{ ...log.pages![0], todoCount: total, doneCount: done }];
  }
  options?.onReady?.(logs.get(today)!);
  await page.addInitScript(() => {
    window.localStorage.setItem("focus-web-auth", JSON.stringify({ state: { token: "test-daylo-token", user: { id: "daylo-test-user", email: "daylo@example.test" }, provider: null, apiOrigin: window.location.origin }, version: 0 }));
    window.localStorage.setItem("focus-settings-guide-prompted-v1:daylo-test-user", "1");
  });
  await page.route("**/graphql", async route => {
    const { query, variables } = route.request().postDataJSON() as { query: string; variables?: Record<string, unknown> };
    const input = (variables?.input ?? {}) as Record<string, string>;
    const selectedKey = String(variables?.dateKey ?? input.dateKey ?? today);
    const getLog = () => {
      if (!logs.has(selectedKey)) logs.set(selectedKey, { dateKey: selectedKey, memo: null, restAccumulatedSeconds: 0, restStartedAt: null, revision: 0, todos: [], pages: [] });
      return logs.get(selectedKey)!;
    };
    const send = async (data: Record<string, unknown>) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data }) });
    if (query.includes("query Me")) return send({ me: { id: "daylo-test-user", email: "daylo@example.test" } });
    if (query.includes("query DailyLogByDate")) return send({ dailyLog: getLog() });
    if (query.includes("query DailyLogsByMonth")) return send({ dailyLogsByMonth: [...logs.values()].filter(log => log.dateKey.startsWith(String(variables?.monthKey))).map(log => ({ ...log, id: `day-${log.dateKey}`, userId: "daylo-test-user", monthKey: log.dateKey.slice(0, 7), todoCount: log.todos.length, doneCount: log.todos.filter(t => t.done).length, previewTodos: log.todos.map(t => t.content) })) });
    if (query.includes("query PageCompletionActivity")) return send({ pageCompletionActivity: [], pageCompletionTotal: 0 });
    if (query.includes("mutation MovePageTodos")) {
      const move = variables!.input as {
        sourcePageId: string; targetPageId?: string | null; todoIds: string[]; expectedRevision: number;
        beforeTodoId?: string | null; targetOrderIds?: string[]; removeEmptySource?: boolean;
      };
      const log = structuredClone(getLog());
      const pages = log.pages!;
      const target = move.targetPageId ?? `page-${pages.length + 1}`;
      const reject = () => route.fulfill({ json: { errors: [{ message: "Invalid page move" }] } });
      if (move.expectedRevision !== log.revision || target === move.sourcePageId) return reject();
      if (!move.targetPageId) pages.push({ id: target, order: pages.length, createdAt: new Date().toISOString(), todoCount: 0, doneCount: 0 });
      if (!pages.some(p => p.id === target)) return reject();
      const moved = log.todos.filter(t => t.pageId === move.sourcePageId && move.todoIds.includes(t.id));
      if (!moved.length || moved.length !== move.todoIds.length) return reject();
      const destination = log.todos.filter(t => t.pageId === target);
      const at = move.beforeTodoId == null ? destination.length : destination.findIndex(t => t.id === move.beforeTodoId);
      if (at < 0) return reject();
      moved.forEach(t => { t.pageId = target; });
      destination.splice(at, 0, ...moved);
      if (move.targetOrderIds) {
        const order = move.targetOrderIds;
        if (order.length !== destination.length || destination.some(t => !order.includes(t.id))) return reject();
        destination.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
      }
      if (move.removeEmptySource) {
        if (log.todos.some(t => t.pageId === move.sourcePageId)) return reject();
        pages.splice(pages.findIndex(p => p.id === move.sourcePageId), 1);
      }
      log.todos = pages.flatMap((p, index) => {
        const members = p.id === target ? destination : log.todos.filter(t => t.pageId === p.id);
        p.order = index;
        p.todoCount = members.length;
        p.doneCount = members.filter(t => t.done).length;
        return members;
      });
      log.todos.forEach((t, order) => { t.order = order; });
      log.revision!++;
      logs.set(selectedKey, log);
      return send({ movePageTodos: log });
    }
    if (query.includes("mutation ReorderPageTodos")) {
      const log = getLog();
      const ids = variables!.input as { todoIds: string[] };
      const rows = log.todos.filter(t => t.pageId === input.pageId);
      if (ids.todoIds.length !== rows.length || rows.some(t => !ids.todoIds.includes(t.id))) return route.abort();
      const orders = rows.map(t => t.order).sort((a,b) => a-b);
      rows.forEach(t => { t.order = orders[ids.todoIds.indexOf(t.id)]; });
      log.revision!++;
      return send({ reorderPageTodos: log });
    }
    if (query.includes("mutation ResetTodo")) {
      const log = getLog();
      const item = log.todos.find(t => t.id === input.todoId)!;
      item.done = false; item.completedAt = null; log.revision!++;
      return send({ resetTodo: log });
    }
    if (query.includes("mutation CompleteTodo")) {
      const log = getLog(); const item = log.todos.find(t => t.id === input.todoId)!; item.done = true; item.completedAt = new Date().toISOString(); log.revision!++;
      return send({ completeTodo: log });
    }
    if (query.includes("mutation ReorderTodoPages")) {
      const log = getLog();
      const { pageIds } = variables!.input as { pageIds: string[] };
      const pages = log.pages!;
      expect([...pageIds].sort()).toEqual(pages.map(p => p.id).sort());
      log.pages = pageIds.map((id, order) => ({ ...pages.find(p => p.id === id)!, order }));
      log.revision!++;
      return send({ reorderTodoPages: log });
    }
    if (query.includes("mutation CreateTodoPage")) {
      const log = getLog(); log.pages!.push({ id: `page-${log.pages!.length + 1}`, order: log.pages!.length, createdAt: new Date().toISOString(), todoCount: 0, doneCount: 0 }); log.revision!++;
      return send({ createTodoPage: log });
    }
    if (query.includes("mutation UpdateTodoContent")) {
      const log = getLog();
      log.todos.find(t => t.id === input.todoId)!.content = input.content;
      log.revision!++;
      return send({ updateTodoContent: log });
    }
    if (query.includes("query NotificationSettings")) return send({ notificationSettings: { id: "settings", userId: "daylo-test-user", pushEnabled: false, intervalMinutes: 30, activeStartTime: "09:00", activeEndTime: "18:00", dayMode: "everyday", typeRestEnd: true, typeIncomplete: true, typeFocusStart: true, tone: "soft", systemPermission: "default", lastEmptyTodoReminderDate: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } });
    if (query.includes("mutation UpdateNotificationSettings")) return send({ updateNotificationSettings: { id: "settings", userId: "daylo-test-user" } });
    if (query.includes("query TaskCollections")) return send({ taskCollections: [] });
    if (query.includes("query RoutineTemplates")) return send({ routineTemplates: [] });
    if (query.includes("query RoutineTemplateWeekdayAssignments")) return send({ routineTemplateWeekdayAssignments: [] });
    return send({});
  });
  return today;
}

test("페이지 관리 · 마지막 장을 더 밀어도 새 페이지를 누를 때만 생성한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const today = await installFixture(page, { counts: [1, 3] });
  let creates = 0;
  page.on("request", request => {
    if (request.postData()?.includes("mutation CreateTodoPage")) creates++;
  });
  await page.goto(`/#/date-tasks?date=${today}`);
  const sheet = page.getByRole("dialog", { name: "페이지 관리" });
  await expect(page.getByRole("button", { name: "페이지 관리" })).toBeVisible();
  await swipe(page, ".daylo-page-stage", -150, 2);
  await expect(sheet).toBeVisible();
  await page.screenshot({ path: info.outputPath("last-page.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "1페이지" })).toBeVisible();
  await swipe(page, ".daylo-page-stage", -150, 2);
  await expect(sheet).toBeVisible();
  expect(creates).toBe(0);
  await sheet.getByRole("button", { name: "새 페이지" }).click();
  await expect(page.getByRole("heading", { name: "2페이지" })).toBeVisible();
  await expect(page.getByText("아직 할 일이 없어요")).toBeVisible();
  expect(creates).toBe(1);
});

test("페이지 관리 · 프리뷰에서 이동한 장을 삭제 취소하면 할 일이 남는다", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const today = await installFixture(page);
  let deletes = 0;
  page.on("request", request => {
    if (request.postData()?.includes("mutation DeleteTodoPage")) deletes++;
  });
  await page.goto(`/#/date-tasks?date=${today}`);
  const manage = page.getByRole("button", { name: "페이지 관리" });
  const sheet = page.getByRole("dialog", { name: "페이지 관리" });
  await manage.click();
  await expect(sheet.getByRole("button", { name: "1페이지로 이동" })).toHaveAttribute("aria-current", "page");
  await expect(sheet.getByRole("button", { name: "1페이지로 이동" })).toHaveAccessibleDescription(/할 일 2개 중 0개 완료/);
  await expect(sheet.getByText("내일 준비하기")).toBeVisible();
  await page.screenshot({ path: info.outputPath("page-manager-320.png"), animations: "disabled" });
  await sheet.getByRole("button", { name: "2페이지로 이동" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "2페이지" })).toBeVisible();
  await manage.click();
  await sheet.getByRole("button", { name: "02 페이지 삭제" }).click();
  await expect(page.getByText("페이지를 삭제할까요?")).toBeVisible();
  await page.getByRole("button", { name: "취소", exact: true }).click();
  await expect(page.getByText("페이지를 삭제할까요?")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "내일 준비하기 메뉴" })).toBeVisible();
  expect(deletes).toBe(0);
});

test("페이지 관리 · 첫 장을 길게 눌러 옮기면 같은 장을 유지하고 순서를 저장한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const today = await installFixture(page);
  await page.goto(`/#/date-tasks?date=${today}`);
  await page.getByRole("button", { name: "페이지 관리" }).click();
  const sheet = page.getByRole("dialog", { name: "페이지 관리" });
  const first = sheet.getByRole("button", { name: "1페이지로 이동" });
  const second = sheet.getByRole("button", { name: "2페이지로 이동" });
  await expect(second).toBeInViewport();
  await page.screenshot({ path: info.outputPath("page-manager-390.png"), animations: "disabled" });
  const from = (await first.boundingBox())!;
  const to = (await second.boundingBox())!;
  const client = await page.context().newCDPSession(page);
  const y = from.y + from.height / 2;
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from.x + from.width / 2, y }] });
  await page.waitForTimeout(350);
  await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: to.x + to.width / 2, y }] });
  await page.waitForTimeout(180);
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(second).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "2페이지" })).toBeVisible();
  await expect(page.getByRole("button", { name: "저녁 장보기 메뉴" })).toBeVisible();
  await page.goto(`/#/date-tasks?date=${today}`);
  await page.reload();
  await expect(page.getByRole("heading", { name: "1페이지" })).toBeVisible();
  await expect(page.getByRole("button", { name: "내일 준비하기 메뉴" })).toBeVisible();
});

test("페이지 관리 · 키보드로 순서 변경을 취소하고 다시 정렬할 수 있다", async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const today = await installFixture(page, { mixedPages: true });
  await page.goto(`/#/date-tasks?date=${today}`);
  const manage = page.getByRole("button", { name: "페이지 관리" });
  await manage.click();
  const sheet = page.getByRole("dialog", { name: "페이지 관리" });
  const first = sheet.getByRole("button", { name: "1페이지로 이동" });
  const second = sheet.getByRole("button", { name: "2페이지로 이동" });
  await first.focus();
  await page.screenshot({ path: info.outputPath("page-manager-1440.png"), animations: "disabled" });
  const originalX = (await first.boundingBox())!.x;
  async function moveRight() {
    await first.press("Space");
    await expect(sheet.getByRole("status")).toHaveText("1번째 위치");
    // KeyboardSensor는 시작 키 이벤트 다음 태스크에서 방향키를 받는다.
    await page.evaluate(() => new Promise<void>(resolve => setTimeout(resolve, 0)));
    await page.keyboard.press("ArrowRight");
    await expect(sheet.getByRole("status")).toHaveText("2번째 위치");
  }
  await moveRight();
  await page.keyboard.press("Escape");
  await expect(first).toHaveAttribute("aria-current", "page");
  await expect(first).not.toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await first.boundingBox())!.x).toBeCloseTo(originalX, 1);
  await moveRight();
  await page.keyboard.press("Space");
  await expect(second).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("Escape");
  await expect(manage).toBeFocused();
});

test("페이지 메뉴에 추가 버튼이 없고 기존 제목은 수정할 수 있다", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const today = await installFixture(page);
  await page.goto(`/#/date-tasks?date=${today}`);
  await expect(page.getByRole("heading", { name: "1페이지" })).toHaveText("01");
  await expect(page.getByRole("button", { name: /^(이전|다음) (날짜|페이지)$/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^휴식 시작|^새 페이지$/ })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "할 일 추가" })).toHaveCount(0);
  await page.getByRole("button", { name: "2페이지로 이동" }).click();
  await expect(page.getByRole("heading", { name: "2페이지" })).toHaveText("02");
  await page.getByRole("button", { name: "내일 준비하기 메뉴" }).click();
  await expect(page.getByRole("button", { name: "집중 시작" })).toBeVisible();
  await expect(page.getByRole("button", { name: "제목 수정" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("task-actions-390.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "페이지 관리" }).click();
  await expect(page.getByRole("button", { name: "새 페이지" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCSS("background-image", "none");
  await page.screenshot({ path: info.outputPath("page-actions-390.png"), animations: "disabled" });
  await expect(page.getByRole("button", { name: "할 일 추가" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "내일 준비하기 메뉴" }).click();
  await page.getByRole("button", { name: "제목 수정" }).click();
  const input = page.getByRole("textbox", { name: "할 일 제목 수정" });
  await expect(input).toHaveValue("내일 준비하기");
  await expect(input).toBeFocused();
  let release!: () => void;
  const saving = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/graphql", async route => {
    if (route.request().postDataJSON().query.includes("mutation UpdateTodoContent")) await saving;
    await route.fallback();
  });
  try {
    await input.fill("우유 사기");
    const started = page.waitForRequest(request => request.url().endsWith("/graphql") &&
      request.postDataJSON().query.includes("mutation UpdateTodoContent"));
    await input.press("Enter");
    await started;
    await expect(input).toHaveJSProperty("readOnly", true);
    await expect(page.getByRole("button", { name: "취소", exact: true })).toBeDisabled();
    await input.press("Escape");
    await expect(input).toHaveValue("우유 사기");
  } finally {
    release();
  }
  await expect(page.getByRole("checkbox", { name: "우유 사기 완료" })).toBeVisible();
});

test("화면 플래그 조회 없이 새 홈을 유지하고 할 일 조회 실패 후 다시 시도한다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const today = await installFixture(page);
  let flagRequests = 0;
  let offline = true;
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.name));
  page.on("console", message => {
    if (message.type() === "error" && !message.text().includes("ERR_BLOCKED_BY_CLIENT")) {
      errors.push("browser console error");
    }
  });
  page.on("requestfailed", request => {
    if (request.url().endsWith("/graphql")) errors.push("GraphQL network error");
  });
  await page.route("**/graphql", async route => {
    const { query } = route.request().postDataJSON();
    if (query.includes("dayloRenewalEnabled")) {
      flagRequests++;
      return route.fulfill({ json: { data: { dayloRenewalEnabled: false } } });
    }
    if (offline && query.includes("query DailyLogByDate")) {
      return route.fulfill({ json: { errors: [{ message: "일시적인 조회 오류" }] } });
    }
    return route.fallback();
  });
  await page.goto(`/#/date-tasks?date=${today}`);
  const home = page.locator(".daylo-home");
  await expect(home).toHaveAttribute("data-daylo-date", today);
  await expect(home.getByText("할 일을 불러오지 못했어요.")).toBeVisible();
  await expect(page.getByRole("button", { name: "메뉴 열기" })).toBeVisible();
  offline = false;
  await home.getByRole("button", { name: "다시 시도" }).click();
  await expect(home.getByRole("checkbox", { name: "읽던 책 마저 읽기 완료" })).toBeVisible();
  expect(flagRequests).toBe(0);
  await page.getByRole("button", { name: "메뉴 열기" }).click();
  await expect(page.getByRole("button", { name: "Thinking Space", exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("터치 본문 전환과 상단 날짜 제스처 영역이 충돌하지 않는다", async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  const today=await installFixture(page);
  await page.goto(`/#/date-tasks?date=${today}`);
  await expect(page.locator('[data-daylo-page-id="page-a"]')).toBeVisible();
  await swipe(page,'[data-daylo-todo-id="a1"] [data-daylo-todo-title]',-150,3);
  await expect(page.locator('[data-daylo-page-id="page-b"]')).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".daylo-home")).toHaveAttribute("data-daylo-date",today);
  await swipe(page,".daylo-page-stage",4,140);
  await expect(page.locator('[data-daylo-page-id="page-b"]')).toBeVisible();
  await swipe(page,".daylo-date-header",2,100);
  await expect(page.getByRole("dialog",{name:"날짜 선택"})).toBeVisible();
  await page.getByRole("button",{name:"오늘로 이동"}).click();
  await expect(page.locator(".daylo-home")).toHaveAttribute("data-daylo-date",today);
  await swipe(page,".daylo-date-header",-150,2);
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  await expect(page.locator(".daylo-home")).toHaveAttribute("data-daylo-date",dateKey(tomorrow));
  await page.locator(".daylo-date-heading").press("ArrowLeft");
  await expect(page.locator(".daylo-home")).toHaveAttribute("data-daylo-date",today);
});

test("리뉴얼 홈에서 완료 확정, Flip, 빈 페이지, Pop과 날짜 탐색", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const today = await installFixture(page);
  await page.goto(`/#/date-tasks?date=${today}`);
  await expect(page.getByText("읽던 책 마저 읽기", { exact: true })).toBeVisible();
  await expect(page.locator('[data-daylo-page-id="page-a"]')).toBeVisible();
  await expect(page.getByText("내일 준비하기", { exact: true })).not.toBeVisible();
  await page.getByRole("checkbox", { name: "읽던 책 마저 읽기 완료" }).click();
  await expect(page.getByRole("checkbox", { name: "읽던 책 마저 읽기 완료 취소" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("checkbox", { name: "저녁 장보기 완료" }).click();
  await expect(page.locator('[data-daylo-page-id="page-b"]')).toBeVisible();
  await page.getByRole("button", { name: "페이지 관리" }).click();
  await page.getByRole("button", { name: "새 페이지" }).click();
  await expect(page.locator('[data-daylo-page-id="page-3"]')).toBeVisible();
  await expect(page.getByRole("heading", { name: "아직 할 일이 없어요" })).toBeVisible();
  await expect(page.locator(".daylo-empty button")).toHaveCount(0);
  await expect(page.locator(".daylo-empty")).toContainText("Thinking Space");
  await page.screenshot({ path: test.info().outputPath("empty.png"), animations: "disabled" });
  await page.getByRole("button", { name: "메뉴 열기" }).click();
  await expect(page.getByRole("navigation", { name: "Daylo 메뉴" }).getByRole("button")).toHaveCount(4);
  await expect(page.getByRole("button", { name: "캘린더", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.locator(".daylo-date-heading").press("ArrowDown");
  await expect(page.getByRole("dialog", { name: "날짜 선택" })).toBeVisible();
  await page.getByRole("button", { name: "오늘로 이동" }).click();
  await expect(page.locator(".daylo-home")).toBeVisible();
  await expect(page.locator(".daylo-home")).toHaveAttribute("data-daylo-date", today);
});

test("기존 Native todoId 링크의 실제 두 번째 페이지에서 Thinking Space로 이동", async ({ page }) => {
  const today = await installFixture(page);
  await page.goto(`/#/date-tasks?date=${today}&todoId=b1`);
  await expect(page.locator('[data-daylo-page-id="page-b"]')).toBeVisible();
  await page.getByRole("button", { name: "메뉴 열기" }).click();
  await page.getByRole("button", { name: "Thinking Space", exact: true }).click();
  await expect(page).toHaveURL(/thinking-space\?.*page=page-b/);
});

test("새 페이지 저장 중 날짜를 이동해도 뒤늦은 성공 응답이 현재 날짜를 바꾸지 않음", async ({ page }) => {
  const today = await installFixture(page);
  let markStarted!: () => void; let release!: () => void;
  const started = new Promise<void>(resolve => markStarted = resolve);
  const blocked = new Promise<void>(resolve => release = resolve);
  await page.route("**/graphql", async route => {
    if (String(route.request().postDataJSON()?.query ?? "").includes("mutation CreateTodoPage")) { markStarted(); await blocked; }
    await route.fallback();
  });
  await page.goto(`/#/date-tasks?date=${today}`);
  await expect(page.locator('[data-daylo-page-id="page-a"]')).toBeVisible();
  try {
    await page.getByRole("button", { name: "페이지 관리" }).click();
    await page.getByRole("button", { name: "새 페이지" }).click(); await started;
    await swipe(page, ".daylo-date-header", -150, 2);
    const next = new Date(); next.setDate(next.getDate() + 1); const target = dateKey(next);
    await expect(page.locator(".daylo-home")).toHaveAttribute("data-daylo-date", target);
    const response = page.waitForResponse(response => String(response.request().postDataJSON()?.query ?? "").includes("mutation CreateTodoPage"));
    release(); await response;
    await expect(page.locator(".daylo-home")).toHaveAttribute("data-daylo-date", target);
  } finally { release(); }
});

test("홈 Pop의 별도 설정에서 기존 계정의 로그인 정보와 로그아웃 경로를 사용할 수 있음", async ({page}) => {
  const today=await installFixture(page);
  await page.route("**/auth/logout",route=>route.fulfill({status:200,contentType:"application/json",body:"{}"}));
  await page.goto(`/#/date-tasks?date=${today}`);
  await expect(page.locator('[data-daylo-page-id="page-a"]')).toBeVisible();
  await page.getByRole("button",{name:"메뉴 열기"}).click();
  await page.getByRole("button",{name:"설정",exact:true}).click();
  await page.getByRole("button",{name:/계정 관리/}).click();
  await expect(page.getByText("daylo@example.test",{exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"로그아웃",exact:true})).toBeVisible();
});

for (const [width, height] of [[390, 844], [320, 700], [1440, 900]]) {
  test(`세 페이지 홈과 Pop은 화면 폭에 맞고 완료 페이지에 다시 접근할 수 있다 (${width}×${height})`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.name));
    page.on("console", message => {
      if (message.type() === "error" && !message.text().includes("ERR_BLOCKED_BY_CLIENT")) errors.push("browser console error");
    });
    page.on("requestfailed", request => {
      if (request.url().endsWith("/graphql")) errors.push("GraphQL network error");
    });
    await page.setViewportSize({ width, height });
    const today = await installFixture(page, { mixedPages: true });
    await page.goto(`/#/date-tasks?date=${today}`);
    await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(2);
    await expect(page.getByRole("checkbox", { checked: false })).toHaveCount(2);
    await expect(page.getByRole("progressbar", { name: "하루 진행" })).toHaveAttribute("aria-valuetext", "8개 중 4개 완료");
    await page.evaluate(() => document.fonts.ready);
    const capture = async (state: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: info.outputPath(`${state}-${width}.png`), animations: "disabled" });
    };
    const sheet = (await page.locator(".daylo-current-page").boundingBox())!;
    if (width <= 390) {
      expect(sheet.x).toBeGreaterThanOrEqual(12);
      expect(sheet.x).toBeLessThanOrEqual(16);
      expect(height - sheet.y - sheet.height).toBeLessThanOrEqual(68);
    }
    await expect(page.locator(".daylo-dot[aria-current]")).toHaveCount(1);
    await capture("home");
    await page.getByRole("button", { name: "메뉴 열기" }).click();
    await expect(page.getByRole("button", { name: "Thinking Space", exact: true })).toBeInViewport({ ratio: 1 });
    await capture("pop");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "2페이지로 이동" }).click();
    await expect(page.locator('[data-daylo-page-id="page-b"]')).toBeVisible();
    await expect(page.getByText(/내일 발표 자료/).first()).toBeInViewport({ ratio: 1 });
    await capture("long-title");
    await page.getByRole("button", { name: "3페이지로 이동" }).click();
    await expect(page.locator('[data-daylo-page-id="page-c"]')).toBeVisible();
    await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(2);
    await expect(page.getByText("이 페이지를 모두 완료했어요.")).toBeAttached();
    await capture("complete");
    await page.getByRole("button", { name: "1페이지로 이동" }).click();
    await expect(page.locator('[data-daylo-page-id="page-a"]')).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test("좁은 화면에서 다섯 번째 페이지 선택이 Pop 버튼에 가리지 않는다", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const today = await installFixture(page, { mixedPages: true });
  await page.goto(`/#/date-tasks?date=${today}`);
  for (const n of [4, 5]) {
    await page.getByRole("button", { name: "페이지 관리" }).click();
    await page.getByRole("button", { name: "새 페이지" }).click();
    await expect(page.getByRole("heading", { name: `${n}페이지` })).toBeVisible();
  }
  await page.getByRole("button", { name: "1페이지로 이동" }).click();
  await expect(page.getByRole("heading", { name: "1페이지" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("five-pages-320.png"), animations: "disabled" });
  const fifth = page.getByRole("button", { name: "5페이지로 이동" });
  const trigger = page.getByRole("button", { name: "메뉴 열기" });
  const dotRect = await fifth.boundingBox();
  const popRect = await trigger.boundingBox();
  if (!dotRect || !popRect) throw new Error("페이지 점 또는 메뉴 버튼이 보이지 않습니다.");
  expect(dotRect.y + dotRect.height <= popRect.y || dotRect.x + dotRect.width <= popRect.x).toBe(true);
  await fifth.click();
  await expect(page.getByRole("heading", { name: "5페이지" })).toBeVisible();

  await page.getByRole("button", { name: "페이지 관리" }).click();
  await page.getByRole("button", { name: "새 페이지" }).click();
  await expect(page.getByRole("heading", { name: "6페이지" })).toBeVisible();
  const picker = page.getByRole("navigation", { name: "페이지 탐색" }).getByRole("button");
  await expect(picker).toHaveText(/6\s*\/\s*6/);
  await picker.click();
  const sheet = page.getByRole("dialog", { name: "페이지 이동" });
  await expect(sheet.getByRole("button")).toHaveCount(6);
  await page.screenshot({ path: info.outputPath("picker-320.png"), animations: "disabled" });
  await sheet.getByRole("button", { name: "02 페이지" }).click();
  await expect(page.getByRole("heading", { name: "2페이지" })).toBeVisible();
  await expect(picker).toHaveText(/2\s*\/\s*6/);
});

test("Elastic Rail 완료와 취소가 역방향으로 움직이고 마지막 체크에서만 전체 완료된다", async ({ page }, info) => {
  await page.setViewportSize({width: 390, height: 844});
  const today = await installFixture(page, {counts: [3, 5]});
  await page.goto("/#/date-tasks?date=" + today);
  const progress = page.getByRole("progressbar", {name: "하루 진행"});
  await expect(progress).toHaveAttribute("aria-valuenow", "3");
  await expect(page.locator(".daylo-date-heading time")).toHaveText(today.slice(5).replace("-", "."));
  await expect(page.locator(".daylo-date-sub")).toContainText("· 오늘");
  await expect(progress.locator(".daylo-rail-pending i")).toHaveCount(2);
  await page.screenshot({path:info.outputPath("rail.png")});
  for (const [label, count, id] of [
    ["할 일 4 완료", 4, "rail-join"], ["할 일 4 완료 취소", 3, "rail-split"],
    ["할 일 4 완료", 4, "rail-join"], ["할 일 5 완료", 5, "rail-complete"],
  ] as const) {
    await page.getByRole("checkbox", {name: label, exact:true}).click();
    await expect(progress).toHaveAttribute("aria-valuenow", String(count));
    const motions = await progress.evaluate(el => el.getAnimations({subtree:true}).map(a => a.id));
    expect(motions).toContain(id);
    expect(motions).toContain(count === 3 ? "count-down" : "count-up");
    await progress.evaluate(el => Promise.all(el.getAnimations({subtree:true}).map(a => a.finished)));
    await expect(progress.locator(".daylo-rail-pending i")).toHaveCount(5-count);
    const ratio = await progress.evaluate(el => el.querySelector(".daylo-rail-fill")!.getBoundingClientRect().width / el.querySelector(".daylo-rail")!.getBoundingClientRect().width);
    expect(ratio).toBeCloseTo(count/5, 3);
  }
  await page.screenshot({path:info.outputPath("full.png")});
  await page.locator(".daylo-date-heading").press("ArrowLeft");
  await expect(page.locator(".daylo-date-sub")).not.toContainText("오늘");
  await page.getByRole("button",{name:"오늘로 돌아가기"}).click();
  await expect(page.locator(".daylo-date-sub")).toContainText("오늘");
  const date = page.getByRole("heading", {level:1, name:/오늘/});
  await date.locator("time").click();
  await swipe(page, ".daylo-date-heading time", 2, 100);
  await expect(page.getByRole("dialog",{name:"날짜 선택"})).toBeVisible();
});

test("Elastic Rail 다량의 할 일도 폭과 정확한 비율을 유지하고 모션 감소에 따른다", async ({page}, info) => {
  await page.setViewportSize({width:320,height:700});
  await page.emulateMedia({reducedMotion:"reduce"});
  const today = await installFixture(page, {counts:[37, 103]});
  await page.goto("/#/date-tasks?date=" + today);
  const progress = page.getByRole("progressbar", {name:"하루 진행"});
  await expect(progress).toHaveAttribute("aria-valuenow", "37");
  await expect(progress.locator(".daylo-rail-fill")).toBeVisible();
  const geometry = await progress.evaluate(el => ({
    ratio: el.querySelector(".daylo-rail-fill")!.getBoundingClientRect().width / el.querySelector(".daylo-rail")!.getBoundingClientRect().width,
    pills: el.querySelectorAll(".daylo-rail-pending i").length,
    overflow: el.scrollWidth > el.clientWidth,
  }));
  expect(geometry.ratio).toBeCloseTo(37/103,3);
  expect(geometry.pills).toBeLessThanOrEqual(12);
  expect(geometry.overflow).toBe(false);
  await page.getByRole("checkbox",{name:"할 일 38 완료",exact:true}).click();
  await expect(progress).toHaveAttribute("aria-valuenow","38");
  expect(await progress.evaluate(el => el.getAnimations({subtree:true}).map(a => [a.id, a.constructor.name, a.effect?.getTiming().duration]))).toEqual([]);
  await page.screenshot({path:info.outputPath("many.png")});
});

test("Elastic Rail 연말에도 날짜 전환 방향과 날짜 접근성을 유지한다", async ({ page }) => {
  await installFixture(page);
  await page.goto("/#/date-tasks?date=2026-12-31");
  const trigger = page.locator(".daylo-date-heading");
  await expect(trigger).toHaveAccessibleName(/2026년 12월 31일/);
  await trigger.press("ArrowRight");
  await expect(trigger.locator("time")).toHaveAttribute("datetime", "2027-01-01");
  const start = await trigger.evaluate(el => {
    const animation = el.getAnimations({subtree:true}).find(a => a.id === "date-slide");
    return (animation?.effect as KeyframeEffect)?.getKeyframes()[0].transform;
  });
  expect(start).toBe("translateX(28%)");
  await expect(trigger.locator("time")).toHaveText("01.01");
  await expect(trigger).toHaveAccessibleName(/2027년 1월 1일/);
});

test("할 일 드래그는 현재 페이지에서만 순서를 저장하고 짧은 탭은 메뉴를 연다", async ({page}, info) => {
  await page.setViewportSize({width:390,height:844});
  const today = await installFixture(page, {mixedPages:true});
  await page.goto(`/#/date-tasks?date=${today}`);
  const titles = page.locator("[data-daylo-todo-title]");
  await expect(titles).toHaveCount(4);
  const first = (await titles.first().boundingBox())!;
  const last = (await titles.last().boundingBox())!;
  const client = await page.context().newCDPSession(page);
  const x = first.x + 90;
  await client.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y:first.y+10}]});
  await page.waitForTimeout(300);
  await client.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:x-85,y:first.y+15}]});
  await client.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:x-85,y:last.y+10}]});
  await page.waitForTimeout(220);
  await page.screenshot({path:info.outputPath("drag.png")});
  await client.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  const expected = ["세탁물 찾아오기","도서관에 책 반납하기","저녁 장보기","아침 산책하기"];
  await expect(titles).toHaveText(expected);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("checkbox").first()).toBeEnabled();
  await page.reload();
  await expect(titles).toHaveText(expected);
  await titles.first().click();
  await expect(page.getByText("제목 수정",{exact:true})).toBeVisible();
  await expect(page.getByText(/위로 이동|아래로 이동/)).toHaveCount(0);
});

test("키보드 정렬 취소와 저장 실패는 원래 순서를 보존한다", async ({page}) => {
  const today = await installFixture(page);
  let attempts = 0;
  await page.route("**/graphql", async route => {
    if (!route.request().postData()?.includes("ReorderPageTodos")) return route.fallback();
    attempts++;
    return route.fulfill({json:{errors:[{message:"test failure"}]}});
  });
  await page.goto(`/#/date-tasks?date=${today}`);
  const titles = page.locator("[data-daylo-todo-title]");
  const original = ["읽던 책 마저 읽기","저녁 장보기"];
  await expect(titles).toHaveText(original);
  const row = page.getByRole("button",{name:"저녁 장보기 메뉴"});
  const originalY = (await titles.last().boundingBox())!.y;
  for (const key of ["Escape","Space"]) {
    await row.press("Space");
    await expect(page.getByRole("status").filter({ hasText: "2번째 위치" })).toBeVisible();
    // KeyboardSensor는 시작 키 이벤트가 끝난 뒤 다음 태스크에서 방향키 리스너를 붙인다.
    await page.evaluate(() => new Promise<void>(resolve => setTimeout(resolve, 0)));
    await page.keyboard.press("ArrowUp");
    await expect.poll(async () => (await titles.last().boundingBox())!.y < (await titles.first().boundingBox())!.y).toBe(true);
    await page.keyboard.press(key);
    if (key === "Escape") expect(attempts).toBe(0);
    else await expect(page.getByText("변경을 저장하지 못했어요. 다시 시도해 주세요.")).toBeVisible();
    await expect(titles).toHaveText(original);
    if (key === "Escape") await expect.poll(async () => (await titles.last().boundingBox())!.y).toBeCloseTo(originalY, 1);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  expect(attempts).toBe(1);
  await row.press("Enter");
  await expect(page.getByText("제목 수정",{exact:true})).toBeVisible();
});

test("마우스로 제목을 바로 끌어 위로 옮긴다", async ({page}) => {
  const today = await installFixture(page);
  await page.goto(`/#/date-tasks?date=${today}`);
  const titles = page.locator("[data-daylo-todo-title]");
  await expect(titles).toHaveCount(2);
  const top = (await titles.first().boundingBox())!;
  const bottom = (await titles.last().boundingBox())!;
  await page.mouse.move(bottom.x+10,bottom.y+10);
  await page.mouse.down();
  await page.mouse.move(top.x+10,top.y+10,{steps:5});
  await page.mouse.up();
  await expect(titles).toHaveText(["저녁 장보기","읽던 책 마저 읽기"]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

/** 모의 계정에서 실제 터치 좌표로 선택·드래그를 구분한다. */
async function openMoveFixture(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  let server!: DailyLogPayload;
  const today = await installFixture(page, { mixedPages: true, onReady: log => { server = log; } });
  await page.goto(`/#/date-tasks?date=${today}`);
  const titles = page.locator("[data-daylo-todo-title]");
  await expect(titles).toHaveCount(4);
  const client = await page.context().newCDPSession(page);
  type Point = { x: number; y: number; id: number };
  const touch = (type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel", ...touchPoints: Point[]) =>
    client.send("Input.dispatchTouchEvent", { type, touchPoints });
  async function center(selector: string, id = 1) {
    const rect = (await page.locator(selector).boundingBox())!;
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, id };
  }
  const row = (key: string, id = 1) => center(`[data-daylo-todo-id="${key}"] [data-daylo-todo-title]`, id);
  async function hold(key: string) {
    const point = await row(key);
    await touch("touchStart", point);
    await page.waitForTimeout(550);
    return point;
  }
  async function select() {
    await hold("a3");
    await touch("touchEnd");
    await expect(page.getByRole("button", { name: "선택 취소" })).toBeVisible();
    // 길게 누른 손가락을 다음 행으로 옮긴다. 센서의 잔여 클릭 차단 구간(50ms)과 분리한다.
    await page.waitForTimeout(120);
    await touch("touchStart", await row("a1"));
    await touch("touchEnd");
    await expect(page.getByText("2개 선택", { exact: true })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  return { titles, touch, center, row, hold, select, server };
}

test("묶음 이동: 길게 눌러 비연속 선택 후 다른 페이지로 옮기고 실행 취소한다", async ({ page }, info) => {
  const { titles, select } = await openMoveFixture(page);
  await select();
  await page.screenshot({ path: info.outputPath("selected.png") });
  await page.getByRole("button", { name: "2페이지로 옮기기" }).click();
  await expect(titles).toHaveText(["내일 발표 자료에서 마지막 장의 문구와 도표 다시 확인하기", "책 읽기", "아침 산책하기", "도서관에 책 반납하기"]);
  await page.getByRole("button", { name: "실행 취소" }).click();
  await expect(titles).toHaveText(["아침 산책하기", "세탁물 찾아오기", "도서관에 책 반납하기", "저녁 장보기"]);
  await expect(page.getByRole("checkbox", { name: "아침 산책하기 완료 취소" })).toBeChecked();
});

test("묶음 이동: 선택한 행을 새 페이지에 드롭하면 한 번에 저장하고 실행 취소로 빈 페이지를 없앤다", async ({ page }) => {
  const { titles, select, hold, center, touch } = await openMoveFixture(page);
  const writes: string[] = [];
  page.on("request", request => {
    const name = request.postData()?.match(/mutation (MovePageTodos|CreateTodoPage|DeleteTodoPage|ReorderPageTodos)/)?.[1];
    if (name) writes.push(name);
  });
  await select();
  await expect(page.getByText("2개 선택", { exact: true })).toBeVisible();
  await hold("a1");
  await touch("touchMove", await center('[data-move-index="3"]'));
  await touch("touchEnd");
  await expect(titles).toHaveText(["아침 산책하기", "도서관에 책 반납하기"]);
  expect(writes).toEqual(["MovePageTodos"]);
  await page.getByRole("button", { name: "실행 취소" }).click();
  await expect(titles).toHaveCount(4);
  await page.reload();
  await expect(titles).toHaveCount(4);
  await expect(page.getByRole("button", { name: /페이지로 이동$/ })).toHaveCount(3);
  expect(writes).toEqual(["MovePageTodos", "MovePageTodos"]);
});

test("묶음 이동: 다른 손가락만 떼도 드래그가 계속되고 번호에 놓으면 함께 이동한다", async ({ page }, info) => {
  const { titles, touch, hold, center, row } = await openMoveFixture(page);
  const primary = await hold("a1");
  const secondary = await row("a3", 2);
  await touch("touchStart", primary, secondary);
  await touch("touchEnd", secondary);
  await expect(page.getByText("2개 선택", { exact: true })).toBeVisible();
  await touch("touchMove", await center('[data-move-index="1"]'));
  await expect(page.locator('[data-move-index="1"]')).toHaveAttribute("data-hover", "true");
  await page.screenshot({ path: info.outputPath("stack.png") });
  await touch("touchEnd");
  await expect(titles).toHaveText(["내일 발표 자료에서 마지막 장의 문구와 도표 다시 확인하기", "책 읽기", "아침 산책하기", "도서관에 책 반납하기"]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("묶음 이동: 오른쪽 끝에서 기다린 뒤 다음 페이지 두 번째 행 앞에 놓는다", async ({ page }, info) => {
  const { titles, touch, hold, select } = await openMoveFixture(page);
  await select();
  const point = await hold("a1");
  await touch("touchMove", { ...point, x: 384 });
  await page.waitForTimeout(200);
  const target = page.locator('[data-move-row="b2"]');
  await expect(target).toHaveCount(0);
  await expect(target).toBeVisible();
  await page.waitForTimeout(350);
  const rect = (await target.boundingBox())!;
  await touch("touchMove", { ...point, x: 160, y: rect.y + 4 });
  await page.screenshot({ path: info.outputPath("edge.png") });
  await touch("touchEnd");
  await expect(titles).toHaveText(["내일 발표 자료에서 마지막 장의 문구와 도표 다시 확인하기", "아침 산책하기", "도서관에 책 반납하기", "책 읽기"]);
});

test("묶음 이동: 저장이 실패하면 원본과 선택을 유지하며 재시도할 수 있다", async ({ page }) => {
  const { titles, select } = await openMoveFixture(page);
  let attempts = 0;
  await page.route("**/graphql", async route => {
    if (!route.request().postData()?.includes("MovePageTodos") || attempts++ > 0) return route.fallback();
    return route.fulfill({ json: { errors: [{ message: "test failure" }] } });
  });
  await select();
  const addPage = page.getByRole("button", { name: "새 페이지로 옮기기" });
  await addPage.click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(titles).toHaveText(["아침 산책하기", "세탁물 찾아오기", "도서관에 책 반납하기", "저녁 장보기"]);
  await expect(page.getByText("2개 선택", { exact: true })).toBeVisible();
  await addPage.click();
  await expect(titles).toHaveText(["아침 산책하기", "도서관에 책 반납하기"]);
  expect(attempts).toBe(2);
});

test("묶음 이동: 가장자리를 벗어나거나 터치를 취소하면 페이지 이동을 저장하지 않는다", async ({ page }) => {
  const { titles, select, hold, touch } = await openMoveFixture(page);
  const writes: string[] = [];
  page.on("request", request => {
    const name = request.postData()?.match(/mutation (MovePageTodos|CreateTodoPage|ReorderPageTodos)/)?.[1];
    if (name) writes.push(name);
  });
  await select();
  const point = await hold("a1");
  await touch("touchMove", { ...point, x: 384 });
  await touch("touchMove", point);
  await page.waitForTimeout(550);
  await expect(page.locator("[data-move-row]")).toHaveCount(0);
  await touch("touchCancel");
  await page.waitForTimeout(120);
  await page.getByRole("button", { name: "선택 취소" }).click();
  await expect(page.getByRole("button", { name: "선택 취소" })).toHaveCount(0);
  await expect(titles).toHaveText(["아침 산책하기", "세탁물 찾아오기", "도서관에 책 반납하기", "저녁 장보기"]);
  expect(writes).toEqual([]);
});

test("묶음 이동: 드래그 도중 서버 revision이 바뀌면 덮어쓰지 않고 최신 제목을 불러온다", async ({ page }) => {
  const { titles, select, hold, touch, center, server } = await openMoveFixture(page);
  await select();
  await hold("a3");
  server.todos[0].content = "산책 일정 변경";
  server.revision!++;
  await touch("touchMove", await center('[data-move-index="1"]'));
  await touch("touchEnd");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(titles).toHaveText(["산책 일정 변경", "세탁물 찾아오기", "도서관에 책 반납하기", "저녁 장보기"]);
  await expect(page.getByRole("button", { name: "실행 취소" })).toHaveCount(0);
});

test("한 장의 긴 목록은 페이지 안에서만 스크롤되고 마지막 항목이 Pop 위로 올라온다", async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  const today = await installFixture(page,{counts:[3,35]});
  await page.goto(`/#/date-tasks?date=${today}`);
  const rows = page.locator("[data-daylo-todo-id]");
  await expect(rows).toHaveCount(35);
  await expect(page.getByRole("navigation",{name:"페이지 탐색"})).toHaveCount(0);
  const list = page.locator("[data-daylo-task-list]");
  await list.evaluate(el => { el.scrollTop = el.scrollHeight; });
  const last = (await rows.last().boundingBox())!;
  expect(last.y+last.height).toBeLessThanOrEqual((await page.locator(".daylo-pop-trigger").boundingBox())!.y);
  expect(await page.evaluate(()=>window.scrollY)).toBe(0);
});

for (const [width, height] of [[390, 844], [320, 640]]) {
  test(`Flip 도중과 정착 후 페이지 번호 밑줄의 위치가 같다 (${width}×${height})`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    const today = await installFixture(page);
    await page.goto(`/#/date-tasks?date=${today}`);
    const stage = page.locator(".daylo-page-stage");
    await expect(page.locator('[data-daylo-page-id="page-a"]')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const rect = (await stage.boundingBox())!;
    const client = await page.context().newCDPSession(page);
    const y = rect.y + 150;
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: rect.x + rect.width - 12, y }] });
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: rect.x + 12, y }] });
    await expect(page.locator(".daylo-page-preview .daylo-page-number")).toHaveText("02");
    // 같은 좌표에서 밑줄 영역만 비교해 숫자의 글꼴 렌더링 차이를 제외한다.
    const header = (await page.locator(".daylo-page-preview .daylo-page-head").boundingBox())!;
    const clip = { x: rect.x + 10, y: Math.floor(header.y + header.height) - 18, width: 54, height: 16 };
    const preview = await page.screenshot({ clip, path: info.outputPath("turn.png") });
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(page.locator('[data-daylo-page-id="page-b"]')).toBeVisible();
    const settled = await page.screenshot({ clip, path: info.outputPath("settled.png") });
    expect(preview.equals(settled)).toBe(true);
  });
}

test("홈은 날짜와 진행률에만 Geist를 한 번 로드하고 숫자 폭과 페이지 위치를 유지한다", async ({page}) => {
  await page.setViewportSize({width:402,height:812});
  const today = await installFixture(page,{counts:[9,10]});
  const fonts: string[] = [];
  page.on("request", request => {
    if (request.resourceType() === "font") fonts.push(request.url());
  });
  await page.goto("/#/date-tasks?date=" + today);
  await expect(page.locator(".daylo-count")).toHaveText("9/10");
  await page.evaluate(() => document.fonts.ready);
  const date = page.locator(".daylo-date-heading time");
  await expect(date).toHaveCSS("font-family", /^"?Geist/);
  await expect(date).toHaveCSS("font-weight","700");
  for (const selector of [".daylo-date-sub",".daylo-page-number",".daylo-task-title",".daylo-pop-item"]) {
    await expect(page.locator(selector).first()).toHaveCSS("font-family",/^"Pretendard Variable"/);
  }
  for (const selector of [".daylo-count",".daylo-page-count"]) {
    const count = page.locator(selector);
    await expect(count).toHaveCSS("font-family", /^"?Geist/);
    await expect(count).toHaveCSS("font-variant-numeric","tabular-nums");
    const widths = await count.evaluate(el => {
      const sample = document.createElement("span");
      el.append(sample);
      const values = ["111","888"].map(text => {
        sample.textContent = text;
        return sample.getBoundingClientRect().width;
      });
      sample.remove();
      return values;
    });
    expect(widths[0]).toBeGreaterThan(0);
    expect(widths[0]).toBe(widths[1]);
  }
  const sheet = page.locator(".daylo-current-page");
  const initial = await sheet.boundingBox();
  await page.getByRole("checkbox",{name:"할 일 10 완료",exact:true}).click();
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow","10");
  await expect(page.locator(".daylo-count")).toHaveText("10/10");
  expect(await sheet.boundingBox()).toEqual(initial);
  expect(fonts.filter(url => url.includes("Geist"))).toHaveLength(1);
  expect(fonts.filter(url => url.includes("Pretendard"))).toHaveLength(1);
});

for (const width of [320, 390, 1440]) {
  test(`Day Index 날짜 선택과 월 이동, 실제 진행률과 페이지 수 (${width})`, async ({ page }, info) => {
    await page.setViewportSize({width, height: width === 1440 ? 900 : 844});
    const today = await installFixture(page, {mixedPages:true});
    await page.goto(`/#/date-tasks?date=${today}`);
    await page.locator(".daylo-date-heading").click();
    const sheet = page.getByRole("dialog",{ name:"날짜 선택" });
    await expect(sheet).toBeVisible();
    const selected = sheet.getByRole("button",{pressed:true});
    await expect(selected).toContainText("4/8");
    await expect(selected).toContainText("3페이지");
    expect(await selected.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
    await page.waitForTimeout(320);
    await page.screenshot({path:info.outputPath("index.png")});
    const initial = (await sheet.boundingBox())!.height;
    await sheet.getByRole("button",{name:"날짜 목록 펼치기"}).click();
    await expect.poll(async () => (await sheet.boundingBox())!.height).toBeGreaterThan(initial * 1.3);
    await sheet.getByLabel("연월 선택").fill("2028-02");
    await expect(sheet.locator(".day-index-row")).toHaveCount(29);
    await sheet.locator(".day-index-row").last().click();
    await expect(page.locator(".daylo-home")).toHaveAttribute("data-daylo-date","2028-02-29");
    await expect(sheet).toHaveCount(0);
  });
}

test("활동 상세에서 회고 저장본, 이월, 변경 상태와 실행 취소를 확인한다", async ({page}, info) => {
  await page.setViewportSize({width:390,height:844});
  let log!: DailyLogPayload;
  const today = await installFixture(page, {onReady: value => { log = value; }});
  const original = [...log.todos];
  const summary = "남은 할 일 3개 · 저녁 장보기";
  let generated = 0, carried = 0, undone = false;
  const receipt = {id:"receipt",dateKey:today,targetDateKey:"",targetPageId:"new",titles:["저녁 장보기"]};
  await page.route("**/graphql", async route => {
    const {query,variables} = route.request().postDataJSON();
    const send = (data: object) => route.fulfill({json:{data}});
    const recap = {dateKey:today, summary, stale:carried > 0 && !undone, generatedAt:new Date().toISOString()};
    if (query.includes("query ActivityDates")) return send({activityDates:[today]});
    if (query.includes("query RecapDates")) return send({recapDates:generated ? [today] : []});
    if (query.includes("query DailyRecap")) return send({dailyRecap:generated ? recap : null});
    if (query.includes("mutation GenerateDailyRecap")) {
      generated++;
      return send({generateDailyRecap:recap});
    }
    if (query.includes("query TodoCarries")) return send({todoCarries:carried ? [{...receipt,undone,canUndo:!undone}] : []});
    if (query.includes("mutation CarryTodos")) {
      expect(variables.input).toMatchObject({dateKey:today, todoIds:["a2"],targetPageId:null,expectedRevision:0});
      receipt.targetDateKey = variables.input.targetDateKey;
      log.todos = original.filter(t => t.id !== "a2");
      log.revision = 1;
      carried++;
      return send({carryTodos:{...receipt,undone,canUndo:true}});
    }
    if (query.includes("mutation UndoTodoCarry")) {
      log.todos = original;
      log.revision = 2;
      undone = true;
      return send({undoTodoCarry:{...receipt,undone,canUndo:false}});
    }
    return route.fallback();
  });
  await page.goto(`/#/date-tasks?date=${today}`);
  await page.getByRole("button",{name:"메뉴 열기"}).click();
  await page.getByRole("button",{name:"활동 기록",exact:true}).click();
  await page.locator(`[data-log-date="${today}"]`).click();
  const activity = page.locator(".daylo-activity");
  await activity.getByText("회고 만들기").click();
  await expect(activity.getByText(summary)).toBeVisible();
  await activity.locator(".activity-date").click();
  await expect(page.locator(`[data-log-date="${today}"] [data-recap]`)).toBeVisible();
  await page.locator(`[data-log-date="${today}"]`).click();
  await expect(activity.getByText(summary)).toBeVisible();
  expect(generated).toBe(1);
  await activity.getByText("다음 날로 넘기기").click();
  const sheet = page.getByRole("dialog",{name:"남은 할 일"});
  await sheet.getByLabel("전체 선택").click();
  await expect(sheet.getByText("3개 넘기기")).toBeVisible();
  await sheet.getByLabel("선택 해제").click();
  await sheet.getByText("저녁 장보기").click();
  await expect(sheet.getByText("1개 넘기기")).toBeEnabled();
  await page.waitForTimeout(300);
  await page.screenshot({path:info.outputPath("carry.png")});
  expect(carried).toBe(0);
  await sheet.getByText("1개 넘기기").click();
  await expect(activity.getByText("다시 생성")).toBeVisible();
  await expect(activity.getByText("남은 할 일 · 2")).toBeVisible();
  await activity.getByText("실행 취소").click();
  await expect(activity.getByText("남은 할 일 · 3")).toBeVisible();
  await expect(activity.getByText(/이월 취소됨/)).toBeVisible();
  expect(carried).toBe(1);
});

test("회고 추천을 수정·제외하고 원본과 함께 다음 날에 한 번만 추가하고 취소한다", async ({page},info) => {
  await page.setViewportSize({width:390,height:844});
  let log!: DailyLogPayload;
  const today = await installFixture(page, {onReady: value => {log = value;}});
  const original = [...log.todos];
  const suggestions = [
    {id:"s1",todoId:"a1",title:"책갈피 찾기"},
    {id:"s2",todoId:"a1",title:"다음 장 읽기"},
  ];
  let added = 0, undone = false;
  const receipt = {id:"p",dateKey:today,targetDateKey:"",targetPageId:"new",sourceTodoIds:["a1"],titles:["책 5쪽 읽기","저녁 장보기"]};
  await page.route("**/graphql", async route => {
    const {query,variables} = route.request().postDataJSON();
    const send = (data: object) => route.fulfill({json:{data}});
    if (query.includes("query ActivityDates")) return send({activityDates:[today]});
    if (query.includes("query RecapDates")) return send({recapDates:[today]});
    if (query.includes("query DailyRecap")) return send({dailyRecap:{
      dateKey:today,summary:"읽던 책 마저 읽기, 저녁 장보기, 내일 준비하기가 남았어요.",
      generatedAt:new Date().toISOString(),stale:added > 0 && !undone,suggestions,
    }});
    if (query.includes("query TodoCarries")) return send({todoCarries:added ? [{...receipt,undone,canUndo:!undone}] : []});
    if (query.includes("mutation CarryTodos")) {
      expect(variables.input).toMatchObject({dateKey:today,todoIds:["a2"],suggestions:[{id:"s2",title:"책 5쪽 읽기"}],targetPageId:null,expectedRevision:0});
      receipt.targetDateKey = variables.input.targetDateKey;
      log.todos = original.filter(t => t.id !== "a2");
      log.revision = 1;
      added++;
      return send({carryTodos:{...receipt,undone,canUndo:true}});
    }
    if (query.includes("mutation UndoTodoCarry")) {
      log.todos = original;
      log.revision = 2;
      undone = true;
      return send({undoTodoCarry:{...receipt,undone,canUndo:false}});
    }
    return route.fallback();
  });
  await page.goto(`/#/date-tasks?date=${today}`);
  await page.getByRole("button",{name:"메뉴 열기"}).click();
  await page.getByRole("button",{name:"활동 기록",exact:true}).click();
  await page.locator(`[data-log-date="${today}"]`).click();
  await expect(page.getByRole("button",{name:"설정",exact:true})).toHaveCount(0);
  await page.getByText("추천 할 일 보기").click();
  const plan = page.getByRole("dialog",{name:"내일의 계획"});
  await plan.getByLabel("책갈피 찾기 제외").click();
  await plan.getByLabel("다음 장 읽기 제목 수정").click();
  await plan.getByLabel("추천 제목").fill("책 5쪽 읽기");
  await plan.getByLabel("수정 완료").click();
  await plan.getByText("책 5쪽 읽기").click();
  await expect(plan.getByRole("checkbox",{name:"읽던 책 마저 읽기"})).toBeDisabled();
  await plan.getByText("저녁 장보기").click();
  await plan.getByText("2개 내일에 추가하기").click();
  const preview = page.getByRole("dialog",{name:"추가할 할 일 미리보기"});
  await expect(preview.getByRole("listitem")).toHaveCount(2);
  expect(added).toBe(0);
  await page.screenshot({path:info.outputPath("preview.png"),animations:"disabled"});
  await preview.getByRole("button",{name:"추가하기",exact:true}).click();
  await expect(preview.locator("[data-plan-preview]")).toHaveClass(/daylo-current-page/);
  await expect(preview).toHaveCount(0);
  await expect(page.getByText("읽던 책 마저 읽기 · 세분화됨")).toBeVisible();
  expect(added).toBe(1);
  await page.getByText("실행 취소").click();
  await expect(page.getByText("남은 할 일 · 3")).toBeVisible();
  await expect(page.getByText("추천 할 일 보기")).toBeVisible();
});

test("설정 7개 메뉴를 열고 터치와 키보드의 포커스 표시를 구분한다", async ({ page },info) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const today = await installFixture(page);
  await page.goto(`/#/date-tasks?date=${today}`);
  await page.getByRole("button",{name:"메뉴 열기"}).click();
  const thinking = page.getByRole("button",{name:"Thinking Space",exact:true});
  await expect(thinking).toBeFocused();
  await expect(thinking).toHaveCSS("outline-style","none");
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("button",{name:"나중에",exact:true})).toHaveCSS("outline-style","solid");
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("button",{name:"활동 기록",exact:true})).toHaveCSS("outline-style","solid");
  await page.getByRole("button",{name:"설정",exact:true}).click();
  const buttons = page.getByRole("navigation",{name:"설정 메뉴"}).getByRole("button");
  const names = ["계정 관리","알림 설정","집중 및 휴식 시간 설정","햅틱 및 애니메이션 설정","테마 설정","AI 사용 및 개인정보 관리","앱 정보"];
  await expect(buttons).toHaveCount(7);
  await expect(buttons.nth(1)).toContainText("꺼짐");
  await expect(buttons.nth(4)).toContainText("Original");
  for (const [i,name] of names.entries()) {
    await expect(buttons.nth(i)).toContainText(name);
    await expect(buttons.nth(i)).toHaveCSS("border-bottom-width","0px");
  }
  await page.screenshot({ path:info.outputPath("settings.png"), animations:"disabled" });
  for (const i of [0,1,2,3,4,5,6]) {
    await buttons.nth(i).click();
    await expect(page.getByRole("heading",{name:names[i],exact:true})).toBeVisible();
    await expect(page.locator(".daylo-overlay-active h1")).toHaveText(names[i]);
    await expect(page.locator(".daylo-overlay-active .preferences")).toBeVisible();
    expect(await page.locator(".daylo-overlay-active .preferences").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    if (i === 2) {
      await page.getByRole("button",{name:"집중 25분",exact:true}).click();
      await page.getByRole("button",{name:"집중 1분 늘리기"}).click();
      await page.getByRole("button",{name:"휴식 10분",exact:true}).click();
      await expect(page.getByLabel("집중 시간",{exact:true}).locator("strong").first()).toHaveText("26");
    }
    await page.screenshot({ path:info.outputPath("detail-"+i+".png"), animations:"disabled" });
    await page.getByRole("button",{name:"뒤로 가기",exact:true}).click();
    await expect(buttons).toHaveCount(7);
  }
  await expect(buttons.nth(2)).toContainText("26분 / 10분");
  for (const [width,height] of [[390,844],[1440,900]]) {
    await page.setViewportSize({width,height});
    await expect(buttons.nth(6)).toBeInViewport();
    await page.screenshot({path:info.outputPath("settings-"+width+".png"),animations:"disabled"});
  }
});

test("스타일 프리셋과 화면 모드는 독립 적용되고 시스템 변경 및 새로고침에도 유지된다", async ({page},info) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.name));
  page.on("requestfailed", request => {
    if (request.url().endsWith("/graphql")) errors.push("GraphQL");
  });
  await page.setViewportSize({width:390,height:844});
  await installFixture(page);
  await page.goto("/#/settings/theme");
  const html = page.locator("html");
  const choose = (name:string) => page.getByRole("button",{name,exact:true}).click();
  await expect(html).toHaveAttribute("data-preset","original");
  const styles = [["original","Original"],["studio","Studio"],["soft","Soft Form"],["folio","Folio"]];
  for (const mode of ["light","dark"]) {
    await choose(mode === "light" ? "라이트" : "다크");
    for (const [key,name] of styles) {
      await choose(name);
      await expect(html).toHaveAttribute("data-preset",key);
      await expect(html).toHaveAttribute("data-scheme",mode);
      await expect(page.getByRole("button",{name,exact:true})).toHaveAttribute("aria-pressed","true");
      const contrast = await html.evaluate(el => {
        const token = (name:string) => getComputedStyle(el).getPropertyValue("--daylo-"+name).trim();
        function luminance(name:string) {
          const hex=token(name).slice(1);
          const rgb=hex.length===3 ? [...hex].map(c=>c+c).join("") : hex;
          return [0,2,4].reduce((sum,offset,i) => {
            const v=parseInt(rgb.slice(offset,offset+2),16)/255;
            return sum + [0.2126,0.7152,0.0722][i]*(v<=.04045 ? v/12.92 : ((v+.055)/1.055)**2.4);
          },.05);
        }
        return [["text","surface"],["muted","canvas"],["muted","surface"],["primary","on-primary"],["primary-ink","accent"]].map(([a,b]) => {
          const ratio=luminance(a)/luminance(b);
          return Math.max(ratio,1/ratio);
        });
      });
      expect(Math.min(...contrast),key+mode).toBeGreaterThanOrEqual(4.5);
      await page.screenshot({path:info.outputPath(key+"-"+mode+".png"),animations:"disabled"});
    }
  }
  await choose("시스템");
  await page.emulateMedia({colorScheme:"dark"});
  await expect(html).toHaveAttribute("data-scheme","dark");
  await page.reload();
  await expect(html).toHaveAttribute("data-preset","folio");
  await expect(page.getByRole("button",{name:"시스템"})).toHaveAttribute("aria-pressed","true");
  await page.emulateMedia({colorScheme:"light"});
  await expect(html).toHaveAttribute("data-scheme","light");
  for (const [width,height] of [[320,700],[1440,900]]) {
    await page.setViewportSize({width,height});
    expect(await page.locator(".style-gallery").evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    await page.screenshot({path:info.outputPath("gallery-"+width+".png"),animations:"disabled"});
  }
  expect(errors).toEqual([]);
});

test("Studio 다크에서도 할 일 삭제 확인창의 위험 동작을 구분하고 취소할 수 있다", async ({page},info) => {
  await page.setViewportSize({width:390,height:844});
  const today = await installFixture(page);
  await page.addInitScript(() => localStorage.setItem("daylo.style.v1",JSON.stringify({preset:"studio",mode:"dark"})));
  await page.goto('/#/date-tasks?date='+today);
  const task = page.getByRole("button",{name:"읽던 책 마저 읽기 메뉴"});
  await task.click();
  await page.getByRole("button",{name:"삭제",exact:true}).click();
  const modal = page.getByRole("dialog",{name:"이 할 일을 삭제할까요?"});
  const danger = modal.getByRole("button",{name:"삭제"});
  await expect(danger).toHaveCSS("color","rgb(53, 20, 23)");
  await page.screenshot({path:info.outputPath("confirm-dark.png"),animations:"disabled"});
  await modal.getByRole("button",{name:"취소"}).click();
  await expect(modal).toHaveCount(0);
  await expect(task).toBeVisible();
});

test("설정 상세는 진입과 뒤로 가기에 슬라이드하고 동작 줄이기를 따른다", async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await installFixture(page);
  await page.goto("/#/settings");
  const active = page.locator(".daylo-overlay-active");
  const open = page.getByRole("button",{name:/^알림 설정/});
  const back = page.getByRole("button",{name:"뒤로 가기"});
  await page.evaluate(() => {
    document.addEventListener("transitionstart", event => {
      if (event.propertyName === "transform" && event.target instanceof HTMLElement &&
          event.target.matches(".daylo-overlay-active") && event.target.style.transform.includes("390px")) {
        document.documentElement.dataset.backSlide = "started";
      }
    });
    document.addEventListener("animationstart", event => {
      if (event.animationName === "overlay-enter" && event.target instanceof HTMLElement) {
        event.target.dataset.slide = "started";
      }
    });
  });
  await open.click();
  await expect(active.locator("h1")).toHaveText("알림 설정");
  await expect(active).toHaveAttribute("data-slide","started",{timeout:1200});
  await expect(active).not.toHaveClass(/overlay-enter/);
  await back.click();
  await expect(page.locator("html")).toHaveAttribute("data-back-slide","started");
  await expect(open).toBeVisible();
  await page.getByRole("button",{name:/^테마 설정/}).click();
  await expect(active.locator("h1")).toHaveText("테마 설정");
  await expect(active).not.toHaveClass(/overlay-enter/);
  await swipe(page,".daylo-overlay-active .preferences",165,0,true);
  await expect(open).toBeVisible();
  await page.emulateMedia({reducedMotion:"reduce"});
  await open.click();
  await expect(active.locator("h1")).toHaveText("알림 설정");
  await expect(active).toHaveCSS("animation-name","none");
  await back.click();
  await expect(open).toBeVisible();
});

for (const [width, height, preset] of [[390,844,"original"],[320,640,"soft"],[1440,900,"folio"]] as const) {
  test(`공용 피드백과 할 일 메뉴 · ${preset}`, async ({page}, info) => {
    await page.setViewportSize({ width, height });
    const today = await installFixture(page);
    await page.addInitScript(preset => localStorage.setItem("daylo.style.v1", JSON.stringify({
      preset, mode: preset === "soft" ? "dark" : "light",
    })), preset);
    await page.goto('/#/date-tasks?date='+today);
    const task = page.getByRole("button",{name:"읽던 책 마저 읽기 메뉴"});
    await task.click();
    const menu = page.locator(".action-sheet-panel");
    await expect(menu).toBeVisible();
    await page.screenshot({path:info.outputPath("menu.png"),animations:"disabled"});
    await menu.getByRole("button",{name:"삭제",exact:true}).click();
    const dialog = page.getByRole("dialog",{name:"이 할 일을 삭제할까요?"});
    await expect(dialog).toBeVisible();
    await page.screenshot({path:info.outputPath("confirm.png"),animations:"disabled"});
    await dialog.getByRole("button",{name:"취소"}).click();
    await expect(dialog).toHaveCount(0);
    if (preset === "soft") await page.emulateMedia({ reducedMotion:"reduce" });
    await page.evaluate(async path => {
      const { toast } = await import(path);
      toast.positive("변경 사항을 저장했어요.");
      toast.error("연결을 확인하고 다시 시도해 주세요.", "저장 실패");
    }, "/src/stores/useToastStore.ts");
    const close = page.getByRole("button",{name:"토스트 닫기"});
    await expect(close).toHaveCount(2);
    await expect(page.locator(".toast-card").last()).toHaveCSS("opacity", "1");
    await page.screenshot({path:info.outputPath("toast.png"),animations:"disabled"});
    expect((await close.first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await close.last().click();
    await expect(close).toHaveCount(0);
  });
}

for (const motion of ["no-preference", "reduce"] as const) {
  test(`Align Pop · 심볼과 닫기 표시가 연타 후에도 메뉴 상태와 일치한다 · ${motion}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: motion });
    const today = await installFixture(page);
    await page.goto(`/#/date-tasks?date=${today}`);
    const trigger = page.locator(".daylo-pop-trigger");
    const symbol = trigger.locator("path.align-sheet");
    const cross = trigger.locator("g.align-cross");
    const menu = page.getByRole("navigation", { name: "Daylo 메뉴" });
    async function checkState(open: boolean) {
      await expect(trigger).toHaveAccessibleName(open ? "메뉴 닫기" : "메뉴 열기");
      await expect(trigger).toHaveAttribute("aria-expanded", String(open));
      await expect(symbol).toHaveCSS("opacity", open ? "0" : "1");
      await expect(cross).toHaveCSS("opacity", open ? "1" : "0");
      if (open) {
        await expect(menu.getByRole("button")).toHaveText(["설정", "활동 기록", "나중에", "Thinking Space"]);
      } else {
        await expect(menu).toHaveCount(0);
      }
    }
    await expect(symbol).toHaveAttribute("fill-rule", "evenodd");
    await checkState(false);
    if (motion === "reduce") {
      for (const part of [symbol, cross]) {
        const duration = await part.evaluate(element => getComputedStyle(element).transitionDuration);
        expect(duration.split(",").every(value => parseFloat(value) <= 0.001)).toBe(true);
      }
    }
    await page.screenshot({ path: info.outputPath("align-closed.png"), animations: "disabled" });
    await trigger.click();
    await checkState(true);
    await page.screenshot({ path: info.outputPath("align-open.png"), animations: "disabled" });
    const rect = (await trigger.boundingBox())!;
    const icon = (await cross.boundingBox())!;
    expect(Math.abs(icon.x + icon.width / 2 - (rect.x + rect.width / 2))).toBeLessThan(1);
    expect(Math.abs(icon.y + icon.height / 2 - (rect.y + rect.height / 2))).toBeLessThan(1);
    await trigger.click();
    await checkState(false);
    await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2, { clickCount: 3, delay: 25 });
    await checkState(true);
    await page.keyboard.press("Escape");
    await checkState(false);
  });
}

test("Month Log 월 이동과 빈 날짜 상세 복귀 시 스크롤을 유지한다", async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  const today = await installFixture(page,{mixedPages:true});
  await page.route("**/graphql", async route => {
    const {query, variables} = route.request().postDataJSON();
    const send = (data: object) => route.fulfill({json:{data}});
    if (query.includes("query ActivityDates")) return send({activityDates:[]});
    if (query.includes("query ThoughtArchive")) return send({thoughtArchive:{items:[],nextCursor:null}});
    if (query.includes("query RecapDates")) return send({recapDates:[]});
    if (query.includes("query DailyRecap")) return send({dailyRecap:null});
    if (query.includes("query TodoCarries")) return send({todoCarries:[]});
    if (query.includes("query DailyLogByDate") && variables.dateKey !== today) return send({dailyLog:null});
    return route.fallback();
  });
  await page.goto('/#/date-tasks?date='+today);
  await page.getByRole("button",{name:"메뉴 열기"}).click();
  await page.getByRole("button",{name:"활동 기록",exact:true}).click();
  const rows = page.locator("[data-log-date]:visible");
  await expect(rows.first()).toHaveAttribute("data-log-date",today);
  await expect(rows.first()).toContainText(/4\s*\/\s*8/);
  await expect(rows.locator("[data-recap]")).toHaveCount(0);
  await page.getByRole("button",{name:"이전 달"}).click();
  const last = new Date();
  last.setDate(0);
  await expect(rows.first()).toHaveAttribute("data-log-date",dateKey(last));
  await expect(rows).toHaveCount(last.getDate());
  const list = page.locator("[data-month-scroll]:visible");
  await expect(rows.first()).toHaveAttribute("data-arrival", "true");
  await expect(rows.last()).toHaveAttribute("data-edge", "edge");
  await rows.last().scrollIntoViewIfNeeded();
  await expect(rows.last()).toHaveAttribute("data-edge", "center");
  await expect(rows.first()).toHaveAttribute("data-edge", "edge");
  // 스프링이 최대 크기에 가까운 프레임에서도 날짜가 스크롤 영역 밖으로 나가지 않아야 한다.
  const inset = await rows.last().evaluate(row => {
    const list = row.parentElement!;
    const date = row.querySelector("time")!;
    row.dataset.edge = "edge";
    row.getAnimations().forEach(animation => animation.finish());
    row.dataset.edge = "center";
    const spring = row.getAnimations().find(a => a instanceof CSSTransition && a.transitionProperty === "scale");
    if (!spring) throw new Error("날짜 행 스프링 없음");
    spring.pause();
    spring.currentTime = Number(spring.effect!.getTiming().duration) * .56;
    const left = date.getBoundingClientRect().left - list.getBoundingClientRect().left;
    spring.finish();
    return left;
  });
  expect(inset).toBeGreaterThanOrEqual(0);
  await page.screenshot({path:test.info().outputPath("month-scroll.png")});
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(rows.first()).toHaveCSS("opacity", "1");
  const top = await list.evaluate(el => el.scrollTop);
  expect(top).toBeGreaterThan(0);
  await rows.last().click();
  await page.getByRole("button", {name:"이날 쓴 생각 보기"}).click();
  await expect(page.getByRole("region", {name:"생각 보관함"})).toBeVisible();
  await page.goBack();
  await page.locator(".daylo-overlay-active .activity-date").click();
  await expect(rows.first()).toHaveAttribute("data-log-date",dateKey(last));
  await expect.poll(() => list.evaluate(el => el.scrollTop)).toBe(top);
  await page.getByRole("button",{name:"다음 달"}).click();
  await expect(rows.first()).toHaveAttribute("data-log-date",today);
});
