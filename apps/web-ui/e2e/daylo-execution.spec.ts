import { expect, test, type Page } from "@playwright/test";
import type { DailyLogPayload } from "../src/api/dailyLogApi";

test.use({ timezoneId: "Asia/Seoul", viewport: { width: 390, height: 844 } });
const yesterday = "2026-12-31";
const today = "2027-01-01";
const now = "2027-01-01T00:05:00+09:00";
const title = "발표 자료 검토하기";

function daily(dateKey: string, names: string[], revision: number): DailyLogPayload {
  return {
    dateKey, revision, memo: null, restAccumulatedSeconds: 0, restStartedAt: null,
    pages: names.map((_, order) => ({ id: dateKey + "-p" + order, order, todoCount: 1, doneCount: 0, createdAt: now })),
    todos: names.map((content, order) => ({
      id: dateKey + "-t" + order, content, pageId: dateKey + "-p" + order, order, taskId: null, titleSnapshot: null,
      startedAt: null, scheduledStartAt: null, targetFocusMinutes: null, pausedAt: null, completedAt: null,
      done: false, deviationSeconds: 0, resumeCount: 0, actualFocusSeconds: null, muteReminderDateKey: null,
    })),
  };
}

/** 자정 후 첫 화면에서 전날 두 번째 페이지의 실행 상태를 조회한다. 테스트 계정과 모의 서버만 사용한다. */
async function openAfterMidnight(page: Page, state: "running" | "paused" | "flow") {
  await page.clock.setFixedTime(new Date(now));
  const previous = daily(yesterday, ["일기 쓰기", title], 7);
  const current = daily(today, ["오늘 약속 확인하기"], 2);
  const target = previous.todos[1];
  if (state !== "flow") target.startedAt = "2026-12-31T23:50:00+09:00";
  if (state === "paused") target.pausedAt = "2026-12-31T23:55:00+09:00";
  const flow = state === "flow" ? {
    sessionId: "year-end", dateKey: yesterday, pageId: target.pageId, currentTodoId: target.id, currentTitle: title,
    nextTodoId: null, nextTitle: null, version: 3, revision: 7, paused: false, skippedCount: 0, todoCount: 1, doneCount: 0,
  } : null;
  const user = { id: "qa-midnight", email: "midnight@example.invalid" };
  await page.addInitScript(person => {
    localStorage.setItem("focus-web-auth", JSON.stringify({ state: { token: "fixture", user: person, provider: null, apiOrigin: location.origin }, version: 0 }));
    localStorage.setItem("focus-settings-guide-prompted-v1:" + person.id, "1");
  }, user);
  const actions: string[] = [];
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.name));
  page.on("console", message => { if (message.type() === "error") errors.push(message.type()); });
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.pathname !== "/graphql") return url.origin === "http://127.0.0.1:4173" ? route.continue() : route.abort();
    const { query, variables } = route.request().postDataJSON();
    const send = (data: object) => route.fulfill({ json: { data } });
    if (query.includes("query Me")) return send({ me: user });
    if (query.includes("query DailyLogByDate")) return send({ dailyLog: variables.dateKey === yesterday ? previous : current });
    if (query.includes("query DayloExecution")) return send({
      activeTimer: target.startedAt ? { dateKey: yesterday, todoId: target.id, title, paused: !!target.pausedAt, rest: false } : null,
      activeFlow: flow,
    });
    const action = query.match(/mutation\s+(\w+)/)?.[1];
    if (action === "UpdateNotificationSettings") return send({ updateNotificationSettings: { id: "unused", userId: user.id } });
    if (action) actions.push(action);
    if (action === "StopTodoFocus") {
      expect(variables.input).toMatchObject({ dateKey: yesterday, todoId: target.id, expectedRevision: 7, requestId: expect.any(String) });
      previous.stoppedFocusSeconds = target.pausedAt ? 300 : 900;
      previous.revision = 8;
      target.pausedAt = target.startedAt = null;
      return send({ stopTodoFocus: previous });
    }
    return send({
      dailyLogsByMonth: [], pageCompletionActivity: [], pageCompletionTotal: 0, taskCollections: [], routineTemplates: [], routineTemplateWeekdayAssignments: [],
      notificationSettings: { id: "unused", userId: user.id, pushEnabled: false, intervalMinutes: 30, activeStartTime: "09:00",
        activeEndTime: "18:00", dayMode: "everyday", typeRestEnd: false, typeIncomplete: false, typeFocusStart: false,
        tone: "soft", systemPermission: "default", lastEmptyTodoReminderDate: null, createdAt: now, updatedAt: now },
    });
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto("/#/date-tasks?date=" + today);
  await expect(button("오늘 약속 확인하기 메뉴")).toBeVisible();
  return { actions, errors, button, previous, target };
}

for (const state of ["running", "paused"] as const) {
  const label = state === "running" ? "집중 중" : "일시정지";
  test("전날 " + label + "인 항목으로 돌아가 완료하지 않고 집중만 종료한다", async ({ page }, info) => {
    const { actions, errors, button } = await openAfterMidnight(page, state);
    await button(label + " · " + title).click();
    await expect(page).toHaveURL(/date=2026-12-31/);
    await expect(page.getByRole("heading", { name: "2페이지" })).toBeVisible();
    const control = button(title + (state === "running" ? " 집중 일시정지" : " 집중 재개"));
    await expect(control).toBeVisible();
    await expect(button(title + " 메뉴")).toContainText(state === "running" ? "15:00" : "05:00");
    await page.screenshot({ path: info.outputPath(state + ".png"), animations: "disabled" });
    await button(title + " 메뉴").click();
    await button("집중 종료").click();
    await expect(control).toHaveCount(0);
    await expect(page.getByRole("checkbox", { name: title + " 완료", exact: true })).not.toBeChecked();
    await button("오늘로 돌아가기").click();
    await expect(button("오늘 약속 확인하기 메뉴")).toBeVisible();
    await expect(button(label + " · " + title)).toHaveCount(0);
    expect(actions).toEqual(["StopTodoFocus"]);
    expect(errors).toEqual([]);
  });
}

test("오늘을 다시 탐색한 뒤에도 전날 실행하던 두 번째 페이지로 복귀한다", async ({ page }, info) => {
  const { actions, errors, button } = await openAfterMidnight(page, "flow");
  const skip = page.getByRole("button", { name: /건너뛰기/ });
  for (let i = 0; i < 2; i++) {
    await expect(skip).toHaveCount(0);
    await button("실행 중인 페이지로 돌아가기").click();
    await expect(page).toHaveURL(/date=2026-12-31/);
    await expect(page.getByRole("heading", { name: "2페이지" })).toBeVisible();
    await expect(button(title + " 메뉴")).toBeVisible();
    await expect(skip).toBeVisible();
    if (i === 0) {
      await button("오늘로 돌아가기").click();
      await expect(button("오늘 약속 확인하기 메뉴")).toBeVisible();
      await page.screenshot({ path: info.outputPath("other-day.png"), animations: "disabled" });
    }
  }
  expect(actions).toEqual([]);
  expect(errors).toEqual([]);
});

test("잠금 중 일시정지와 재개가 모두 끝난 경우 진행 상태가 같아도 누적 제외 시간을 반영한다", async ({ page }) => {
  const { actions, errors, button, previous, target } = await openAfterMidnight(page, "running");
  await button("집중 중 · " + title).click();
  await expect(button(title + " 메뉴")).toContainText("15:00");
  previous.revision = 9;
  target.deviationSeconds = 180;
  target.resumeCount = 1;
  await page.evaluate(payload => {
    window.dispatchEvent(new CustomEvent("focus-hybrid-native-bridge", {
      detail: { type: "RN_FOCUS_LIVE_ACTIVITY_SNAPSHOT", payload },
    }));
  }, { dateKey: yesterday, todoId: target.id, isPaused: false, revision: 9 });
  await expect(button(title + " 메뉴")).toContainText("12:00");
  expect(actions).toEqual([]);
  expect(errors).toEqual([]);
});

test("다른 날짜에서 잠금화면 일시정지를 받으면 집중 링크와 원래 페이지의 버튼이 함께 바뀐다", async ({ page }) => {
  const { actions, errors, button, previous, target } = await openAfterMidnight(page, "running");
  await expect(button("집중 중 · " + title)).toBeVisible();
  previous.revision = 8;
  target.pausedAt = "2026-12-31T23:55:00+09:00";
  await page.evaluate(payload => {
    window.dispatchEvent(new CustomEvent("focus-hybrid-native-bridge", {
      detail: { type: "RN_FOCUS_LIVE_ACTIVITY_SNAPSHOT", payload },
    }));
  }, { dateKey: yesterday, todoId: target.id, isPaused: true, revision: 8 });
  await button("일시정지 · " + title).click({timeout: 5000});
  await expect(button(title + " 집중 재개")).toBeVisible();
  await expect(button(title + " 메뉴")).toContainText("05:00");
  expect(actions).toEqual([]);
  expect(errors).toEqual([]);
});
