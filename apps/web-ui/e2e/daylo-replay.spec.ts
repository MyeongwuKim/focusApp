import { expect, test, type Page } from "@playwright/test";

test.use({ timezoneId: "Asia/Seoul" });

/** 월요일부터 수요일까지 6건, 이번 달 10건, 올해 15건으로 기간 경계를 구분한다. */
async function openActivity(page: Page, previousDates: string[] = [], today = "12-23", onlyToday = false) {
  await page.clock.setFixedTime(new Date("2026-" + today + "T12:00:00+09:00"));
  await page.addInitScript(() => {
    const user = { id: "replay-test", email: "replay@example.test" };
    localStorage.setItem("focus-web-auth", JSON.stringify({
      state: { token: "test-token", user, provider: null, apiOrigin: location.origin }, version: 0,
    }));
    localStorage.setItem("focus-settings-guide-prompted-v1:replay-test", "1");
  });
  const titles = ["한강에서 3km 달리기", "밀린 사진 정리", "친구 생일 선물 고르기", "읽던 책 마저 읽기", "여행 사진 인화", "아침 스트레칭",
    "엄마랑 저녁 먹기", "포트폴리오 첫 장", "주말 기차표 예매", "첫 5km 달리기"];
  const dates = onlyToday ? [today] : ["12-21", "12-22", "12-23", "12-20", "11-30", ...previousDates];
  const logs = dates.map((date, index) => {
    const dateKey = "2026-" + date;
    const todos = Array.from({ length: index + 1 }, (_, order) => ({
      id: date + order, content: titles[(index * (index + 1) / 2 + order) % titles.length], order, pageId: "a", done: true,
      actualFocusSeconds: 1500, completedAt: dateKey + "T10:00:00+09:00",
    }));
    return {
      id: date, dateKey, monthKey: dateKey.slice(0, 7), todos, userId: "replay-test",
      todoCount: todos.length, doneCount: todos.length, previewTodos: [], revision: 1,
      pages: [{ id: "a", order: 0, todoCount: todos.length, doneCount: todos.length }],
    };
  });
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/envelope/")) return route.fulfill({ json: {} });
    if (url.pathname !== "/graphql") {
      return url.origin === test.info().project.use.baseURL && route.request().method() === "GET"
        ? route.continue() : route.abort();
    }
    const { query, variables } = route.request().postDataJSON();
    const send = (data: object) => route.fulfill({ json: { data } });
    if (query.includes("query RecurringTodos")) return send({ recurringTodos: [] });
    if (query.includes("query Me")) return send({ me: { id: "replay-test", email: "replay@example.test" } });
    if (query.includes("query DayloExecution")) return send({ activeFlow: null, activeTimer: null });
    if (query.includes("query ActivityDates")) return send({ activityDates: [] });
    if (query.includes("query RecapDates")) return send({ recapDates: [] });
    if (query.includes("query DailyLogsByMonth")) return send({
      dailyLogsByMonth: logs.filter(log => log.monthKey === variables.monthKey),
    });
    if (query.includes("query DailyLogByDate")) return send({
      dailyLog: logs.find(log => log.dateKey === variables.dateKey) ?? null,
    });
    if (query.includes("query TaskCollections")) return send({ taskCollections: [] });
    if (query.includes("query RoutineTemplates")) return send({ routineTemplates: [] });
    if (query.includes("query RoutineTemplateWeekdayAssignments")) return send({ routineTemplateWeekdayAssignments: [] });
    const settings = { id: "test", userId: "replay-test", pushEnabled: false, systemPermission: "default" };
    if (query.includes("query NotificationSettings")) return send({ notificationSettings: settings });
    if (query.includes("mutation UpdateNotificationSettings")) return send({ updateNotificationSettings: settings });
    return route.fulfill({ json: { errors: [{ message: "Unexpected operation" }] } });
  });
  await page.goto("/#/stats");
  const current = logs.find(log => log.dateKey === "2026-" + today)!;
  await expect(page.locator(`[data-log-date="${current.dateKey}"]:visible`)).toContainText(`${current.doneCount}/${current.todoCount}`);
}

function trackErrors(page: Page) {
  const failures: string[] = [];
  page.on("pageerror", error => failures.push(error.message));
  page.on("console", msg => { if (msg.type() === "error") failures.push(msg.text()); });
  page.on("requestfailed", request => {
    if (request.failure()?.errorText !== "net::ERR_ABORTED") failures.push(new URL(request.url()).pathname);
  });
  return failures;
}

async function capture(page: Page, name: string) {
  if (!process.env.REPLAY_CAPTURE_DIR) return;
  await page.evaluate(() => Promise.allSettled(document.getAnimations()
    .filter(animation => animation.playState === "running" && animation.effect?.getTiming().iterations === 1)
    .map(animation => animation.finished)));
  await page.screenshot({
    path: `${process.env.REPLAY_CAPTURE_DIR}/daylo-replay-${page.viewportSize()?.width}-${name}.png`,
  });
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test(`Replay ${viewport.width}px에서 기간 선택과 장면 재생 후 활동 기록으로 복귀한다`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const failures = trackErrors(page);
    await openActivity(page);
    const trigger = page.getByRole("button", { name: /Daylo Replay/i });
    await capture(page, "activity");
    await expect(page.getByText("요청 실패")).toHaveCount(0);
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "Daylo Replay" });
    const button = (name: string) => dialog.getByRole("button", { name, exact: true });
    await expect(dialog).toHaveAttribute("data-playing", "false");
    await expect(button("다음 장면")).toHaveCount(0);
    await expect(button("재생")).toBeVisible();
    await capture(page, "preview");
    await button("Kinetic").click();
    await button("재생").click();
    await button("일시정지").click();
    await expect(button("재생")).toBeVisible();
    await expect(button("월간")).toHaveAttribute("aria-pressed", "true");
    await expect(button("이전 장면")).toBeDisabled();
    await capture(page, "intro");
    await button("다음 장면").click();
    await capture(page, "done");
    await button("이전 장면").click();
    for (const [period, start, done] of [["주간", "12.21", 6], ["연간", "01.01", 15], ["월간", "12.01", 10]] as const) {
      await button(period).click();
      await expect(button(period)).toHaveAttribute("aria-pressed", "true");
      await expect(dialog).toContainText(`2026.${start} — 2026.12.23`);
      await expect(button("다음 기간")).toBeDisabled();
      await expect(dialog).toHaveAttribute("data-playing", "false");
      await button("Kinetic").click();
      await button("재생").click();
      await button("일시정지").click();
      await expect(button("다음 장면")).toBeEnabled();
      if (period !== "월간") {
        for (let i = 0; i < 10 && await button("다음 장면").isEnabled(); i++) {
          await button("다음 장면").click();
          if (await dialog.getAttribute("data-scene") === "done") break;
        }
      } else await button("다음 장면").click();
      await expect(dialog).toContainText(`${done}개를 마쳤어요.`);
    }
    for (const [scene, text] of [["focus", "4시간 10분"], ["best", "일요일에 4개"], ["days", "23일 중 4일"],
      ["highlight", "엄마랑 저녁 먹기"], ["end", "10개"]]) {
      await button("다음 장면").click();
      await expect(dialog).toHaveAttribute("data-scene", scene);
      await expect(dialog).toContainText(text);
      await capture(page, scene);
    }
    await expect(button("다시 보기")).toBeVisible();
    await expect(dialog).not.toContainText("엄마랑 저녁 먹기");
    await button("다시 보기").click();
    await button("일시정지").click();
    await expect(button("이전 장면")).toBeDisabled();
    await button("재생").click();
    await expect(button("이전 장면")).toBeEnabled({ timeout: 8500 });
    await button("닫기").click();
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeVisible();
    expect(failures).toEqual([]);
  });
}

test("모션 감소 시 수동으로 시작하고 기록 없는 기간에서 복귀한다", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openActivity(page);
  const trigger = page.getByRole("button", { name: /Daylo Replay/i });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Daylo Replay" });
  const button = (name: string) => dialog.getByRole("button", { name, exact: true });
  await expect(button("재생")).toBeVisible();
  await button("이전 기간").click();
  await button("이전 기간").click();
  await expect(dialog).toContainText("완료하거나 집중한 기록이 없어요.");
  await button("다음 기간").click();
  await expect(button("재생")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("월별로 공통 테마 네 가지를 선택해도 모션 세 가지가 순환하고 재진입하면 월간 추천으로 돌아온다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const failures = trackErrors(page);
  const tracks = new Set<string>();
  page.on("response", response => {
    if (response.ok() && response.request().resourceType() === "media") {
      tracks.add(new URL(response.url()).pathname.split("/").pop()!.toLowerCase());
    }
  });
  await openActivity(page, ["10-12", "09-20", "11-29", "10-11", "09-19"]);
  const trigger = page.getByRole("button", { name: "Daylo Replay" });
  const dialog = page.getByRole("dialog", { name: "Daylo Replay" });
  const button = (name: string) => dialog.getByRole("button", { name, exact: true });
  await trigger.click();
  await button("음악 켜기").click();
  await expect(button("음악 끄기")).toBeVisible();
  const variants = new Set<string | null>();
  const themes = [
    ["kinetic", "done", "focus", "best", "days", "highlight", "end"],
    ["midnight", "peak", "highlight", "done", "days", "streak", "end"],
    ["swiss", "done", "focus", "days", "best", "end"],
    ["editorial", "highlight", "done", "focus", "best", "end"],
  ];
  for (const [theme, ...scenes] of themes) {
    if (theme !== "kinetic") await button("이전 기간").click();
    await button(theme[0].toUpperCase() + theme.slice(1)).click();
    await expect(dialog).toHaveAttribute("data-theme-name", theme);
    await expect(dialog).toHaveAttribute("data-variant", /^[012]$/);
    await expect(dialog).toHaveAttribute("data-playing", "false");
    variants.add(await dialog.getAttribute("data-variant"));
    await capture(page, theme + "-preview");
    await button("재생").click();
    await expect.poll(() => tracks.has(theme + ".mp3")).toBe(true);
    await button("일시정지").click();
    await capture(page, theme);
    for (const scene of scenes) {
      await button("다음 장면").click();
      await expect(dialog).toHaveAttribute("data-scene", scene);
      await capture(page, theme + "-" + scene);
      expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
    await button("이전 장면").click();
  }
  expect(variants.size).toBe(3);
  expect(tracks.has("kinetic.mp3")).toBe(true);
  await button("재생").click();
  await button("다음 기간").click();
  await expect(dialog).toHaveAttribute("data-theme-name", "archive");
  await expect(dialog).toHaveAttribute("data-playing", "false");
  await expect(button("음악 끄기")).toBeVisible();
  await button("닫기").click();
  await trigger.click();
  await expect(dialog).toHaveAttribute("data-theme-name", "archive");
  await expect(dialog).toHaveAttribute("data-variant", [...variants][0]!);
  await button("음악 끄기").click();
  await expect(button("음악 켜기")).toBeVisible();
  await button("닫기").click();
  expect(failures).toEqual([]);
});

async function trackReplayAudio(page: Page) {
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this instanceof HTMLAudioElement) Object.assign(window, { replayAudio: this });
      return play.call(this);
    };
  });
  return () => page.evaluate(() => {
    const audio = (window as Window & { replayAudio?: HTMLAudioElement }).replayAudio;
    return {
      file: audio?.src.split("/").pop(), time: audio?.currentTime ?? -1, duration: audio?.duration ?? 0, paused: audio?.paused,
      uiTime: Number(document.querySelector(".rp-live")?.getAttribute("data-time")) / 1000,
      scene: document.querySelector("dialog.replay")?.getAttribute("data-scene"),
    };
  });
}

/** 실제 HTML 오디오를 그대로 재생하고 브라우저가 보고하는 재생 위치와 장면을 비교한다. */
test("실음원과 함께 Kinetic을 재생하고 정지·탐색·다시 보기 위치를 맞춘다", async ({ page }) => {
  test.setTimeout(45_000);
  const failures = trackErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const read = await trackReplayAudio(page);
  await openActivity(page);
  const dialog = page.getByRole("dialog", { name: "Daylo Replay" });
  const button = (name: string) => dialog.getByRole("button", { name, exact: true });
  await page.getByRole("button", { name: "Daylo Replay" }).click();
  await button("Kinetic").click();
  await button("음악 켜기").click();
  expect((await read()).time).toBe(-1);
  await button("재생").click();
  await expect.poll(async () => (await read()).time).toBeGreaterThan(.25);
  expect((await read()).duration).toBeCloseTo(24, 1);
  await button("일시정지").click();
  await expect.poll(async () => (await read()).paused).toBe(true);
  const animationTimes = () => dialog.locator(".rp-stage").evaluate(stage =>
    stage.getAnimations({ subtree: true }).map(animation => Number(animation.currentTime)));
  const initial = await animationTimes();
  expect(initial.length).toBeGreaterThan(0);
  const stopped = await read();
  await page.waitForTimeout(350);
  expect((await read()).time).toBeCloseTo(stopped.time, 2);
  expect(await animationTimes()).toEqual(initial);
  await button("다음 장면").click();
  await expect(dialog).toHaveAttribute("data-scene", "done");
  await button("재생").click();
  await expect.poll(async () => (await read()).time).toBeGreaterThanOrEqual(3);
  expect((await read()).time).toBeLessThan(4);
  await button("다음 장면").click();
  await expect.poll(async () => (await read()).time).toBeGreaterThanOrEqual(8);
  await button("이전 장면").click();
  await expect.poll(async () => (await read()).time).toBeLessThan(4);
  for (const [second, scene] of [[3, "done"], [8, "focus"], [11, "best"], [14, "days"], [16, "highlight"], [20, "end"]] as const) {
    await expect.poll(async () => (await read()).time, { timeout: 7_000 }).toBeGreaterThan(second + .25);
    const snapshot = await read();
    expect(snapshot.scene).toBe(scene);
    expect(Math.abs(snapshot.time - snapshot.uiTime)).toBeLessThan(.2);
  }
  const farewell = dialog.locator(".rp-farewell");
  await expect(farewell).toBeVisible();
  await expect(farewell).not.toHaveText("");
  await expect(button("다시 보기")).toBeHidden();
  await expect(dialog.getByRole("button", { name: /요약 (공유|복사)하기/ })).toBeHidden();
  await expect(button("주간")).toBeHidden();
  await expect(button("일시정지")).toBeVisible();
  await capture(page, "auto-farewell");
  await expect.poll(async () => (await read()).paused, { timeout: 6_000 }).toBe(true);
  await expect(farewell).toBeHidden();
  await expect(dialog.getByRole("button", { name: /요약 (공유|복사)하기/ })).toBeVisible();
  await expect(button("다시 보기")).toBeVisible();
  await button("다시 보기").click();
  await expect.poll(async () => (await read()).paused).toBe(false);
  expect((await read()).time).toBeLessThan(1);
  await button("닫기").click();
  await expect.poll(async () => (await read()).paused).toBe(true);
  expect(failures).toEqual([]);
});

for (const hasLogs of [false, true]) {
  test(`두 달에 걸친 주간 Replay에서 ${hasLogs ? "양쪽 기록을 합산한다" : "빈 상태를 테마 글자색으로 안내한다"}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openActivity(page, hasLogs ? ["10-26", "11-01"] : []);
    await page.getByRole("button", { name: "Daylo Replay" }).click();
    const dialog = page.getByRole("dialog", { name: "Daylo Replay" });
    const button = (name: string) => dialog.getByRole("button", { name, exact: true });
    await button("주간").click();
    for (let i = 0; i < 8; i++) await button("이전 기간").click();
    await expect(dialog).toContainText("2026.10.26 — 2026.11.01");
    if (!hasLogs) {
      const message = dialog.getByRole("status");
      await expect(message).toContainText("완료하거나 집중한 기록이 없어요.");
      await expect(message).toHaveCSS("color", await dialog.evaluate(el => getComputedStyle(el).color));
      await capture(page, "weekly-empty");
      return;
    }
    await button("재생").click();
    await button("일시정지").click();
    await expect(button("다음 장면")).toBeEnabled();
    for (let i = 0; i < 10 && await dialog.getAttribute("data-scene") !== "end"; i++) {
      await button("다음 장면").click();
    }
    await expect(dialog).toHaveAttribute("data-scene", "end");
    await expect(dialog).toContainText("13개");
  });
}

test("월 이동 시 Replay 버튼이 월간 표지 색을 유지하고 좁은 화면에서도 월 이동과 겹치지 않는다", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openActivity(page);
  const trigger = page.getByRole("button", { name: "Daylo Replay" });
  for (const month of [12, 11, 10, 9]) {
    if (month !== 12) await page.getByRole("button", { name: "이전 달", exact: true }).click();
    await expect(trigger).toHaveAttribute("data-theme-name", "archive");
    await expect(trigger.locator(".replay-play")).toHaveCSS("animation-name", "none");
    expect(await page.locator(".log-heading").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await capture(page, month + "-button");
  }
  await trigger.click();
  await expect(page.getByRole("dialog", { name: "Daylo Replay" })).toHaveAttribute("data-theme-name", "archive");
});

test("같은 기간에 표지와 곡을 바꾸고 다시 보기까지 유지한 뒤 다른 기간에서 추천으로 돌아온다", async ({ page }) => {
  const failures = trackErrors(page);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this instanceof HTMLAudioElement) document.documentElement.dataset.track = this.src.split("/").pop();
      return play.call(this);
    };
  });
  await openActivity(page);
  const trigger = page.getByRole("button", { name: "Daylo Replay" });
  const dialog = page.getByRole("dialog", { name: "Daylo Replay" });
  const button = (name: string) => dialog.getByRole("button", { name, exact: true });
  await trigger.click();
  await button("음악 켜기").click();
  await expect(button("Archive")).toHaveAttribute("aria-pressed", "true");
  for (const name of ["Midnight", "Swiss", "Kinetic", "Editorial"]) {
    await button(name).click();
    await expect(button(name)).toHaveAttribute("aria-pressed", "true");
    await expect(dialog).toHaveAttribute("data-theme-name", name.toLowerCase());
    await expect(dialog).toHaveAttribute("data-playing", "false");
    await capture(page, "pick-" + name);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  }
  await expect(page.locator("html")).not.toHaveAttribute("data-track", /.+/);
  await button("재생").click();
  await expect(page.locator("html")).toHaveAttribute("data-track", "Editorial.mp3");
  await button("일시정지").click();
  await button("다음 장면").click();
  await expect(dialog).toHaveAttribute("data-scene", "highlight");
  for (let i = 0; i < 4; i++) await button("다음 장면").click();
  await button("다시 보기").click();
  await expect(dialog).toHaveAttribute("data-theme-name", "editorial");
  await button("스타일").click();
  await expect(button("Editorial")).toHaveAttribute("aria-pressed", "true");
  await button("Swiss").click();
  await button("재생").click();
  await expect(page.locator("html")).toHaveAttribute("data-track", "Swiss.mp3");
  await button("이전 기간").click();
  await expect(button("Archive")).toHaveAttribute("aria-pressed", "true");
  await button("닫기").click();
  await trigger.click();
  await expect(button("Archive")).toHaveAttribute("aria-pressed", "true");
  expect(failures).toEqual([]);
});

test("스타일을 바꿔도 표지 높이와 선택 및 재생 버튼의 위치가 유지된다", async ({ page }) => {
  await openActivity(page);
  await page.getByRole("button", { name: "Daylo Replay" }).click();
  const dialog = page.getByRole("dialog", { name: "Daylo Replay" });
  await expect(dialog.getByRole("button", { name: "Kinetic" })).toBeVisible();
  await dialog.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  await page.addStyleTag({ content: ".replay { --native-safe-area-inset-top: 59px; --app-safe-area-bottom: 34px; }" });
  for (const [width, height] of [[390, 844], [375, 740], [320, 568], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    const bounds = await dialog.evaluate(async el => {
      const boxes = [];
      for (const button of el.querySelectorAll<HTMLButtonElement>(".rp-styles button")) {
        button.click();
        await new Promise(resolve => requestAnimationFrame(resolve));
        const rect = (selector: string) => el.querySelector(selector)!.getBoundingClientRect();
        const stage = el.querySelector(".rp-stage")!;
        for (const child of stage.children) {
          const box = child.getBoundingClientRect();
          if (box.top < rect(".rp-range").bottom - 1 || box.bottom > rect(".rp-styles").top + 1) {
            throw new Error("표지 영역 초과: " + el.getAttribute("data-theme-name"));
          }
        }
        boxes.push([rect(".rp-stage").top, rect(".rp-stage").height, rect(".rp-styles").top, rect(".rp-start").top, el.scrollHeight]);
      }
      return boxes;
    });
    await capture(page, "stable");
    for (const box of bounds) expect.soft(box).toEqual(bounds[0]);
    expect.soft(bounds[0][4]).toBeLessThanOrEqual(height + 1);
  }
});

for (const [period, style, seconds, edition] of [
  ["주간", "Pulse", 20, "progress"],
  ["월간", "Archive", 28, "progress"],
  ["연간", "Rewind", 48, "final"],
] as const) {
  test(`${period} 전용 ${style} 스타일을 먼저 추천하고 ${seconds}초 음원으로 재생한다`, async ({ page }) => {
    const failures = trackErrors(page);
    const read = await trackReplayAudio(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await openActivity(page, ["01-02", "03-11", "08-12", "10-25", "12-05", "12-12"]);
    await page.getByRole("button", { name: "Daylo Replay" }).click();
    const dialog = page.getByRole("dialog", { name: "Daylo Replay" });
    const button = (name: string) => dialog.getByRole("button", { name, exact: true });
    await button(period).click();
    const choices = dialog.getByRole("group", { name: "리플레이 스타일" }).getByRole("button");
    await expect(choices).toHaveCount(5);
    await expect(choices.first()).toHaveAccessibleName(style);
    await expect(choices.first()).toHaveAttribute("aria-pressed", "true");
    await expect(dialog).toHaveAttribute("data-theme-name", style.toLowerCase());
    await expect(dialog).toHaveAttribute("data-edition", edition);
    await expect(button("재생")).toContainText(seconds + "초");
    await capture(page, style + "-preview");
    await button("음악 켜기").click();
    expect((await read()).time).toBe(-1);
    await button("재생").click();
    await expect.poll(async () => (await read()).time).toBeGreaterThan(.45);
    const first = await read();
    expect(first.file).toBe(style + ".mp3");
    expect(first.duration).toBeCloseTo(seconds, 1);
    expect(first.scene).toBe("cover");
    expect(Math.abs(first.uiTime - first.time)).toBeLessThan(.2);
    await expect.poll(async () => (await read()).scene, { timeout: 10_000 }).not.toBe("cover");
    await button("일시정지").click();
    await expect.poll(async () => (await read()).paused).toBe(true);
    const stopped = await read();
    expect(Math.abs(stopped.uiTime - stopped.time)).toBeLessThan(.2);
    await button("이전 장면").click();
    await expect(dialog).toHaveAttribute("data-scene", "cover");
    await capture(page, style + "-cover");
    for (let i = 0; i < 15 && await button("다음 장면").isEnabled(); i++) {
      await button("다음 장면").click();
      await capture(page, style + "-" + await dialog.getAttribute("data-scene"));
      expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
    await expect(dialog).toHaveAttribute("data-scene", "end");
    await expect(dialog.locator(".rp-farewell")).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: /요약 (공유|복사)하기/ })).toBeVisible();
    await button("다시 보기").click();
    await expect.poll(async () => (await read()).paused).toBe(false);
    expect((await read()).time).toBeLessThan(1);
    await button("스타일").click();
    await expect.poll(async () => (await read()).paused).toBe(true);
    await button("Kinetic").click();
    await expect(button("재생")).toContainText("24초");
    await button(style).click();
    await expect(button("재생")).toContainText(seconds + "초");
    await button("닫기").click();
    expect(failures).toEqual([]);
  });
}

for (const [today, month, year] of [
  ["11-29", "progress", "progress"],
  ["11-30", "final", "progress"],
  ["12-01", "progress", "final"],
] as const) {
  test(`${today} 기준으로 월말 완성판과 12월 연말판을 구분한다`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openActivity(page, ["10-03", "11-29", "12-01"], today);
    await page.getByRole("button", { name: "Daylo Replay" }).click();
    const dialog = page.getByRole("dialog", { name: "Daylo Replay" });
    const button = (name: string) => dialog.getByRole("button", { name, exact: true });
    for (const [period, edition] of [["월간", month], ["연간", year], ["주간", "progress"]] as const) {
      await button(period).click();
      await expect(button("재생")).toBeVisible();
      await expect(dialog).toHaveAttribute("data-edition", edition);
      await expect(dialog).toHaveAttribute("data-playing", "false");
      await capture(page, today + "-" + period);
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    }
    await button("월간").click();
    await button("이전 기간").click();
    await expect(button("재생")).toBeVisible();
    await expect(dialog).toHaveAttribute("data-edition", "final");
  });
}

for (const [today, file] of [["06-12", "Interlude.mp3"], ["12-10", "Finale.mp3"]] as const) {
  test(`하루 기록으로 연간 회고를 열면 ${file} 편집본을 사용한다`, async ({ page }) => {
    const read = await trackReplayAudio(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await openActivity(page, [], today, true);
    await page.getByRole("button", { name: "Daylo Replay" }).click();
    const dialog = page.getByRole("dialog", { name: "Daylo Replay" });
    const button = (name: string) => dialog.getByRole("button", { name, exact: true });
    await button("연간").click();
    await expect(button("재생")).toContainText("24초");
    await button("음악 켜기").click();
    await button("재생").click();
    await expect.poll(async () => (await read()).time).toBeGreaterThan(.25);
    expect((await read()).file).toBe(file);
    expect((await read()).duration).toBeCloseTo(24, 1);
    await button("일시정지").click();
    const chapters = [];
    while (chapters.length < 12 && await button("다음 장면").isEnabled()) {
      await button("다음 장면").click();
      chapters.push(await dialog.getAttribute("data-scene"));
    }
    expect(chapters.at(-1)).toBe("end");
    expect(chapters.includes("credits")).toBe(today === "12-10");
  });
}

test("말투를 바꾸면 기본 대본이 달라지고 유쾌한 연간 회고에만 시상이 나온다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openActivity(page, ["01-11", "03-14", "07-28", "10-23"]);
  await page.getByRole("button", { name: "Daylo Replay" }).click();
  const dialog = page.getByRole("dialog", { name: "Daylo Replay" });
  const button = (name: string) => dialog.getByRole("button", { name, exact: true });
  await button("연간").click();
  const tones = ["담백한", "유쾌한", "따뜻한", "시크한"];
  const lines = new Set<string>();
  for (const tone of tones) {
    await button(tone).click();
    for (const name of tones) await expect(button(name)).toHaveAttribute("aria-pressed", String(tone === name));
    await capture(page, "tone-" + tone);
    await button("재생").click();
    await button("일시정지").click();
    const narration = dialog.locator(".rp-narration");
    await expect(narration).toBeVisible();
    lines.add(await narration.innerText());
    if (tone === "유쾌한" || tone === "담백한") {
      let awarded = false;
      for (let i = 0; i < 14 && await button("다음 장면").isEnabled(); i++) {
        if (await dialog.locator(".rp-award").isVisible()) {
          await capture(page, "year-award");
          awarded = true;
          break;
        }
        await button("다음 장면").click();
      }
      expect(awarded).toBe(tone === "유쾌한");
    }
    await button("스타일").click();
  }
  expect(lines.size).toBe(4);
});

test("AI 대본은 동의 후에만 일별 집계와 장면 시간을 보내고 빈 장면은 기본 대본을 유지한다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openActivity(page);
  const requests: { chapter: string; ms: number }[][] = [];
  const line = "이번 한 주도 잘 걸어왔어요.";
  await page.route("**/api/replay/script", route => {
    const request = route.request();
    expect(request.method()).toBe("POST");
    const body = request.postDataJSON();
    expect(body).toEqual({
      consent: true, period: "week", start: "2026-12-21", end: "2026-12-23",
      style: "pulse", tone: "warm",
      days: [{ done: 1, seconds: 1500 }, { done: 2, seconds: 3000 }, { done: 3, seconds: 4500 }],
      slots: expect.any(Array),
    });
    expect(body.slots[0].chapter).toBe("cover");
    for (const slot of body.slots) {
      expect(slot).toEqual({ chapter: expect.stringMatching(/^[a-z]+$/), ms: expect.any(Number) });
      expect(slot.ms).toBeGreaterThan(0);
    }
    requests.push(body.slots);
    return route.fulfill({ json: { lines: [{ chapter: "cover", text: line }] } });
  });
  await page.getByRole("button", { name: "Daylo Replay" }).click();
  const replay = page.getByRole("dialog", { name: "Daylo Replay" });
  const button = (name: string) => replay.getByRole("button", { name, exact: true });
  await button("주간").click();
  await button("따뜻한").click();
  const confirm = page.getByRole("dialog", { name: "AI 대본 만들기" });
  await button("AI 대본").click();
  await expect(confirm).toBeVisible();
  await capture(page, "ai-confirm");
  await page.keyboard.press("Escape");
  await expect(confirm).toBeHidden();
  await expect(button("따뜻한")).toHaveAttribute("aria-pressed", "true");
  await button("AI 대본").click();
  await confirm.getByRole("button", { name: "취소" }).click();
  await expect(confirm).toBeHidden();
  await button("AI 대본").click();
  expect(requests).toHaveLength(0);
  await confirm.getByRole("button", { name: "동의하고 만들기" }).click();
  await expect(replay).toContainText("AI 적용됨");
  expect(requests).toHaveLength(1);
  await button("재생").click();
  await button("일시정지").click();
  const narration = replay.locator(".rp-narration");
  await expect(narration).toContainText(line);
  await button("다음 장면").click();
  await expect(narration).toBeVisible();
  await expect(narration).not.toHaveText("");
  await expect(narration).not.toContainText(line);
  await button("스타일").click();
  await button("시크한").click();
  await expect(replay).not.toContainText("AI 적용됨");
  await button("재생").click();
  await expect(narration).not.toContainText(line);
  expect(requests).toHaveLength(1);
});

test("AI 대본 요청 실패 후에도 기본 대본으로 재생할 수 있다", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openActivity(page);
  let requests = 0;
  await page.route("**/api/replay/script", route => {
    requests++;
    return route.fulfill({ status: 503, json: { error: "unavailable" } });
  });
  await page.getByRole("button", { name: "Daylo Replay" }).click();
  const replay = page.getByRole("dialog", { name: "Daylo Replay" });
  await replay.getByRole("button", { name: "AI 대본", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: "AI 대본 만들기" });
  await confirm.getByRole("button", { name: "동의하고 만들기" }).click();
  await expect(replay).toContainText("기본 대본으로 볼 수 있어요.");
  await capture(page, "ai-fallback");
  await replay.getByRole("button", { name: "재생", exact: true }).click();
  await expect(replay.locator(".rp-narration")).toBeVisible();
  expect(requests).toBe(1);
});
