import { expect, test, type Page } from "@playwright/test";
import type { DailyLogPayload, DailyLogTodo } from "../src/api/dailyLogApi";

/** 제목 메뉴 재진입과 완료 후 재열기를 실제 브라우저에서 검증한다. 모든 외부 요청은 차단한다. */
async function openChecklist(page: Page) {
  const now = new Date();
  const dateKey = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, "0")).join("-");
  const user = { id: "qa-breakdown", email: "fixture@example.invalid" };
  const todos: DailyLogTodo[] = ["여행 준비하기", "장보기", "메모 정리"].map((content, order) => ({
    id: String(order + 1), pageId: "first", content, order, taskId: null, titleSnapshot: null, done: false,
    startedAt: null, scheduledStartAt: null, targetFocusMinutes: null, pausedAt: null, completedAt: null,
    deviationSeconds: 0, resumeCount: 0, actualFocusSeconds: null, muteReminderDateKey: null, suggestBreakdown: !order,
  }));
  todos[2].subtasks = [
    { id: "a", title: "자료 찾기", done: true, completedAt: now.toISOString() },
    { id: "b", title: "메모 분류하기", done: false, completedAt: null },
  ];
  const log: DailyLogPayload = {
    dateKey, todos, memo: null, revision: 1, restAccumulatedSeconds: 0, restStartedAt: null,
    pages: [{ id: "first", order: 0, createdAt: now.toISOString(), todoCount: 3, doneCount: 0 }],
  };
  await page.addInitScript(person => {
    localStorage.setItem("focus-web-auth", JSON.stringify({ state: { token: "fixture", user: person, provider: null, apiOrigin: location.origin }, version: 0 }));
    localStorage.setItem("focus-settings-guide-prompted-v1:" + person.id, "1");
  }, user);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.name));
  page.on("console", message => { if (message.type() === "error") errors.push(message.type()); });
  const writes: string[] = [];
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.pathname !== "/graphql") return url.origin === test.info().project.use.baseURL ? route.continue() : route.abort();
    const { query, variables } = route.request().postDataJSON();
    const operation = query.match(/mutation\s+(\w+)/)?.[1];
    if (operation) writes.push(operation);
    if (operation === "CompleteTodo" || operation === "ResetTodo") {
      const item = todos.find(t => t.id === variables.input.todoId)!;
      item.done = operation === "CompleteTodo";
      item.completedAt = item.done ? now.toISOString() : null;
      log.revision!++;
      log.pages![0].doneCount = Number(item.done);
    }
    if (query.includes("query RecurringTodos")) return route.fulfill({ json: { data: { recurringTodos: [] } } });
    const data = query.includes("query Me") ? { me: user } : query.includes("query DailyLogByDate") ? { dailyLog: log }
      : operation === "CompleteTodo" ? { completeTodo: log } : operation === "ResetTodo" ? { resetTodo: log }
      : { activeFlow: null, activeTimer: null, dailyLogsByMonth: [], pageCompletionActivity: [], pageCompletionTotal: 0, taskCollections: [], routineTemplates: [], routineTemplateWeekdayAssignments: [],
        notificationSettings: { id: "unused", userId: user.id, pushEnabled: false, intervalMinutes: 30, activeStartTime: "09:00",
          activeEndTime: "18:00", dayMode: "everyday", typeRestEnd: false, typeIncomplete: false, typeFocusStart: false,
          tone: "soft", systemPermission: "default", lastEmptyTodoReminderDate: null, createdAt: now.toISOString(), updatedAt: now.toISOString() } };
    return route.fulfill({ json: { data } });
  });
  await page.goto("/#/date-tasks?date=" + dateKey);
  await expect(page.getByRole("button", { name: "장보기 메뉴" })).toBeVisible();
  return { writes, errors };
}

test("세분화 요청 중 닫고 다른 제목으로 다시 열면 이전 응답이 들어오지 않는다", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const { writes, errors } = await openChecklist(page);
  const requests: string[] = [];
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  let replied = false;
  await page.route("**/graphql", async route => {
    const { query, variables } = route.request().postDataJSON();
    if (!query.includes("suggestTodoBreakdown")) return route.fallback();
    const id = variables.input.todoId;
    requests.push(id);
    if (id === "1") await wait;
    await route.fulfill({ json: { data: { suggestTodoBreakdown: [id === "1" ? "기차 예약하기" : "목록 적기"] } } });
    if (id === "1") replied = true;
  });
  const sheet = page.getByRole("dialog", { name: "작게 나누기" });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(button("여행 준비하기 작게 나누기")).not.toBeVisible();
  await button("여행 준비하기 메뉴").click();
  await page.getByText("작게 나누기", { exact: true }).click();
  await expect(sheet.getByText("AI가 실행하기 쉬운 작은 일로 나눠 드려요.")).toBeVisible();
  await expect(sheet).not.toContainText(/OpenAI|24시간/);
  await button("AI로 나누기").click();
  await expect.poll(() => requests).toEqual(["1"]);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(button("여행 준비하기 메뉴")).toBeFocused();
  await button("장보기 메뉴").click();
  await page.getByText("작게 나누기", { exact: true }).click();
  await button("AI로 나누기").click();
  const draft = sheet.getByLabel("하위 할 일 1", { exact: true });
  await expect(draft).toHaveValue("목록 적기");
  release();
  await expect.poll(() => replied).toBeTruthy();
  await expect(draft).toHaveValue("목록 적기");
  expect(errors).toEqual([]);
  await expect(page.getByText("요청 실패")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("late-response.png"), animations: "disabled" });
  await sheet.getByRole("button", { name: "닫기" }).click();
  expect(requests).toEqual(["1", "2"]);
  expect(writes).not.toContain("ApplyTodoBreakdown");
});

test("하위 진행이 덜 끝난 상위를 직접 완료하고 다시 열면 하위 체크를 유지한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { writes, errors } = await openChecklist(page);
  const box = (name: string) => page.getByRole("checkbox", { name, exact: true });
  await page.getByRole("button", { name: "메모 정리 하위 할 일 1/2 펼치기" }).click();
  await box("메모 정리 완료").click();
  await expect(box("자료 찾기 완료 취소")).toBeDisabled();
  await expect(box("메모 분류하기 완료")).toBeDisabled();
  await expect(page.locator(".daylo-page-count").first()).toContainText("1/3");
  expect(errors).toEqual([]);
  await expect(page.getByText("요청 실패")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("completed.png"), animations: "disabled" });
  await box("메모 정리 완료 취소").click();
  await expect(box("자료 찾기 완료 취소")).toBeEnabled();
  await expect(box("자료 찾기 완료 취소")).toHaveAttribute("aria-checked", "true");
  await expect(box("메모 분류하기 완료")).toHaveAttribute("aria-checked", "false");
  await expect(page.locator(".daylo-page-count").first()).toContainText("0/3");
  expect(writes.filter(op => op.includes("Todo"))).toEqual(["CompleteTodo", "ResetTodo"]);
});
