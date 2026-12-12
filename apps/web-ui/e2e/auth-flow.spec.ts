import { expect, test, type Page } from "@playwright/test";

async function installIosBridge(page: Page, holdResponse = false) {
  // 브라우저에서는 file: 런타임 판별 모듈만 대체하고 실제 화면과 브릿지 요청/응답을 사용한다.
  await page.route("**/src/utils/runtimeEnvironment.ts*", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      export const getNativePlatform = () => 'ios';
      export const isNativeWebViewRuntime = () => true;
      export const getNativeWebViewBridge = () => window.ReactNativeWebView;
    `,
  }));
  await page.addInitScript(hold => {
    Object.assign(window, {
      __HYBRID_GOOGLE_LOGIN__: true,
      ReactNativeWebView: {
        postMessage(raw: string) {
          const { type, requestId } = JSON.parse(raw);
          if (!/^REST_AUTH_(GOOGLE|APPLE)_LOGIN_REQUEST$/.test(type)) return;
          const payload = type.includes("GOOGLE")
            ? { ok: false, error: "GOOGLE_NATIVE_LOGIN_CANCELLED" }
            : { ok: true, token: "test-session" };
          document.documentElement.dataset.loginCount = String(Number(document.documentElement.dataset.loginCount ?? 0) + 1);
          const respond = () => window.dispatchEvent(new CustomEvent("focus-hybrid-native-bridge", {
            detail: { requestId, type: type.replace("_REQUEST", "_RESULT"), payload },
          }));
          if (hold) window.addEventListener("qa-auth-response", respond, { once: true });
          else setTimeout(respond, 100);
        },
      },
    });
  }, holdResponse);
}

function runningFlow(page: Page) {
  return page.locator(".login-flow").evaluate(el => el.getAnimations({ subtree: true }).filter(a => a.playState === "running").length);
}

test.describe("auth flow", () => {
  // 테스트 토큰이 실제 인증 서버로 전송되지 않도록 모든 GraphQL 응답을 격리한다.
  test.beforeEach(async ({ page }) => {
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (["127.0.0.1", "localhost"].includes(url.hostname) && !/^\/(graphql|api|auth|daily-logs?)(?:\/|$)/.test(url.pathname)) return route.continue();
      return route.abort("blockedbyclient");
    });
    await page.route("**/graphql", route => route.fulfill({ status: 401, json: { errors: [{ message: "Unauthorized" }] } }));
  });

  test("로그인 없이 캘린더 진입 시 로그인 페이지로 이동", async ({ page }) => {
    await page.goto("/#/calendar");

    await expect(page).toHaveURL(/#\/login$/);
    await expect(page.getByRole("heading", { name: "로그인" })).toBeVisible();
  });

  test("브라우저는 외부 로그인 링크 없이 iOS 앱을 안내한다", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/#/login");

    await expect(page.getByText("Daylo iOS 앱에서 로그인해 주세요.")).toBeVisible();
    await expect(page.getByRole("link")).toHaveCount(0);
    await expect(page.getByRole("button")).toHaveCount(0);
    const loaded = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].some(face => face.family.replaceAll('"', "") === "Pretendard Variable" && face.status === "loaded");
    });
    expect(loaded).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("login.png") });
  });

  test("iOS 브릿지에서 두 로그인만 제공하며 Google 취소 후 Apple로 재시도할 수 있다", async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installIosBridge(page);
    await page.goto("/#/login");
    await expect(page.getByRole("button")).toHaveText(["Apple로 로그인", "Google로 로그인"]);
    await expect(page.getByRole("link")).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: info.outputPath("ios-login.png") });
    await page.getByRole("button", { name: "Google로 로그인" }).click();
    await expect(page.getByRole("button", { name: "Apple로 로그인" })).toBeEnabled();
    await expect(page.getByRole("alert")).toHaveCount(0);
    const preview = await page.locator(".login-flow").evaluateHandle(el => el);
    const expired = page.waitForResponse(r => r.url().endsWith("/graphql") && r.status() === 401);
    await page.getByRole("button", { name: "Apple로 로그인" }).click();
    await expired;
    expect(await preview.evaluate(el => el.isConnected || el.getAnimations({ subtree: true }).some(a => a.playState === "running"))).toBe(false);
    await preview.dispose();
    await expect(page).toHaveURL(/#\/login$/);
    await expect(page.getByRole("button", { name: "Google로 로그인" })).toBeEnabled();
  });

  for (const [width, height, inset, mode] of [
    [320, 568, 0, "light"], [390, 844, 34, "light"], [430, 932, 34, "dark"], [1440, 900, 0, "light"],
  ] as const) {
    test(`정적 Flow와 로그인 버튼 배치 ${width}×${height} ${mode}`, async ({ page }, info) => {
      await installIosBridge(page);
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: "reduce", colorScheme: mode });
      await page.addInitScript(mode => localStorage.setItem("daylo.style.v1", JSON.stringify({ preset: "original", mode })), mode);
      await page.goto("/#/login");
      await page.addStyleTag({ content: `:root { --native-safe-area-inset-bottom: ${inset}px !important }` });
      await expect(page.locator("html")).toHaveAttribute("data-scheme", mode);
      await expect(page.locator(".login-flow-title")).toHaveText(["밥 먹기", "책 읽기", "잠자기"]);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: info.outputPath(`flow-${width}.png`) });
      expect(await runningFlow(page)).toBe(0);
      const items = page.locator(".daylo-login-brand, .login-flow-page, .daylo-login-button");
      await expect(items).toHaveCount(4);
      const boxes = await items.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
      for (const [index, box] of boxes.entries()) {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(width);
        expect(box.top).toBeGreaterThanOrEqual(boxes[index - 1]?.bottom ?? 0);
      }
      const [, , apple, google] = boxes;
      expect(google.bottom).toBeLessThanOrEqual(height - inset);
      expect(google.height).toBeGreaterThanOrEqual(44);
      expect(apple).toMatchObject({ left: google.left, height: google.height, width: google.width });
    });
  }

  test("로컬 Flow가 한 주기 후 문장을 교체하며 외부 요청을 보내지 않는다", async ({ page }, info) => {
    await installIosBridge(page);
    await page.setViewportSize({ width: 390, height: 844 });
    const requests: string[] = [];
    page.on("request", req => {
      if (req.method() === "POST" || req.url().includes("openai.com")) requests.push(req.method());
    });
    await page.goto("/#/login");
    const source = page.locator(".login-flow-source");
    await expect(source).toBeVisible();
    const start = Date.now();
    await expect.poll(() => runningFlow(page)).toBeGreaterThan(0);
    await expect(source).toHaveText("집에 가서 밥 먹고 책 읽다가 자야지.");
    const letters = source.locator(".login-flow-char");
    await expect(letters.nth(7)).toHaveCSS("opacity", "1");
    await expect(letters.last()).toHaveCSS("opacity", "0");
    await page.screenshot({ path: info.outputPath("typing.png") });
    const phrases = source.locator(".login-flow-phrase");
    await expect.poll(() => phrases.evaluateAll(nodes =>
      nodes.filter(node => getComputedStyle(node).backgroundColor === "rgb(234, 230, 252)").length),
      { intervals: [100] }).toBe(3);
    await page.screenshot({ path: info.outputPath("highlight.png") });
    await expect(source.locator(".login-flow-context").first()).toHaveCSS("opacity", "0");
    await expect(page.locator(".login-flow-title").last()).toHaveCSS("opacity", "1");
    await expect(page.locator(".login-flow-check").last()).toHaveCSS("opacity", "1");
    await expect(phrases.last()).toHaveCSS("opacity", "0");
    await page.screenshot({ path: info.outputPath("checklist.png") });
    await expect(source).toContainText("아침에");
    expect(Date.now() - start).toBeGreaterThan(6500);
    expect(Date.now() - start).toBeLessThan(10500);
    expect(requests).toEqual([]);
  });

  test("백그라운드와 인증 대기 중에는 Flow가 멈추고 연속 탭도 한 번만 전달된다", async ({ page }) => {
    await installIosBridge(page, true);
    await page.goto("/#/login");
    await expect.poll(() => runningFlow(page)).toBeGreaterThan(0);
    for (const hidden of [true, false]) {
      await page.evaluate(hidden => {
        Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
        Object.defineProperty(document, "visibilityState", { configurable: true, value: hidden ? "hidden" : "visible" });
        document.dispatchEvent(new Event("visibilitychange"));
      }, hidden);
      await expect.poll(async () => (await runningFlow(page)) > 0).toBe(!hidden);
    }
    // WebView가 문서 가시성을 바꾸지 않고 앱 상태만 알리는 경우도 확인한다.
    for (const state of ["background", "active"]) {
      await page.evaluate(state => window.dispatchEvent(new CustomEvent("focus-hybrid-native-bridge", {
        detail: { type: "RN_APP_STATE_CHANGED", payload: { state } },
      })), state);
      await expect.poll(async () => (await runningFlow(page)) > 0).toBe(state === "active");
    }
    const actions = page.locator(".daylo-login-actions");
    const bounds = await actions.boundingBox();
    const buttons = page.locator(".daylo-login-button");
    await buttons.evaluateAll(nodes => {
      for (const node of [...nodes, ...nodes].reverse()) (node as HTMLButtonElement).click();
    });
    await expect(buttons.first()).toBeDisabled();
    await expect(buttons.last()).toBeDisabled();
    await expect.poll(() => runningFlow(page)).toBe(0);
    expect(await actions.boundingBox()).toEqual(bounds);
    await expect(page.locator("html")).toHaveAttribute("data-login-count", "1");
    await page.evaluate(() => window.dispatchEvent(new Event("qa-auth-response")));
    await expect(buttons.first()).toBeEnabled();
    await expect.poll(() => runningFlow(page)).toBeGreaterThan(0);
  });

  test("저장된 세션이 401이면 홈에서 로그인으로 돌아가고 새로고침해도 유지된다", async ({ page }) => {
    await page.addInitScript(() => {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      localStorage.setItem("focus-web-auth", JSON.stringify({
        state: { token: "expired-test", user: { id: "test" }, apiOrigin: location.origin }, version: 0,
      }));
    });
    const operations: string[] = [];
    await page.route("**/graphql", async route => {
      const query = route.request().postDataJSON().query as string;
      operations.push(query.match(/(?:query|mutation)\s+(\w+)/)?.[1] ?? "unknown");
      await route.fallback();
    });
    const unauthorized = page.waitForResponse(r => r.url().endsWith("/graphql") && r.status() === 401);
    await page.goto("/#/date-tasks");
    await unauthorized;
    await expect(page).toHaveURL(/#\/login$/);
    await expect(page.getByRole("heading", { name: "로그인" })).toBeVisible();
    expect([...new Set(operations)]).toEqual(["Me"]);
    await page.reload();
    await expect(page.getByRole("heading", { name: "로그인" })).toBeVisible();
  });

  test("종료된 웹 콜백은 URL의 토큰을 저장하거나 서버에 전달하지 않는다", async ({ page }) => {
    const requests: string[] = [];
    page.on("request", request => {
      if (request.url().endsWith("/graphql")) requests.push("graphql");
    });
    await page.goto("/#/auth/callback?token=e2e-token");

    await expect(page).toHaveURL(/#\/login$/);
    await expect(page.getByRole("heading", { name: "로그인" })).toBeVisible();
    expect(requests).toEqual([]);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("focus-web-auth") ?? "{}").state?.token)).toBeFalsy();
  });
});
