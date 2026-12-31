import { expect, test, type Page, type TestInfo } from "@playwright/test";
import type { DailyLogPayload, DailyLogTodo } from "../src/api/dailyLogApi";
import type { CreateThoughtInput, ThoughtRecord, ThoughtResult } from "../src/api/thoughtApi";

const source = "밥 먹고 책 읽기";
const tomorrowSource = "내일 빨래하고 지금 책 읽기";
const correction = "집에서 자야지 아니 밥먹고 자야지";
const laterSource = "파리 여행가야지";
const parisTitle = "파리 여행 가기";
const firstStep = "파리 항공권 가격 알아보기";
const planSource = "집에가서 밥먹고 내일 포트폴리오 만들어야지. 파리 여행가야지.";
const mixedSource = "집에 가서 밥 먹고 빨래해야지. 그리고 파리 여행도 가야겠다. 요즘 좀 피곤하네.";
const inferredSource = "도서 검색 결과 레이아웃 스크롤되어서 어색함";
const inferredTitle = "도서 검색 결과 레이아웃의 스크롤 동작 개선하기";
const mixedInference = `장보기. ${inferredSource}. 내일 운동해야지.`;
const bulkInference = `장보기. ${inferredSource}. 운동해야지.`;
const travelSource = "오늘 제주 여행 준비해야지. 첫날 동선이 좀 애매하네.";
const travelTitles = ["렌터카 예약하기", "여행자 보험 가입하기"];
const historyHeading = "지난번에는 이것도 했어요";
const legacyText = "이전에 남긴 메모";
const todayDate = new Date();
function dateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
async function applyDate(page:Page, key:string) {
  const calendar = page.getByRole("dialog", { name:"날짜 선택" });
  const displayedMonth = await calendar.getByLabel("연월 이동").inputValue();
  if (key.slice(0, 7) !== displayedMonth) await calendar.getByLabel("다음 달").click();
  await calendar.getByLabel(key).click();
  await calendar.getByRole("button", {name:/일 적용$/}).click();
}
const today = dateKey(todayDate);
const tomorrow = dateKey(new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate() + 1));

function todo(id: string, pageId: string, content: string, order: number): DailyLogTodo {
  return { id, pageId, content, order, taskId: null, titleSnapshot: null, done: false, startedAt: null,
    scheduledStartAt: null, targetFocusMinutes: null, pausedAt: null, completedAt: null, deviationSeconds: 0,
    resumeCount: 0, actualFocusSeconds: null, muteReminderDateKey: null };
}

async function screenshot(page: Page, info: TestInfo, name: string) {
  await page.evaluate(async () => { await document.fonts.ready; });
  await page.screenshot({ path: info.outputPath(`${name}.png`), animations: name.startsWith("later-") || name.startsWith("plan-") || name === "mixed-updated" ? "disabled" : "allow" });
}
async function assertPretendard(page: Page) {
  const font = await page.evaluate(async () => {
    await document.fonts.ready;
    return {
      registered: [...document.fonts].some(face => face.family.replaceAll('"', "") === "Pretendard Variable" && face.status === "loaded"),
      available: document.fonts.check('16px "Pretendard Variable"', "한글 Daylo"),
    };
  });
  expect(font).toEqual({ registered: true, available: true });
}

/** GraphQL 경계에만 테스트 데이터를 제공한다. 외부 API나 브라우저 데이터의 실제 계정은 사용하지 않는다. */
async function setup(page: Page, options: { failCreate?: boolean; failFirstConvert?: boolean; holdConvert?: boolean; holdCreate?: boolean } = {}) {
  const logs = new Map<string, DailyLogPayload>();
  const later = {
    offline: false, aiUnavailable: false, duplicate: false,
    resolutions: [] as Record<string, unknown>[],
    suggestions: [] as Record<string, unknown>[],
  };
  const suggestionCache = new Map<string, string>();
  const records = new Map<string, ThoughtRecord>();
  const calls: { name: string; input?: CreateThoughtInput; id?: string; choices?: unknown; includeHistory?: boolean }[] = [];
  const errors: string[] = [];
  const unexpectedRequests: string[] = [];
  const unknownQueries: string[] = [];
  const createdAt = new Date().toISOString();
  const legacy: ThoughtRecord = {
    id: "legacy:note", clientRecordId: null, sourceText: `<p>${legacyText}</p>`, recordedDateKey: today,
    targetDateKey: today, targetPageId: null, mode: "current", state: "legacy", errorCode: null, createdAt,
    results: [], affectedDates: [],
  };
  let release: () => void = () => { /* hold disabled */ };
  const gate = new Promise<void>(resolve => { release = resolve; });
  let firstConvert = true;
  const getLog = (date: string) => {
    if (!logs.has(date)) {
      logs.set(date, { dateKey: date, memo: null, restAccumulatedSeconds: 0, restStartedAt: null, revision: 0, pages: [], todos: [] });
    }
    return logs.get(date)!;
  };
  const createPage = (date: string, id: string) => {
    const log = getLog(date);
    if (!log.pages!.some(value => value.id === id)) {
      log.pages!.push({ id, order: log.pages!.length, createdAt, todoCount: 0, doneCount: 0 });
    }
    return id;
  };
  const updateCounts = (log: DailyLogPayload) => {
    log.revision = (log.revision ?? 0) + 1;
    for (const p of log.pages ?? []) {
      p.todoCount = log.todos.filter(t => t.pageId === p.id).length;
      p.doneCount = log.todos.filter(t => t.pageId === p.id && t.done).length;
    }
  };
  createPage(today, "page-a");
  createPage(today, "page-b");
  getLog(today).todos.push(todo("existing-a", "page-a", "기존 할 일", 0), todo("existing-b", "page-b", "다음 페이지 할 일", 1));
  updateCounts(getLog(today));

  const resultFor = (record: ThoughtRecord): ThoughtResult[] => {
    const candidate = (phrase: string, title: string, todoId: string, explicitDate: string | null = null): ThoughtResult => {
      const start = record.sourceText.indexOf(phrase);
      return { title, start, end: start + phrase.length, dateKey: explicitDate ?? today, explicitDate, pageId: "page-a", todoId, status: "created" };
    };
    if (record.sourceText === travelSource) return [
      candidate("오늘 제주 여행 준비해야지", "제주 여행 준비하기", "thought-trip", today),
      { ...candidate("첫날 동선이 좀 애매하네", "첫날 이동 경로 다시 짜기", "thought-route"), classification: "inferred" },
    ];
    if (record.sourceText === mixedInference || record.sourceText === bulkInference || record.sourceText === inferredSource) {
      const suggestion = { ...candidate(inferredSource, inferredTitle, "thought-scroll"), classification: "inferred" as const };
      return record.sourceText === inferredSource ? [suggestion] : [
        candidate("장보기", "장보기", "thought-shop"),
        suggestion,
        record.sourceText === bulkInference ? candidate("운동해야지", "운동하기", "thought-exercise")
          : candidate("내일 운동해야지", "운동하기", "thought-exercise", tomorrow),
      ];
    }
    if (record.sourceText === planSource) return [
      candidate("밥먹고", "밥 먹기", "thought-meal"),
      candidate("내일 포트폴리오 만들어야지", "포트폴리오 만들기", "thought-portfolio", tomorrow),
      candidate(laterSource, "파리 여행 가기", "thought-paris"),
    ];
    if (record.sourceText === laterSource) return [candidate(laterSource, "파리 여행 가기", "thought-paris")];
    if (record.sourceText === mixedSource) return [
      candidate("밥 먹고", "밥 먹기", "thought-meal"),
      candidate("빨래해야지", "빨래하기", "thought-laundry"),
      candidate("파리 여행도 가야겠다", "파리 여행 가기", "thought-paris"),
    ];
    if (record.sourceText === correction) {
      return [
        { title: "밥 먹기", start: correction.indexOf("밥먹고"), end: correction.indexOf("밥먹고") + 3, dateKey: today, pageId: "page-a", todoId: "thought-meal", status: "created" },
        { title: "잠자기", start: correction.lastIndexOf("자야지"), end: correction.length, dateKey: today, pageId: "page-a", todoId: "thought-sleep", status: "created" },
      ];
    }
    if (record.sourceText === tomorrowSource) {
      return [
        { title: "빨래하기", start: 0, end: 7, dateKey: tomorrow, explicitDate: tomorrow, pageId: "page-tomorrow", todoId: "thought-tomorrow", status: "created" },
        { title: "책 읽기", start: tomorrowSource.indexOf("책"), end: tomorrowSource.length, dateKey: today, pageId: "page-new", todoId: "thought-new", status: "created" },
      ];
    }
    if (record.sourceText === source) {
      return [
        { title: "밥 먹기", start: 0, end: 4, dateKey: today, pageId: record.targetPageId ?? "page-a", todoId: "thought-meal", status: "created" },
        { title: "책 읽기", start: 5, end: 9, dateKey: today, pageId: record.targetPageId ?? "page-a", todoId: "thought-book", status: "created" },
      ];
    }
    return [];
  };
  const commit = (record: ThoughtRecord, choices: string[]) => {
    const history = (records.get(record.id)?.historySuggestions ?? []).map((item, index): ThoughtResult => ({
      ...item, pageId: "page-a", todoId: "thought-history-" + index, status: "created",
    }));
    const results = [...resultFor(record), ...history].flatMap<ThoughtResult>((r, index) => {
      if (choices[index] === "exclude" || choices[index] === undefined) return [];
      if (choices[index] === "later") return [{ ...r, status: "later", todoId: null, pageId: null }];
      return [{ ...r, dateKey: choices[index] }];
    });
    const created = results.filter(r => r.status === "created");
    for (const r of created) {
      const date = r.dateKey;
      const pageId = createPage(date, r.pageId!);
      const log = getLog(date);
      if (!log.todos.some(item => item.id === r.todoId)) log.todos.push(todo(r.todoId!, pageId, r.title, log.todos.length));
      updateCounts(log);
    }
    const committed: ThoughtRecord = { ...record, historySuggestions: [], results, state: created.length ? "committed" : "no_tasks",
      affectedDates: [...new Set(created.map(r => r.dateKey))] };
    records.set(record.id, committed);
    return committed;
  };

  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.addInitScript(() => {
    window.localStorage.setItem("focus-web-auth", JSON.stringify({ state: { token: "qa-fixture-only", user: { id: "qa-fixture-user", email: "qa@example.test" }, provider: null, apiOrigin: window.location.origin }, version: 0 }));
    window.localStorage.setItem("focus-settings-guide-prompted-v1:qa-fixture-user", "1");
  });
  // 외부 요청은 진행하지 않으며 GraphQL은 운영 주소 여부와 관계없이 아래에서 완전히 가로챈다.
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (["127.0.0.1", "localhost"].includes(url.hostname) && !/^\/(graphql|api|auth|daily-logs?)(?:\/|$)/.test(url.pathname)) return route.continue();
    unexpectedRequests.push(url.hostname + url.pathname);
    return route.abort("blockedbyclient");
  });
  await page.route("**/graphql", async route => {
    const { query, variables } = route.request().postDataJSON() as { query: string; variables?: Record<string, unknown> };
    const name = /(query|mutation)\s+(\w+)/.exec(query)?.[2] ?? "Unknown";
    const input = variables?.input as CreateThoughtInput | undefined;
    const id = variables?.id as string | undefined;
    const includeHistory = variables?.includeHistory === true || /includeHistory:\s*true/.test(query);
    calls.push({ name, input, id, choices: variables?.choices, includeHistory });
    const date = String(variables?.dateKey ?? today);
    const send = (data: Record<string, unknown>) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data }) });
    const fail = (message: string) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ errors: [{ message }] }) });
    if (name === "DayloRenewalEnabled") return send({ dayloRenewalEnabled: true });
    if (name === "Me") return send({ me: { id: "qa-fixture-user", email: "qa@example.test" } });
    if (name === "RecurringTodos") return send({ recurringTodos: [] });
    if (name === "DayloExecution") return send({ activeFlow: null, activeTimer: null });
    if (name === "DailyLogByDate") return send({ dailyLog: getLog(date) });
    if (name === "DailyLogsByMonth") return send({ dailyLogsByMonth: [...logs.values()].filter(l => l.dateKey.startsWith(String(variables?.monthKey))).map(l => ({ ...l, id: `day-${l.dateKey}`, userId: "qa-fixture-user", monthKey: l.dateKey.slice(0, 7), todoCount: l.todos.length, doneCount: l.todos.filter(t => t.done).length, previewTodos: l.todos.map(t => t.content) })) });
    if (name === "ActivityDates") return send({ activityDates: [today] });
    if (name === "RecapDates") return send({ recapDates: [] });
    if (name === "DailyRecap") return send({ dailyRecap: null });
    if (name === "TodoCarries") return send({ todoCarries: [] });
    if (name === "PageCompletionActivity") return send({ pageCompletionActivity: [], pageCompletionTotal: 0 });
    if (name === "NotificationSettings") return send({ notificationSettings: { id: "settings", userId: "qa-fixture-user", pushEnabled: false, intervalMinutes: 30, activeStartTime: "09:00", activeEndTime: "18:00", dayMode: "everyday", typeRestEnd: true, typeIncomplete: true, typeFocusStart: true, tone: "soft", systemPermission: "default", lastEmptyTodoReminderDate: null, createdAt, updatedAt: createdAt } });
    if (name === "TaskCollections") return send({ taskCollections: [] });
    if (name === "UpdateNotificationSettings") return send({ updateNotificationSettings: { id: "settings", userId: "qa-fixture-user", pushEnabled: false } });
    if (name === "RoutineTemplates") return send({ routineTemplates: [] });
    if (name === "RoutineTemplateWeekdayAssignments") return send({ routineTemplateWeekdayAssignments: [] });
    if (name === "AddTodoToPage") {
      const { dateKey, pageId, content } = variables?.input as { dateKey: string; pageId: string; content: string };
      const log = getLog(dateKey);
      log.todos.push(todo("manual-result", pageId, content, log.todos.length));
      updateCounts(log);
      return send({ addTodoToPage: log });
    }
    if (name === "CreateThought" && input) {
      if (options.holdCreate) await gate;
      if (options.failCreate) return fail("저장 응답 오류");
      const existing = [...records.values()].find(record => record.clientRecordId === input.clientRecordId);
      const record: ThoughtRecord = existing ?? { ...input, id: `record-${records.size + 1}`, state: "saved", createdAt, results: [], affectedDates: [], errorCode: null };
      records.set(record.id, record);
      return send({ createThought: record });
    }
    if (name === "ConvertThought" && id) {
      const record = records.get(id)!;
      const planning = (variables?.manualPlanning || /manualPlanning:\s*true/.test(query)) && /\bexplicitDate\b/.test(query);
      if (options.failFirstConvert && firstConvert) {
        firstConvert = false;
        const failed: ThoughtRecord = { ...record, state: "failed", errorCode: "AI_TIMEOUT" };
        records.set(id, failed);
        return send({ convertThought: failed });
      }
      if (options.holdConvert) {
        await gate;
        // 취소 이후 늦게 도착한 응답은 서버에서 생성하지 않고 클라이언트에 오래된 처리 결과만 전달하는 모의 경합이다.
        if (records.get(id)?.state === "cancelled") return send({ convertThought: { ...record, state: "committed", results: resultFor(record), affectedDates: [today] } });
      }
      if (!planning) return fail("INVALID_THOUGHT");
      const candidates = resultFor(record);
      const reviewEmpty = variables?.reviewEmpty === true || /reviewEmpty:\s*true/.test(query);
      if (!candidates.length && !reviewEmpty) return send({ convertThought: commit(record, []) });
      const review: ThoughtRecord = { ...record, state: "review", errorCode: null, results: candidates.map(r =>
        ({ ...r, classification: r.classification ?? "action", explicitDate: r.explicitDate ?? null, pageId: null, todoId: null, status: "proposed" })) };
      // 과거 추천은 원문 구간과 분리된 별도 배열이고, 선택을 확정하기 전까지는 할 일이 아니다.
      const historySuggestions = includeHistory && record.sourceText === travelSource
        ? travelTitles.map((title, index) => {
          const offset = record.sourceText.length + 1 + index;
          return { title, start: offset, end: offset, dateKey: today, explicitDate: null, historyDateKey: "2025-05-21",
            status: "proposed" as const, pageId: null, todoId: null, classification: "inferred" as const };
        }) : [];
      records.set(id, { ...review, historySuggestions });
      return send({ convertThought: query.includes("historySuggestions") && query.includes("historyDateKey")
        ? records.get(id) : review });
    }
    if (name === "ConfirmThought" && id) {
      const saved = records.get(id)!;
      if (saved.state !== "review") return send({ confirmThought: saved });
      const choices = variables?.choices;
      const expected = [saved.results.length, saved.results.length + (saved.historySuggestions?.length ?? 0)];
      if (!Array.isArray(choices) || !expected.includes(choices.length) || !/choices:\s*\$choices/.test(query)) return fail("INVALID_THOUGHT");
      if (choices.some(value => !/^(later|exclude|\d{4}-\d{2}-\d{2})$/.test(value))) return fail("INVALID_THOUGHT");
      return send({ confirmThought: commit(saved, choices) });
    }
    if (name === "ThoughtConversionStatus" && id) {
      const record = records.get(id);
      return send({ thoughtConversionStatus: query.includes("historySuggestions") ? record : { ...record, historySuggestions: undefined } });
    }
    if (name === "CancelThoughtConversion" && id) {
      const record: ThoughtRecord = { ...records.get(id)!, state: "cancelled", results: [] };
      records.set(id, record);
      return send({ cancelThoughtConversion: record });
    }
    if (name === "UndoThoughtConversion" && id) {
      const record = records.get(id)!;
      for (const r of record.results) {
        if (r.status !== "created") continue;
        const log = getLog(r.dateKey);
        log.todos = log.todos.filter(t => t.id !== r.todoId); updateCounts(log);
      }
      const undone: ThoughtRecord = { ...record, state: "undone", results: record.results.map(r => r.status === "created" ? { ...r, status: "undone" } : r) };
      records.set(id, undone);
      return send({ undoThoughtConversion: undone });
    }
    if (name === "LaterThoughts") {
      if (later.offline) return fail("LATER_UNAVAILABLE");
      const items = [...records.values()].flatMap(record => record.results
        .filter(item => item.status === "later")
        .map(({ title, start }) => ({
          recordId: record.id, start, title, recordedDateKey: record.recordedDateKey,
          suggestion: suggestionCache.get(record.id + ":" + start) ?? null,
        })));
      return send({ laterThoughts: { items, nextCursor: null } });
    }
    if ((name === "SuggestLater" || name === "ResolveLater") && variables) {
      const record = records.get(String(variables.recordId));
      const item = record?.results.find(result => result.start === variables.start && result.status === "later");
      if (!record || !item) return fail("NOT_FOUND");
      const key = record.id + ":" + item.start;
      if (name === "SuggestLater") {
        later.suggestions.push(variables);
        if (later.aiUnavailable) return fail("AI_REQUEST_FAILED");
        suggestionCache.set(key, firstStep);
        return send({ suggestLater: firstStep });
      }
      later.resolutions.push(variables);
      if (variables.remove) {
        record.results = record.results.filter(result => result !== item);
        return send({ resolveLater: { status: "removed", dateKey: null, todoId: null } });
      }
      const title = variables.useSuggestion ? suggestionCache.get(key) : item.title;
      if (!title || typeof variables.dateKey !== "string") return fail("INVALID_THOUGHT");
      if (later.duplicate) return send({ resolveLater: { status: "duplicate", dateKey: date, todoId: null } });
      const log = getLog(date);
      const pageId = createPage(date, date === today ? "page-a" : "page-later");
      const todoId = "later-" + key;
      log.todos.push(todo(todoId, pageId, title, log.todos.length));
      updateCounts(log);
      record.results = record.results.filter(result => result !== item);
      return send({ resolveLater: { status: "created", dateKey: date, todoId } });
    }
    if (name === "ThoughtArchive") {
      const prior = { ...legacy, recordedDateKey: "2025-01-01", id: "legacy:prior", sourceText: "다른 날의 메모" };
      const items = [...records.values(), legacy, prior].filter(r =>
        (!variables?.dateKey || variables.dateKey === r.recordedDateKey) &&
        (!query.includes("pendingOnly: true") || r.state === "saved"));
      return send({ thoughtArchive: { nextCursor: null, items } });
    }
    if (name === "DayloSearch") {
      const term = String(variables?.text);
      const items = [...records.values()].flatMap(record => [
        { kind: "thought", id: record.id, text: record.sourceText, done: null, dateKey: record.recordedDateKey },
        ...record.results.map(result => ({
          kind: result.status === "later" ? "later" : "todo",
          id: result.todoId ?? record.id + ":" + result.start, text: result.title,
          done: result.todoId ? false : null, dateKey: result.dateKey,
        })),
      ]).filter(item => {
        if (!item.text.includes(term)) return false;
        if (variables?.from && item.dateKey < String(variables.from)) return false;
        if (variables?.through && item.dateKey > String(variables.through)) return false;
        if (variables?.filter === "OPEN") return item.kind === "todo" && !item.done;
        if (variables?.filter === "DONE") return item.kind === "todo" && item.done;
        return !variables?.filter || item.kind.toUpperCase() === variables.filter;
      });
      return send({ dayloSearch: { items, nextCursor: null } });
    }
    if (name === "ThoughtRecord" && id) return send({ thoughtRecord: records.get(id) ?? null });
    if (name === "TodoSource") return send({
      todoSource: [...records.values()].find(record => record.results.some(item => item.todoId === variables?.todoId)) ?? null,
    });
    if (name === "LinkedThoughtTodos" && id) {
      return send({ linkedThoughtTodos: records.get(id)!.results.filter(r => r.todoId).map(r => ({ ...r, currentTitle: r.status === "created" ? r.title : null, done: false, linkState: r.status === "undone" ? "undone" : "active" })) });
    }
    unknownQueries.push(name);
    return fail("unknown QA fixture operation");
  });
  function seedLater() {
    const record: ThoughtRecord = { ...legacy, id: "record-seed", clientRecordId: "client-seed", sourceText: planSource, state: "review" };
    commit(record, ["later", "later", "later"]);
  }
  return { calls, records, errors, unexpectedRequests, unknownQueries, release, later, seedLater };
}

async function openThinking(page: Page, info?: TestInfo) {
  await page.goto(`/#/date-tasks?date=${today}&page=page-a`);
  await expect(page.locator('[data-daylo-todo-id="existing-a"]')).toBeVisible();
  await assertPretendard(page);
  if (info) await screenshot(page, info, "home");
  await page.getByRole("button", { name: "메뉴 열기" }).click();
  await expect(page.getByRole("button", { name: "Thinking Space", exact: true })).toBeVisible();
  if (info) {
    await page.waitForTimeout(350); // Pop 확장 모션이 정착된 화면을 남긴다.
    await screenshot(page, info, "menu");
  }
  await page.getByRole("button", { name: "Thinking Space", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "생각 입력" })).toBeVisible();
}
const phrases = (page: Page) => page.locator(".daylo-thought-review-source button[data-choice]");
async function assign(page: Page, index: number, label: "오늘" | "나중에" | "제외") {
  const phrase = phrases(page).nth(index);
  await phrase.click();
  await page.getByRole("dialog", { name: "Thinking Space" }).getByRole("button", { name: label, exact: true }).click();
  await expect(phrase).toHaveAttribute("data-label", label);
}

async function confirmTasks(page: Page) {
  await expect(phrases(page)).toHaveCount(2);
  for (const [index, phrase] of (await phrases(page).all()).entries()) {
    if (await phrase.getAttribute("data-choice") === "unassigned") await assign(page, index, "오늘");
  }
  await expect(page.locator('[data-daylo-todo-id^="thought-"]')).toHaveCount(0);
  await expect(page.locator('[data-daylo-page-id="page-new"]')).toHaveCount(0);
  await page.getByRole("button", { name: "이대로 정리하기" }).click();
}
async function openArchive(page: Page) {
  await page.getByRole("button", { name: "메뉴 열기" }).click();
  await expect(page.getByRole("button", { name: "생각 보관함", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "활동 기록", exact: true }).click();
  await page.locator(`[data-log-date="${today}"]`).click();
  await page.getByRole("button", { name: "이날 쓴 생각 보기" }).click();
  await expect(page.getByRole("region", { name: "생각 보관함" })).toBeVisible();
}
async function evidence(info: TestInfo, fixture: Awaited<ReturnType<typeof setup>>) {
  await info.attach("qa-browser-diagnostics", { body: JSON.stringify({ errors: fixture.errors, blockedExternal: fixture.unexpectedRequests, unhandledMockQueries: fixture.unknownQueries }), contentType: "application/json" });
  // QA intentionally blocks external font/telemetry requests; those console messages are captured but not app failures.
  expect(fixture.errors.filter(message => !message.includes("ERR_BLOCKED_BY_CLIENT"))).toEqual([]);
  expect(fixture.unexpectedRequests.filter(url => url.startsWith("fonts.googleapis.com") || url.startsWith("fonts.gstatic.com"))).toEqual([]);
  console.info("QA browser diagnostics", JSON.stringify({ errors: fixture.errors, blockedExternal: fixture.unexpectedRequests, queries: fixture.unknownQueries }));
  expect(fixture.unknownQueries).toEqual([]);
}

test("오프라인 원문 두 건을 대기한 뒤 시트를 닫고 연결하면 AI 호출 없이 저장한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const fixture = await setup(page);
  await openThinking(page);
  const editor = page.getByRole("textbox", { name: "생각 입력" });
  await page.context().setOffline(true);
  await expect(page.getByText(/오프라인이에요/)).toBeVisible();
  for (const message of ["첫 메모", "두 번째 메모"]) {
    await editor.fill(message);
    await page.getByRole("button", { name: "원문만 저장", exact: true }).click();
    await expect(editor).toHaveValue("");
  }
  await expect(page.getByText(/원문 2개 저장 대기 중/)).toBeVisible();
  await screenshot(page, info, "offline-pending");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Thinking Space" })).toHaveCount(0);
  expect(fixture.calls.some(call => call.name === "CreateThought")).toBe(false);
  await page.context().setOffline(false);
  await expect.poll(() => fixture.records.size).toBe(2);
  expect(fixture.calls.filter(call => call.name === "CreateThought")).toHaveLength(2);
  expect(fixture.calls.some(call => call.name === "ConvertThought")).toBe(false);
  await evidence(info, fixture);
});

test("기록 확장 · 원문만 저장하고 다시 열어 미지정 항목만 오늘로 일괄 배치한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await setup(page);
  await openThinking(page);
  const editor = page.getByRole("textbox", { name: "생각 입력" });
  await editor.fill(planSource);
  await page.getByRole("button", { name: "원문만 저장", exact: true }).click();
  await expect(page.getByText("미정리 생각에 원문을 저장했어요.")).toBeVisible();
  await expect(editor).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Thinking Space" })).toHaveCount(0);
  await openArchive(page);
  await page.getByRole("button", { name: "미정리", exact: true }).click();
  await expect(page.getByText(legacyText)).toHaveCount(0);
  await page.getByRole("button", { name: /집에가서 밥먹고/ }).click();
  await page.getByRole("button", { name: "이 생각 정리하기" }).click();
  await expect(editor).toHaveValue(planSource);
  expect(fixture.calls.filter(call => call.name === "ConvertThought")).toHaveLength(0);
  await page.getByRole("button", { name: "정리하기", exact: true }).click();
  await expect(phrases(page).nth(1)).toHaveAttribute("data-label", "내일");
  await page.getByRole("button", { name: "남은 2개 오늘로" }).click();
  await expect(phrases(page).first()).toHaveAttribute("data-label", "오늘");
  await expect(phrases(page).nth(1)).toHaveAttribute("data-label", "내일");
  await expect(phrases(page).last()).toHaveAttribute("data-label", "오늘");
  await assign(page, 2, "나중에");
  await screenshot(page, info, "plan-bulk");
  await page.getByRole("button", { name: "이대로 정리하기" }).click();
  await expect(page.locator('[data-daylo-todo-id="thought-meal"]')).toBeVisible();
  expect(fixture.calls.filter(call => call.name === "CreateThought")).toHaveLength(1);
  expect(fixture.calls.filter(call => call.name === "ConvertThought").map(call => call.id)).toEqual(["record-1"]);
  expect(fixture.calls.find(call => call.name === "ConfirmThought")?.choices).toEqual([today, tomorrow, "later"]);
  await evidence(info, fixture);
});

test("기록 확장 · 저장을 기다리는 동안 중복 제출을 막고 완료 안내에서 미정리 목록을 연다", async ({ page }, info) => {
  const fixture = await setup(page, { holdCreate: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await openThinking(page);
  await page.getByRole("textbox", { name: "생각 입력" }).fill(source);
  await page.getByRole("button", { name: "원문만 저장" }).click();
  await expect(page.getByRole("button", { name: "정리하기" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "저장 중…" })).toBeDisabled();
  fixture.release();
  await page.getByRole("button", { name: "미정리 보기" }).click();
  await expect(page.getByRole("button", { name: "미정리", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: /밥 먹고 책 읽기/ })).toBeVisible();
  await screenshot(page, info, "plan-pending");
  expect(fixture.calls.filter(call => call.name === "CreateThought")).toHaveLength(1);
  expect(fixture.calls.some(call => call.name === "ConvertThought")).toBe(false);
  await evidence(info, fixture);
});

test("기록 확장 · 검색 결과에서 원문과 할 일 사이를 이동해도 검색어를 URL에 남기지 않는다", async ({ page }, info) => {
  const fixture = await setup(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openThinking(page);
  await page.getByRole("textbox", { name: "생각 입력" }).fill(planSource);
  await page.getByRole("button", { name: "정리하기", exact: true }).click();
  await assign(page, 0, "오늘");
  await assign(page, 2, "나중에");
  await page.getByRole("button", { name: "이대로 정리하기" }).click();
  await expect(page.locator('[data-daylo-todo-id="thought-meal"]')).toBeVisible();
  await page.getByRole("button", { name: "메뉴 열기" }).click();
  await page.getByRole("button", { name: "활동 기록", exact: true }).click();
  await page.getByRole("button", { name: "통합 검색", exact: true }).click();
  const search = page.getByRole("searchbox");
  await search.click();
  await search.fill("파리");
  const archive = page.getByRole("region", { name: "생각 보관함" });
  await archive.getByRole("button", { name: /파리 여행 가기.*나중에/ }).click();
  await expect(page.getByRole("dialog")).toContainText("파리 여행 가기");
  await page.keyboard.press("Escape");
  await search.fill("밥");
  const result = archive.getByRole("button", { name: /밥 먹기.*미완료/ });
  await expect(result).toBeVisible();
  expect(decodeURIComponent(page.url())).not.toContain("밥");
  await screenshot(page, info, "plan-search");
  await archive.getByRole("button", { name: /집에가서 밥먹고/ }).click();
  await expect(archive.getByRole("heading", { name: "원문" })).toBeVisible();
  await archive.getByRole("button", { name: "목록으로" }).click();
  await expect(search).toHaveValue("밥");
  await result.click();
  await expect(page).toHaveURL(/todoId=thought-meal/);
  await page.getByRole("button", { name: "밥 먹기 메뉴" }).click();
  await page.getByRole("button", { name: "원문 보기", exact: true }).click({ timeout: 3000 });
  await expect(archive.getByText(planSource, { exact: true })).toBeVisible();
  await evidence(info, fixture);
});

test("통합 검색 조건 · 좁은 화면에서 기록 종류와 기간을 바꾸고 원문을 확인한다", async ({ page }, info) => {
  const fixture = await setup(page);
  await page.setViewportSize({width:390, height:844});
  const old = dateKey(new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate() - 9));
  for (const day of [today, old]) {
    const title = day === today ? "전시 예매하기" : "전시 일정 알아보기";
    fixture.records.set(day, {
      id:day, clientRecordId:day, recordedDateKey:day, targetDateKey:day, targetPageId:null,
      mode:"current", state:"committed", createdAt:new Date().toISOString(), errorCode:null,
      sourceText:title + " 잊지 말자", results:[
        {title, start:0, end:title.length, status:"created", dateKey:day, pageId:"page-a", todoId:"ticket-" + day},
      ], affectedDates:[day],
    });
  }
  await page.goto("/#/memo?mode=search");
  const search = page.getByRole("searchbox");
  const kind = page.getByLabel("기록 종류");
  const period = page.getByLabel("검색 기간");
  const rows = page.locator(".daylo-archive-search .daylo-archive-preview");
  await search.fill("전시");
  await expect(rows).toHaveCount(4);
  await kind.selectOption("OPEN");
  await expect(rows).toHaveCount(2);
  await period.selectOption("week");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("전시 예매하기");
  for (const width of [390, 320, 1440]) {
    await page.setViewportSize({width, height:width === 320 ? 640 : width === 390 ? 844 : 900});
    expect(await page.locator(".daylo-thought-archive").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await screenshot(page, info, "plan-filter-" + width);
  }
  await kind.selectOption("DONE");
  await expect(page.getByText("일치하는 기록이 없어요.")).toBeVisible();
  await kind.selectOption("THOUGHT");
  await expect(rows).toHaveCount(1);
  await rows.first().click();
  await page.getByRole("button", {name:"목록으로"}).click();
  await expect(period).toHaveValue("week");
  await expect(kind).toHaveValue("THOUGHT");
  await page.getByRole("button", {name:"검색 조건 초기화"}).click();
  await expect(search).toHaveValue("전시");
  await expect(rows).toHaveCount(4);
  expect(decodeURIComponent(page.url())).not.toContain("전시");
  await evidence(info, fixture);
});

test("받아쓰기 음량과 임시 문장을 보여주고 확인한 결과만 초안에 붙인다", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await setup(page);
  await page.addInitScript(() => {
    function send(type: string, requestId: string, payload: unknown) {
      window.dispatchEvent(new CustomEvent("focus-hybrid-native-bridge", { detail: { type, requestId, payload } }));
    }
    Object.assign(window, { ReactNativeWebView: { postMessage(raw: string) {
      const { type, requestId, payload } = JSON.parse(raw);
      if (type === "REST_APP_VERSION_INFO_REQUEST") {
        setTimeout(() => send("REST_APP_VERSION_INFO_RESULT", requestId,
          { platform: "ios", capabilities: ["dictation-v1", "dictation-live-v1"] }), 0);
      }
      if (type === "REST_DICTATION_START_REQUEST") document.body.dataset.recording = requestId;
      if (type === "REST_DICTATION_STOP_REQUEST" || type === "REST_DICTATION_CANCEL_REQUEST") {
        send(type.replace("_REQUEST", "_RESULT"), requestId, { ok: true });
        send("REST_DICTATION_START_RESULT", payload.id, document.body.dataset.earlyStop
          ? { ok: false, error: "CANCELLED" } : { ok: true, text: "내일 산책하기" });
      }
    } } });
  });
  await page.goto(`/#/thinking-space?date=${today}`);
  const voice = page.getByRole("button", { name: "음성으로 입력" });
  const editor = page.getByRole("textbox", { name: "생각 입력" });
  const done = page.getByRole("button", { name: "받아쓰기 마치기" });
  const cancel = page.getByRole("button", { name: "받아쓰기 취소" });
  const speak = (final = false) => page.evaluate(final => {
    const requestId = document.body.dataset.recording;
    function emit(payload: unknown, type = "RN_DICTATION_PROGRESS") {
      window.dispatchEvent(new CustomEvent("focus-hybrid-native-bridge", { detail: { type, requestId, payload } }));
    }
    for (const level of [0, .1, .4, .9, .5, .2, .1, .3, .8, .6, .4, .2, .1, 0, .2, .5, .9, .7, .3, .1, 0]) emit({ level });
    emit({ text: "내일 산책" });
    if (final) emit({ ok: true, text: "장보기" }, "REST_DICTATION_START_RESULT");
  }, final);
  await editor.fill("이번 주 계획");
  await voice.click();
  await expect(done).toBeDisabled();
  await expect(page.locator(".dictation-wave")).toHaveCount(0);
  await speak();
  await expect(editor).toHaveValue("이번 주 계획\n내일 산책");
  await expect(editor).not.toBeEditable();
  await expect(page.locator(".dictation-wave i").nth(3)).toHaveCSS("height", "25.5px");
  await expect(page.locator(".dictation-time")).toHaveText(/00:0[1-9]/);
  await expect(done).toBeInViewport({ ratio: 1 });
  await screenshot(page, info, "plan-voice");
  await cancel.click();
  await speak();
  await expect(editor).toHaveValue("이번 주 계획");
  await voice.click();
  await speak(true);
  await expect(editor).toHaveValue("이번 주 계획\n장보기");
  await expect(page.locator(".dictation-wave")).toBeVisible();
  await speak();
  await expect(editor).toHaveValue("이번 주 계획\n장보기 내일 산책");
  await cancel.click();
  await expect(editor).toHaveValue("이번 주 계획");
  await voice.click();
  await speak(true);
  const previous = await page.locator("body").getAttribute("data-recording");
  const silence = () => page.evaluate(() => {
    const requestId = document.body.dataset.recording;
    for (const [type, payload] of [
      ["RN_DICTATION_PROGRESS", { level: 0 }],
      ["REST_DICTATION_START_RESULT", { ok: false, error: "NO_SPEECH" }],
      ["RN_DICTATION_PROGRESS", { text: "무시할 지연 응답" }],
    ]) window.dispatchEvent(new CustomEvent("focus-hybrid-native-bridge", { detail: { type, requestId, payload } }));
  });
  await silence();
  await expect(page.locator("body")).not.toHaveAttribute("data-recording", previous!);
  await expect(editor).toHaveValue("이번 주 계획\n장보기");
  await speak();
  await done.click();
  await expect(editor).toBeEditable();
  await expect(editor).toHaveValue("이번 주 계획\n장보기 내일 산책하기");
  await voice.click();
  await speak(true);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("focus-hybrid-native-bridge", {
    detail: { type: "RN_APP_STATE_CHANGED", payload: { state: "background" } },
  })));
  await speak(true);
  await expect(voice).toBeVisible();
  await expect(editor).toHaveValue("이번 주 계획\n장보기 내일 산책하기");
  await editor.fill("이번 주 계획");
  await voice.click();
  await speak();
  await done.click();
  await expect(editor).toBeEditable();
  await expect(editor).toHaveValue("이번 주 계획\n내일 산책하기");
  await voice.click();
  await silence();
  await silence();
  await expect(voice).toBeVisible();
  await expect(page.getByText(/음성이 들리지/)).toBeVisible();
  await voice.click();
  await speak(true);
  await page.evaluate(() => { document.body.dataset.earlyStop = "1"; });
  await done.click();
  await expect(editor).toBeEditable();
  await expect(editor).toHaveValue("이번 주 계획\n내일 산책하기\n장보기");
  await page.evaluate(() => { delete document.body.dataset.earlyStop; });
  const longDraft = "가".repeat(7998);
  await editor.fill(longDraft);
  await voice.click();
  await speak();
  await done.click();
  await expect(page.getByText(/필요한 문장을 복사/)).toBeVisible();
  await expect(editor).toHaveValue(longDraft + "\n내일 산책하기");
  await expect(done).toBeDisabled();
  await cancel.click();
  await expect(editor).toHaveValue(longDraft);
});

test("받아쓰기 시작 직후 오류는 한 번만 복구하고 취소하면 다시 녹음하지 않는다", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await setup(page);
  await page.addInitScript(() => {
    const starts = new Set<string>();
    const replies = ["UNAUTHORIZED", "START_INTERRUPTED", "FAILED", "OK", "DICTATION_DISABLED", "UNAUTHORIZED"];
    Object.assign(window, { ReactNativeWebView: { postMessage(raw: string) {
      const { type, requestId } = JSON.parse(raw);
      function send(payload: unknown) {
        window.dispatchEvent(new CustomEvent("focus-hybrid-native-bridge", {
          detail: { type: type.replace("_REQUEST", "_RESULT"), requestId, payload },
        }));
      }
      if (type === "REST_APP_VERSION_INFO_REQUEST") {
        setTimeout(() => send({ platform: "ios", capabilities: ["dictation-v1"] }), 0);
      }
      if (type !== "REST_DICTATION_START_REQUEST") return;
      if (starts.has(requestId)) throw new Error("중복 요청");
      starts.add(requestId);
      document.body.dataset.starts = String(starts.size);
      const error = replies.shift();
      send(error === "OK" ? { ok: true, text: "추가 문장" } : { ok: false, error });
    } } });
  });
  await page.goto(`/#/thinking-space?date=${today}`);
  const voice = page.getByRole("button", { name: "음성으로 입력" });
  const editor = page.getByRole("textbox", { name: "생각 입력" });
  await editor.fill("초안");
  const ready = () => page.evaluate(() => {
    window.dispatchEvent(new CustomEvent("focus-hybrid-native-bridge", { detail: { type: "RN_CAPTURE_READY" } }));
  });
  await voice.click();
  await expect(page.locator("body")).toHaveAttribute("data-starts", "1");
  await ready();
  await expect(page.getByText(/음성 인식 서비스가 중단/)).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute("data-starts", "2");
  await voice.click();
  await expect(editor).toHaveValue("초안\n추가 문장");
  await voice.click();
  await expect(page.getByText(/키보드에서 받아쓰기를 켜/)).toBeVisible();
  await voice.click();
  await page.getByRole("button", { name: "받아쓰기 취소" }).click();
  await ready();
  await expect(voice).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute("data-starts", "6");
  await expect(editor).toHaveValue("초안\n추가 문장");
});

test("기록 확장 · 공유와 받아쓰기는 기존 초안에만 추가하고 취소한 받아쓰기의 지연 응답을 무시한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const fixture = await setup(page);
  await page.addInitScript(() => {
    let acknowledged = 0;
    let pending = "";
    function send(type: string, requestId: string, payload: unknown) {
      setTimeout(() => window.dispatchEvent(new CustomEvent("focus-hybrid-native-bridge", {
        detail: {type, requestId, payload},
      })), 0);
    }
    Object.assign(window, {ReactNativeWebView: {postMessage(raw: string) {
      const { type, requestId, payload } = JSON.parse(raw);
      if (type === "REST_APP_VERSION_INFO_REQUEST") {
        send("REST_APP_VERSION_INFO_RESULT", requestId, {platform: "ios", capabilities: ["capture-v1", "dictation-v1"]});
      }
      if (payload?.ownerId !== "qa-fixture-user") return;
      if (type === "REST_CAPTURE_NEXT_REQUEST") {
        send("REST_CAPTURE_NEXT_RESULT", requestId, {ok: true, item: acknowledged ? null :
          { id: "share-1", source: "share", text: "https://example.test/shared-page" }});
      }
      if (type === "REST_CAPTURE_ACK_REQUEST" && payload.id === "share-1") {
        document.body.dataset.accepted = String(++acknowledged);
        send("REST_CAPTURE_ACK_RESULT", requestId, {ok: true});
      }
      if (type === "REST_DICTATION_START_REQUEST") pending = requestId;
      if (pending && payload.id === pending && ["REST_DICTATION_CANCEL_REQUEST", "REST_DICTATION_STOP_REQUEST"].includes(type)) {
        send(type.replace("_REQUEST", "_RESULT"), requestId, {ok: true});
        send("REST_DICTATION_START_RESULT", pending, {ok: true, text: type.includes("CANCEL") ? "취소된 문구" : "자료 읽기"});
        pending = "";
      }
    }}});
  });
  await page.goto(`/#/date-tasks?date=${today}`);
  const editor = page.getByRole("textbox", { name: "생각 입력" });
  await expect(editor).toHaveValue("");
  await editor.fill("원래 생각");
  const bring = page.getByRole("button", { name: "가져오기" });
  await expect(bring).toBeInViewport();
  await expect(page.locator("body")).not.toHaveAttribute("data-accepted", "1");
  await screenshot(page, info, "plan-share");
  await bring.click();
  await expect(page.locator("body")).toHaveAttribute("data-accepted", "1");
  const draft = "원래 생각\nhttps://example.test/shared-page";
  await expect(editor).toHaveValue(draft);
  expect(decodeURIComponent(page.url())).not.toContain("shared-page");
  const voice = page.getByRole("button", { name: "음성으로 입력" });
  await voice.click();
  await page.getByRole("button", { name: "받아쓰기 취소" }).click();
  await voice.click();
  await page.getByRole("button", { name: "받아쓰기 마치기" }).click();
  await expect(editor).toHaveValue(draft + "\n자료 읽기");
  expect(fixture.calls.some(call => ["CreateThought", "ConvertThought"].includes(call.name))).toBe(false);
  await expect(page.getByRole("button", { name: "원문만 저장" })).toBeInViewport();
  await expect(page.getByRole("button", { name: "정리하기" })).toBeInViewport();
  await evidence(info, fixture);
});

test("AC-03/05/08: 모바일 원문 저장 → 모든 할 일 확인 → 실제 Flow 행 → 실행 취소 → 원문 및 기존 메모 보관", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await setup(page);
  await openThinking(page, info);
  await page.getByRole("textbox", { name: "생각 입력" }).fill(source);
  await expect(page.getByRole("button", { name: "정리하기" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "정리하기" })).toHaveCSS("opacity", "1");
  await assertPretendard(page);
  await expect.poll(async () => (await page.getByRole("dialog").boundingBox())?.y ?? 0).toBeCloseTo(844 * .6, -1);
  await expect.poll(() => page.locator(".daylo-shell").evaluate(el => el.scrollTop)).toBe(0);
  await screenshot(page, info, "thinking");
  // 원문과 실제 행 사이에서 문구가 이동하는 프레임을 관찰한다.
  await page.evaluate(() => {
    const root = document.body; root.dataset.qaSpanSeen = ""; root.dataset.qaFlightSeen = ""; root.dataset.qaRowSeen = "";
    const sample = () => {
      const flight = document.querySelector(".daylo-thought-flight");
      const destination = document.querySelector('[data-daylo-todo-id="thought-meal"] [data-daylo-todo-title]');
      if (flight && destination) {
        const gap = Math.abs(flight.getBoundingClientRect().top - destination.getBoundingClientRect().top);
        if (gap > 100) root.dataset.qaDeparted = "1";
        if (root.dataset.qaDeparted && gap > 10 && gap < 100) root.dataset.qaMoving = "1";
        if (root.dataset.qaMoving && gap < 3) root.dataset.qaLanded = "1";
      }
      if (!root.dataset.qaLanded && document.querySelector(".daylo-thinking-sheet,.daylo-thought-flight")) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    new MutationObserver(() => {
      if (document.querySelector("[data-thought-source-index]")) root.dataset.qaSpanSeen = "1";
      if (document.querySelector("[data-daylo-thought-flow-layer]")) root.dataset.qaFlightSeen = "1";
      const pending = document.querySelector("[data-daylo-flow-pending]");
      if (pending) {
        root.dataset.qaRowSeen = "1";
        if (pending.querySelector('[role="checkbox"]')?.getAnimations().length) root.dataset.qaCheckSeen = "1";
      }
    }).observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-daylo-flow-pending"] });
  });
  await page.getByRole("button", { name: "정리하기" }).click();
  await expect(page.locator(".daylo-thought-review-source button[data-choice=unassigned]")).toHaveText(["밥 먹고", "책 읽기"]);
  expect(fixture.calls.some(c => c.name === "ConfirmThought")).toBe(false);
  expect(fixture.records.get("record-1")?.state).toBe("review");
  await expect(page.locator('[data-daylo-todo-id^="thought-"]')).toHaveCount(0);
  await expect(page.locator("body")).toHaveAttribute("data-qa-flight-seen", "");
  await expect(page.getByRole("button", { name: "이대로 정리하기" })).toBeDisabled();
  await assign(page, 0, "오늘");
  await expect(page.getByRole("button", { name: "이대로 정리하기" })).toBeDisabled();
  await assign(page, 1, "오늘");
  await screenshot(page, info, "always-review");
  await page.getByRole("button", { name: "이대로 정리하기" }).click();
  await expect(page.locator('[data-daylo-todo-id="thought-meal"]')).toBeVisible();
  await expect(page.locator('[data-daylo-todo-id="thought-book"]')).toBeVisible();
  await expect(page.locator('[data-daylo-page-id="page-a"]')).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute("data-qa-span-seen", "1");
  await expect(page.locator("body")).toHaveAttribute("data-qa-flight-seen", "1");
  await expect(page.locator("body")).toHaveAttribute("data-qa-row-seen", "1");
  await expect(page.locator("body")).toHaveAttribute("data-qa-check-seen", "1");
  await expect(page.locator("body")).toHaveAttribute("data-qa-landed", "1");
  await expect(page.locator("[data-daylo-thought-flow-layer]")).toHaveCount(0);
  await expect(page.getByText("2개 추가됨", { exact: true })).toBeVisible();
  const writes = fixture.calls.filter(c => ["CreateThought", "ConvertThought", "ConfirmThought"].includes(c.name));
  expect(writes.map(c => c.name)).toEqual(["CreateThought", "ConvertThought", "ConfirmThought"]);
  expect(writes[2]).toMatchObject({ id: "record-1", choices: [today, today] });
  expect(writes[0].input).toMatchObject({ sourceText: source, targetDateKey: today, targetPageId: "page-a", mode: "current" });
  expect(writes[1].id).toBe("record-1");
  const face = page.locator(".daylo-pop-trigger .pip-face");
  await expect(face).toHaveAttribute("data-expression", "happy");
  await screenshot(page, info, "flow-end");
  await expect(face).toHaveAttribute("data-expression", "idle");
  await page.getByRole("button", { name: "메뉴 열기" }).click();
  await expect(page.getByRole("button", { name: "Thinking Space", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Thinking Space", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Thinking Space" })).toBeVisible();
  await expect(page.locator(".daylo-thought-notice")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "되돌리기", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "되돌리기", exact: true }).click();
  await expect(page.locator('[data-daylo-todo-id="thought-meal"]')).toHaveCount(0);
  await expect(page.locator('[data-daylo-todo-id="existing-a"]')).toBeVisible();
  await expect(page.getByText(/원문은 보관함에 남아 있어요/)).toBeVisible();
  await page.getByRole("button", { name: "안내 닫기" }).click();
  await openArchive(page);
  await screenshot(page, info, "archive");
  await expect(page.getByRole("button", { name: /밥 먹고 책 읽기/ })).toContainText("되돌림");
  await page.getByRole("button", { name: new RegExp(legacyText) }).click();
  await expect(page.getByText(legacyText, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "해당 날짜의 할 일 보기" })).toBeVisible();
  await evidence(info, fixture);
});

test("AC-08: 활성 보관 기록에서 원문과 실제 연결 행으로 이동한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await setup(page);
  await openThinking(page);
  await page.getByRole("textbox", { name: "생각 입력" }).fill(source);
  await page.getByRole("button", { name: "정리하기" }).click();
  await confirmTasks(page);
  await expect(page.getByText("2개 추가됨", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "안내 닫기" }).click();
  await openArchive(page);
  await page.getByRole("button", { name: /밥 먹고 책 읽기/ }).click();
  await expect(page.getByText(source, { exact: true })).toBeVisible();
  await screenshot(page, info, "archive-detail");
  await page.getByRole("button", { name: "할 일 보기: 밥 먹기" }).click();
  await expect(page.locator('[data-daylo-todo-id="thought-meal"]')).toBeVisible();
  await evidence(info, fixture);
});

test("AC-03/04/12: 축소 모션·키보드 지원에서 새 페이지 및 다른 날짜로 실제 결과 이동", async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const fixture = await setup(page, {holdConvert:true});
  await openThinking(page, info);
  await page.getByRole("textbox", { name: "생각 입력" }).fill(tomorrowSource);
  await page.getByRole("button", { name: "정리하기" }).press("Shift+Enter");
  const pip = page.locator("[data-daylo-thought-submit] svg.daylo-submit-pip");
  await expect(pip.locator(".pip-face")).toHaveAttribute("data-expression", "thinking");
  await expect(pip).toHaveCSS("animation-name","none");
  await expect(page.locator(".daylo-submit-label")).toHaveCSS("animation-name","none");
  await screenshot(page, info, "pip-thinking-reduced");
  fixture.release();
  await confirmTasks(page);
  await expect(page.locator('[data-daylo-page-id="page-new"]')).toBeVisible();
  await expect(page.locator('[data-daylo-todo-id="thought-new"]')).toBeVisible();
  await expect(page.locator("[data-daylo-thought-flow-layer]")).toHaveCount(0);
  expect(fixture.calls.find(c => c.name === "CreateThought")?.input).toMatchObject({ mode: "new", targetDateKey: today, sourceText: tomorrowSource });
  await expect(page.getByRole("button", { name: "다른 날짜 보기" })).toBeVisible();
  await expect(page.locator(".daylo-pop-trigger .pip-face")).toHaveAttribute("data-expression", "happy");
  await screenshot(page, info, "desktop-flow-end");
  await page.getByRole("button", { name: "다른 날짜 보기" }).click();
  await expect(page.locator(".daylo-home")).toHaveAttribute("data-daylo-date", tomorrow);
  await expect(page.locator('[data-daylo-page-id="page-tomorrow"]')).toBeVisible();
  await expect(page.locator('[data-daylo-todo-id="thought-tomorrow"]')).toBeVisible();
  await screenshot(page, info, "desktop-other-date");
  await evidence(info, fixture);
});

test("AC-03: 정리 버튼을 왼쪽으로 밀면 현재 페이지가 아닌 새 페이지 요청으로 확정한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await setup(page);
  await openThinking(page);
  await page.getByRole("textbox", { name: "생각 입력" }).fill(tomorrowSource);
  const submit = page.getByRole("button", { name: "정리하기" });
  await expect(submit).toBeEnabled();
  await page.getByRole("dialog").evaluate(async el => {
    await Promise.all(el.getAnimations().map(animation => animation.finished));
  });
  const box = await submit.boundingBox();
  expect(box).not.toBeNull();
  const x=box!.x+box!.width*.7, y=box!.y+box!.height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x-100,y,{steps:8});
  await page.mouse.up();
  await confirmTasks(page);
  await expect(page.locator('[data-daylo-todo-id="thought-new"]')).toBeVisible();
  expect(fixture.calls.filter(c=>c.name==="CreateThought")).toHaveLength(1);
  expect(fixture.calls.find(c=>c.name==="CreateThought")?.input).toMatchObject({mode:"new",sourceText:tomorrowSource});
  await evidence(info,fixture);
});

test("AC-05: 실패한 원문과 영수증을 그대로 재시도한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await setup(page, { failFirstConvert: true });
  await openThinking(page);
  const editor = page.getByRole("textbox", { name: "생각 입력" });
  await editor.fill(source);
  await page.getByRole("button", { name: "정리하기" }).click();
  await expect(page.getByRole("alert")).toContainText("원문은 보관했어요");
  await expect(editor).toHaveValue(source);
  await screenshot(page, info, "retry-error");
  const retry = page.getByRole("button", { name: "다시 시도" });
  const box = (await retry.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x-70,y,{steps:5});
  await page.mouse.move(x,y,{steps:5});
  await page.mouse.up();
  await expect(retry).toBeEnabled();
  expect(fixture.calls.filter(c=>c.name==="ConvertThought")).toHaveLength(1);
  await page.getByRole("button", { name: "다시 시도" }).click();
  await confirmTasks(page);
  await expect(page.locator('[data-daylo-todo-id="thought-meal"]')).toBeVisible();
  expect(fixture.calls.filter(c => c.name === "CreateThought")).toHaveLength(1);
  expect(fixture.calls.filter(c => c.name === "ConvertThought").map(c => c.id)).toEqual(["record-1", "record-1"]);
  await evidence(info, fixture);
});

test("시트 모션 중에도 저장 대기 상태에서 닫으면 늦은 응답으로 변환하지 않는다", async ({ page }) => {
  const fixture = await setup(page, { holdCreate: true });
  await openThinking(page);
  await page.getByRole("textbox", { name: "생각 입력" }).fill(source);
  await page.getByRole("button", { name: "정리하기" }).click();
  await expect.poll(() => fixture.calls.some(c => c.name === "CreateThought")).toBe(true);
  await page.getByRole("button", { name: "닫기", exact: true }).click();
  const response = page.waitForResponse(r => r.request().postData()?.includes("CreateThought") === true);
  fixture.release();
  await response;
  await expect(page.locator(".daylo-thinking-sheet")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "메뉴 열기" })).toBeVisible();
  expect(fixture.calls.some(c => c.name === "ConvertThought")).toBe(false);
});

test("AC-05: 처리 중 취소 뒤 늦은 성공 응답이 새 화면·행을 만들지 않는다", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const fixture = await setup(page, { holdConvert: true });
  await openThinking(page);
  await page.getByRole("textbox", { name: "생각 입력" }).fill(source);
  await page.getByRole("button", { name: "정리하기" }).click();
  await expect.poll(() => fixture.calls.some(c => c.name === "ConvertThought")).toBe(true);
  await page.getByRole("button", { name: "정리 취소" }).click();
  await expect(page.getByText(/정리를 취소했어요/)).toBeVisible();
  fixture.release();
  await expect.poll(() => fixture.records.get("record-1")?.state).toBe("cancelled");
  await expect(page.getByRole("textbox", { name: "생각 입력" })).toHaveValue(source);
  await expect(page.locator('[data-daylo-todo-id="thought-meal"]')).toHaveCount(0);
  const geometry = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth }));
  expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.width);
  await expect(page.locator(".daylo-pop-trigger [data-expression=happy]")).toHaveCount(0);
  await screenshot(page, info, "narrow-cancel");
  await evidence(info, fixture);
});

test("AC-06/07/12: 모바일 페이지 탐색과 달력 날짜 이동을 분리한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await setup(page);
  await page.goto(`/#/date-tasks?date=${today}&page=page-a`);
  await expect(page.locator('[data-daylo-todo-id="existing-a"]')).toBeVisible();
  await page.getByRole("button", { name: "2페이지로 이동" }).click();
  await expect(page.locator('[data-daylo-page-id="page-b"]')).toBeVisible();
  await expect(page.locator(".daylo-home")).toHaveAttribute("data-daylo-date", today);
  await screenshot(page, info, "flip");
  await page.getByRole("button", { name: "메뉴 열기" }).click();
  await expect(page.getByRole("navigation", { name: "Daylo 메뉴" }).getByRole("button")).toHaveCount(4);
  await expect(page.getByRole("button", { name: "캘린더", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.locator(".daylo-date-heading").press("ArrowDown");
  await expect(page.getByRole("dialog", { name: "날짜 선택" })).toBeVisible();
  await page.waitForTimeout(400); // 실제 sheet 진입 모션의 정착 이후 화면을 보존한다.
  await screenshot(page, info, "calendar");
  await page.getByRole("button", { name: "오늘로 이동" }).click();
  await expect(page.locator(".daylo-home")).toHaveAttribute("data-daylo-date", today);
  await evidence(info, fixture);
});

test("AC-01: AI 실패 확정 후에만 원문을 남기고 현재 페이지에 한 건을 직접 추가한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await setup(page, { failFirstConvert: true });
  await openThinking(page);
  const editor = page.getByRole("textbox", { name: "생각 입력" });
  await editor.fill("우유 사기");
  const manual = page.getByRole("button", { name: "직접 추가" });
  await expect(manual).toHaveCount(0);
  await page.getByRole("button", { name: "정리하기" }).click();
  await manual.click({ timeout: 3000 });
  const title = page.getByRole("textbox", { name: "할 일 제목" });
  await expect(title).toHaveValue("우유 사기");
  await title.fill("우유 한 팩 사기");
  await page.getByRole("button", { name: "취소", exact: true }).click();
  await expect(editor).toHaveValue("우유 사기");
  await manual.click();
  await title.fill("우유 두 팩 사기");
  await screenshot(page, info, "manual-after-failure");
  await page.getByRole("button", { name: "현재 페이지에 추가" }).click();
  await expect(page.locator('[data-daylo-todo-id="manual-result"]')).toContainText("우유 두 팩 사기");
  expect(fixture.calls.filter(c => c.name === "AddTodoToPage").map(c => c.input))
    .toEqual([{ dateKey: today, pageId: "page-a", content: "우유 두 팩 사기" }]);
  expect(fixture.records.get("record-1")?.sourceText).toBe("우유 사기");
  await openThinking(page);
  await expect(editor).toHaveValue("");
  await expect(manual).toHaveCount(0);
  expect(fixture.calls.filter(c => c.name === "ConvertThought")).toHaveLength(1);
  await evidence(info, fixture);
});

test("AC-05: AI 재시도 응답이 유실되면 이전 실패 기록으로 직접 추가하지 않는다", async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const fixture = await setup(page, { failFirstConvert: true });
  await openThinking(page);
  const editor = page.getByRole("textbox", { name: "생각 입력" });
  await editor.fill(source);
  await page.getByRole("button", { name: "정리하기" }).click();
  const manual = page.getByRole("button", { name: "직접 추가" });
  await expect(manual).toBeVisible();
  await page.route("**/graphql", route => {
    if (route.request().postDataJSON().query.includes("mutation ConvertThought")) {
      return route.fulfill({ status: 200, json: { errors: [{ message: "응답 없음" }] } });
    }
    return route.fallback();
  });
  await page.getByRole("button", { name: "다시 시도" }).click();
  await expect(page.getByRole("alert")).toContainText("정리 상태를 확인하지 못했어요");
  await expect(editor).toHaveValue(source);
  await expect(manual).toHaveCount(0);
  await evidence(info, fixture);
});

test("CAPTURE: 홈 위 40% 시트가 입력에 따라 확장되고 닫아도 초안과 페이지가 유지된다", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  await openThinking(page);
  const sheet = page.getByRole("dialog", { name: "Thinking Space" });
  const editor = sheet.getByRole("textbox", { name: "생각 입력" });
  const row = page.locator('[data-daylo-todo-id="existing-a"]');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText("현재 페이지", { exact: true })).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: "새 페이지" })).toHaveCount(0);
  await expect(sheet.getByText(/왼쪽으로 밀면/)).toBeVisible();
  await expect.poll(async () => (await sheet.boundingBox())?.y ?? 0).toBeCloseTo(844 * .6, -1);
  expect((await row.boundingBox())!.y).toBeLessThan((await sheet.boundingBox())!.y);
  await screenshot(page, info, "capture");
  const draft = "산책하고 집에 가서 책 읽기\n".repeat(12);
  await editor.fill(draft);
  await expect.poll(async () => (await sheet.boundingBox())!.height).toBeGreaterThan(450);
  await page.setViewportSize({ width: 390, height: 444 });
  await expect(sheet.getByRole("button", { name: "정리하기" })).toBeInViewport({ ratio: 1 });
  await screenshot(page, info, "keyboard");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "메뉴 열기" }).click();
  await page.getByRole("button", { name: "Thinking Space", exact: true }).click();
  await expect(editor).toHaveValue(draft);
  await expect(sheet.getByText(/왼쪽으로 밀면/)).toHaveCount(0);
  await sheet.getByRole("button", { name: "닫기" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(row).toBeVisible();
});

test("CAPTURE: 키보드가 열린 동안 정리 버튼이 보이고 배경 터치로 닫힌다", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await setup(page);
  await openThinking(page);
  const sheet = page.getByRole("dialog", { name: "Thinking Space" });
  await sheet.getByRole("textbox").fill(source);
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", { configurable: true, value: 390 });
    viewport.dispatchEvent(new Event("resize"));
  });
  const button = sheet.getByRole("button", { name: "정리하기" });
  await expect.poll(() => button.evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThan(390);
  expect((await sheet.boundingBox())!.y).toBeGreaterThanOrEqual(44);
  await screenshot(page, info, "visual-viewport");
  await page.evaluate(() => {
    Reflect.deleteProperty(window.visualViewport!, "height");
    window.visualViewport!.dispatchEvent(new Event("resize"));
  });
  await page.mouse.click(150, 100);
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("button", { name: "메뉴 열기" })).toBeFocused();
});

test("CAPTURE: 보내지 않은 초안은 다시 연 현재 페이지에 정리한다", async ({ page }) => {
  const fixture = await setup(page);
  await openThinking(page);
  const editor = page.getByRole("textbox", { name: "생각 입력" });
  await editor.fill(source);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "2페이지로 이동" }).click();
  await expect(page.locator('[data-daylo-page-id="page-b"]')).toBeVisible();
  await page.getByRole("button", { name: "메뉴 열기" }).click();
  await page.getByRole("button", { name: "Thinking Space", exact: true }).click();
  await expect(editor).toHaveValue(source);
  await page.getByRole("button", { name: "정리하기" }).click();
  await confirmTasks(page);
  await expect(page.locator('[data-daylo-page-id="page-b"] [data-daylo-todo-id="thought-book"]')).toBeVisible();
  expect(fixture.calls.find(call => call.name === "CreateThought")?.input?.targetPageId).toBe("page-b");
});

test("CAPTURE: 손잡이 아래로 밀기는 초안을 제출하지 않고 닫는다", async ({ page }) => {
  const fixture = await setup(page);
  await openThinking(page);
  const sheet = page.getByRole("dialog", { name: "Thinking Space" });
  await sheet.getByRole("textbox").fill(source);
  const grip = sheet.getByRole("heading");
  await grip.hover();
  const box = (await grip.boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(box.x + 12, box.y + 104, { steps: 6 });
  await page.mouse.up();
  await expect(sheet).toHaveCount(0);
  expect(fixture.calls.some(c => c.name === "CreateThought")).toBe(false);
});

test("CAPTURE: 새 페이지까지 밀었다가 되돌리면 제출하지 않고 탭은 한 번만 처리한다", async ({page}, info) => {
  await page.setViewportSize({width:390,height:844});
  const fixture = await setup(page, {holdConvert:true});
  await openThinking(page);
  const editor = page.getByRole("textbox",{name:"생각 입력"});
  await editor.fill(source);
  const button = page.locator("[data-daylo-thought-submit]");
  await page.getByRole("dialog").evaluate(el => Promise.all(el.getAnimations().map(a=>a.finished)));
  const box = (await button.boundingBox())!;
  const x=box.x+box.width*.7, y=box.y+box.height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x-75,y,{steps:5});
  await expect(button).toHaveAccessibleName("새 페이지");
  await button.locator(".daylo-submit-label").evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
  await screenshot(page,info,"swipe");
  await page.mouse.move(x,y,{steps:5});
  await page.mouse.up();
  await expect(button).toHaveAccessibleName("정리하기");
  await expect(button).toBeEnabled();
  expect(fixture.calls.filter(c=>c.name==="CreateThought")).toHaveLength(0);
  await button.click();
  await expect(button).toHaveAccessibleName("정리 중");
  await expect(button).toBeDisabled();
  const pip = button.locator("svg.daylo-submit-pip");
  await expect(pip).toBeVisible();
  await expect(pip.locator(".pip-face")).toHaveAttribute("data-expression", "thinking");
  await button.evaluate((el: HTMLButtonElement) => el.click());
  await button.locator(".daylo-submit-label").evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
  await screenshot(page,info,"processing");
  expect(fixture.calls.filter(c=>c.name==="CreateThought")).toHaveLength(1);
  expect(fixture.calls.find(c=>c.name==="CreateThought")?.input).toMatchObject({mode:"current"});
  fixture.release();
  await confirmTasks(page);
  await expect(page.locator('[data-daylo-todo-id="thought-meal"]')).toBeVisible();
  await evidence(info,fixture);
});

test("CAPTURE: 예시는 초안과 분리되고 한글 조합 도중에는 정리하지 않는다", async ({page},info) => {
  await page.setViewportSize({width:390,height:844});
  const fixture = await setup(page);
  await openThinking(page);
  const editor = page.getByRole("textbox",{name:"생각 입력"});
  const button = page.locator("[data-daylo-thought-submit]");
  const example = page.locator(".daylo-type-example");
  await expect(example).toHaveText("집에 가서 밥 먹고, 빨래하고 책 읽어야겠다.");
  const waiting = page.locator(".daylo-waiting-pip");
  await expect(waiting).toBeVisible();
  await screenshot(page, info, "pip-waiting");
  await expect(editor).toHaveValue("");
  await expect(button).toBeDisabled();
  await expect(example).toHaveText(/^내일/);
  await editor.focus();
  await expect(waiting).toHaveCount(0);
  await expect(example).toHaveCount(0);
  await editor.dispatchEvent("compositionstart");
  await page.keyboard.insertText("밥");
  await button.evaluate((el: HTMLButtonElement) => el.click());
  expect(fixture.calls.filter(c=>c.name==="CreateThought")).toHaveLength(0);
  await editor.dispatchEvent("compositionend");
  await expect(editor).toHaveValue("밥");
  await editor.fill("");
  await page.emulateMedia({reducedMotion:"reduce"});
  await editor.blur();
  await expect(example).toHaveText("집에 가서 밥 먹고, 빨래하고 책 읽어야겠다.");
  await expect(example).not.toHaveAttribute("data-typing");
  await expect(waiting.locator("ellipse").first()).toHaveCSS("animation-name","none");
  await page.getByRole("button",{name:"닫기",exact:true}).click();
  await expect(example).toHaveCount(0);
  await evidence(info,fixture);
});

test("CAPTURE: 다크 프리셋에서도 버튼의 눌림과 화살표 이동, 복원이 유지된다", async ({page},info) => {
  await page.setViewportSize({width:390,height:844});
  const fixture = await setup(page);
  await page.addInitScript(()=>localStorage.setItem("daylo.style.v1",JSON.stringify({preset:"soft",mode:"dark"})));
  await openThinking(page);
  await expect(page.locator("html")).toHaveAttribute("data-scheme","dark");
  const button = page.locator("[data-daylo-thought-submit]");
  await expect(button).toHaveCSS("background-color","rgb(48, 83, 71)");
  await page.getByRole("textbox",{name:"생각 입력"}).fill(source);
  await expect(button).toHaveCSS("background-color","rgb(151, 223, 193)");
  await button.hover();
  await page.mouse.down();
  await expect.poll(()=>button.evaluate(el=>new DOMMatrix(getComputedStyle(el).transform).a)).toBeCloseTo(.975,2);
  await expect.poll(()=>button.locator(".daylo-submit-arrow").evaluate(el=>new DOMMatrix(getComputedStyle(el).transform).e)).toBeCloseTo(4,1);
  await screenshot(page,info,"press-dark");
  await page.mouse.move(50,600,{steps:3});
  await page.mouse.up();
  await expect(button).toHaveCSS("transform","none");
  await expect(button).toBeEnabled();
  expect(fixture.calls.filter(c=>c.name==="CreateThought")).toHaveLength(0);
  await evidence(info,fixture);
});

for (const width of [390, 1440]) {
  test(`AC-08/09: 지난 생각을 직접 선택하고 취소하거나 건너뛰고 날짜별 원문을 확인한다 · ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const fixture = await setup(page);
    const reflection = { id: "idea", title: "영어 단어 10개 읽기", dateKey: dateKey(new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate() - 2)), days: 2, sourceText: "영어 공부를 다시 시작하고 싶다." };
    const receipt = { id: "carry", thoughtSuggestionId: reflection.id, targetDateKey: tomorrow, dateKey: today,
      titles: [reflection.title], sourceTodoIds: [], targetPageId: "next" };
    let adds = 0, undos = 0;
    await page.route("**/graphql", async route => {
      const { query, variables } = route.request().postDataJSON();
      const send = (data: object) => route.fulfill({ json: { data } });
      const saved = { ...receipt, canUndo: !undos, undone: !!undos };
      if (query.includes("query ActivityDates")) return send({activityDates:[today]});
      if (query.includes("query RecapDates")) return send({recapDates:[today]});
      if (query.includes("query DailyRecap")) return send({ dailyRecap: {
        dateKey: today, generatedAt: todayDate.toISOString(), stale: false, suggestions: [],
        summary: "창가에서 책을 읽었어요.", reflection: adds > undos ? null : reflection,
      } });
      if (query.includes("query TodoCarries")) return send({ todoCarries: adds ? [saved] : [] });
      if (query.includes("mutation CarryTodos")) {
        expect(variables.input).toMatchObject({ dateKey: today, targetDateKey: tomorrow, thoughtSuggestionId: reflection.id, todoIds: [] });
        adds++;
        return send({ carryTodos: saved });
      }
      if (query.includes("mutation UndoTodoCarry")) {
        expect(variables.id).toBe(receipt.id);
        undos++;
        return send({ undoTodoCarry: { ...saved, undone: true, canUndo: false } });
      }
      return route.fallback();
    });
    await page.goto(`/#/date-tasks?date=${today}`);
    await page.getByRole("button", { name: "메뉴 열기" }).click();
    await page.getByRole("button", { name: "활동 기록", exact: true }).click();
    await page.locator(`[data-log-date="${today}"]`).click();
    const proposal = page.getByRole("heading", { name: "지난 생각에서" });
    await expect(proposal).toBeVisible();
    await expect(page.getByText(/지난 30일 중 2일/)).toBeVisible();
    await expect(page.getByText(reflection.title)).toBeVisible();
    await expect(page.getByText(/영어 공부를 다시 시작하고/)).toBeVisible();
    await page.screenshot({ path: info.outputPath("reflection.png"), animations: "disabled" });
    expect(adds).toBe(0);
    await page.getByRole("button", { name: "내일에 추가" }).click();
    await expect(page.getByText(/지난 생각에서 추가/)).toBeVisible();
    await expect(proposal).toHaveCount(0);
    await page.getByRole("button", { name: "실행 취소" }).click();
    await expect(proposal).toBeVisible();
    await page.getByRole("button", { name: "이번엔 건너뛰기" }).click();
    await expect(proposal).toHaveCount(0);
    await page.getByRole("button", { name: "이날 쓴 생각 보기" }).click();
    await expect(page.getByRole("button", { name: new RegExp(legacyText) })).toBeVisible();
    await expect(page.getByText("다른 날의 메모")).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("archive-day.png"), animations: "disabled" });
    await page.getByRole("button", { name: "모든 날짜 보기" }).click();
    await expect(page.getByText("다른 날의 메모")).toBeVisible();
    await page.getByRole("button", { name: "뒤로 가기" }).click();
    await expect(page.getByRole("button", { name: "이날 쓴 생각 보기" })).toBeVisible();
    await expect(proposal).toHaveCount(0);
    expect([adds, undos]).toEqual([1, 1]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await evidence(info, fixture);
  });
}

for (const action of ["이대로 정리하기", "수정하기"]) {
  test(`AC-03/05: 자기정정은 마지막 의도만 강조하고 선택 전까지 저장하지 않는다 · ${action}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const fixture = await setup(page);
    await openThinking(page);
    const editor = page.getByRole("textbox", { name: "생각 입력" });
    await editor.fill(correction);
    await page.getByRole("button", { name: "정리하기" }).click();
    await expect(page.getByRole("dialog").getByRole("status")).toContainText("선택 필요 2개");
    await expect(page.locator(".daylo-thought-review-source button[data-choice=unassigned]")).toHaveText(["밥먹고", "자야지"]);
    await expect(page.locator(".daylo-thought-review-source")).toContainText(correction);
    expect(fixture.calls.some(c => c.name === "ConfirmThought")).toBe(false);
    await page.screenshot({ path: info.outputPath("correction.png"), animations: "disabled" });
    if (action === "이대로 정리하기") {
      await expect(page.locator(".daylo-thought-review-source")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog", { name: "Thinking Space" })).toHaveCount(0);
      await page.getByRole("button", { name: "메뉴 열기" }).click();
      await page.getByRole("button", { name: "Thinking Space", exact: true }).click();
      await expect(page.locator(".daylo-thought-review-source button[data-choice=unassigned]")).toHaveText(["밥먹고", "자야지"]);
      expect(fixture.calls.some(c => c.name === "ConfirmThought")).toBe(false);
    }
    if (action === "이대로 정리하기") {
      await assign(page, 0, "오늘");
      await assign(page, 1, "오늘");
    }
    await page.getByRole("button", { name: action, exact: true }).click();
    if (action === "이대로 정리하기") {
      await expect(page.getByText("2개 추가됨", { exact: true })).toBeVisible();
      await expect(page.locator('[data-daylo-todo-id="thought-sleep"]')).toContainText("잠자기");
      await expect(page.locator('[data-daylo-todo-id="thought-meal"]')).toContainText("밥 먹기");
      expect(fixture.calls.filter(c => c.name === "ConfirmThought")).toMatchObject([{ id: "record-1", choices: [today, today] }]);
    } else {
      await expect(editor).toBeEditable();
      await expect(editor).toHaveValue(correction);
      expect(fixture.calls.filter(c => c.name === "CancelThoughtConversion").map(c => c.id)).toEqual(["record-1"]);
      expect(fixture.calls.some(c => c.name === "ConfirmThought")).toBe(false);
    }
    expect(fixture.calls.filter(c => c.name === "ConvertThought")).toHaveLength(1);
    await evidence(info, fixture);
  });
}

test("AC-03/05: 혼합 원문에서 분류 변경 후 재진입하면 할 일만 Flow로 전달한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await setup(page);
  await openThinking(page);
  await page.getByRole("textbox", { name: "생각 입력" }).fill(mixedSource);
  await page.getByRole("button", { name: "정리하기" }).click();
  const review = page.getByRole("group", { name: "강조한 구절" });
  const choices = review.getByRole("button");
  await expect(review).toHaveText(mixedSource);
  await expect(choices).toHaveText(["밥 먹고", "빨래해야지", "파리 여행도 가야겠다"]);
  await expect(choices.last()).toHaveAccessibleName(/현재 선택 필요/);
  await expect(page.getByRole("dialog").getByRole("status")).toContainText("선택 필요 3개");
  await screenshot(page, info, "mixed");
  const meal = choices.first();
  await assign(page, 0, "나중에");
  await assign(page, 0, "제외");
  await assign(page, 1, "오늘");
  await assign(page, 2, "나중에");
  await screenshot(page, info, "mixed-updated");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Thinking Space" })).toHaveCount(0);
  await page.getByRole("button", { name: "메뉴 열기" }).click();
  await page.getByRole("button", { name: "Thinking Space", exact: true }).click();
  await expect(meal).toHaveAccessibleName(/현재 제외/);
  await expect(choices.nth(1)).toHaveAttribute("data-label", "오늘");
  await expect(choices.last()).toHaveAttribute("data-label", "나중에");
  expect(fixture.calls.some(c => c.name === "ConfirmThought")).toBe(false);
  await page.getByRole("button", { name: "이대로 정리하기" }).click();
  await expect(page.locator(".daylo-thought-flight-target")).toHaveText(["빨래하기"]);
  await expect(page.getByText("1개 추가됨 · 나중에 1개 보관")).toBeVisible();
  await expect(page.locator('[data-daylo-todo-id^="thought-"]')).toHaveCount(1);
  await expect(page.locator('[data-daylo-todo-id="thought-laundry"]')).toContainText("빨래하기");
  expect(fixture.calls.filter(c => c.name === "ConfirmThought")).toMatchObject([{ id: "record-1", choices: ["exclude", today, "later"] }]);
  expect(fixture.calls.filter(c => c.name === "ConvertThought")).toHaveLength(1);
  await page.getByRole("button", { name: "안내 닫기" }).click();
  await openArchive(page);
  const record = page.getByRole("button", { name: /집에 가서 밥 먹고/ });
  await expect(record).toContainText("할 일 1개 · 나중에 1개");
  await record.click();
  await expect(page.getByText(mixedSource, { exact: true })).toBeVisible();
  await expect(page.getByText("파리 여행도 가야겠다", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^할 일 보기:/ })).toHaveAccessibleName("할 일 보기: 빨래하기");
  await screenshot(page, info, "mixed-archive");
  await evidence(info, fixture);
});

for (const choice of ["later", "exclude"]) {
  test(`AC-03/05/12: 날짜 없는 행동 하나는 자동 생성하지 않고 원문을 보존한다 · ${choice}`, async ({ page }, info) => {
    const exclude = choice === "exclude";
    await page.setViewportSize(exclude ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => localStorage.setItem("daylo.style.v1", JSON.stringify({ preset: "soft", mode: "dark" })));
    const fixture = await setup(page);
    await openThinking(page);
    await page.getByRole("textbox", { name: "생각 입력" }).fill(laterSource);
    await page.getByRole("button", { name: "정리하기" }).click();
    const phrase = page.getByRole("group", { name: "강조한 구절" }).getByRole("button");
    await expect(phrase).toHaveAccessibleName(/현재 선택 필요/);
    await phrase.press("Space");
    await page.getByRole("button", { name: exclude ? "제외" : "나중에", exact: true }).press("Enter");
    if (exclude) {
      await expect(phrase).toHaveAccessibleName(/현재 제외/);
      await expect(phrase).toBeFocused();
      // 스크롤 영역 첫 줄의 왼쪽 위에서도 키보드 포커스가 잘리지 않아야 한다.
      await expect.poll(() => phrase.evaluate(element => {
        const style = getComputedStyle(element);
        const visible = element.closest('[role="group"]')!.getBoundingClientRect();
        const bounds = element.getBoundingClientRect();
        const width = parseFloat(style.outlineWidth);
        const space = Math.min(bounds.left - visible.left, bounds.top - visible.top);
        return width > 0 && width + parseFloat(style.outlineOffset) <= space;
      })).toBe(true);
    }
    await expect(page.locator("html")).toHaveAttribute("data-scheme", "dark");
    await screenshot(page, info, choice + "-dark");
    await page.getByRole("button", { name: exclude ? "원문만 저장" : "이대로 정리하기" }).click();
    await expect(page.getByText(exclude ? "활동 기록에 원문만 저장했어요." : "나중에 할 일 1개를 보관했어요.")).toBeVisible();
    await expect(page.locator('[data-daylo-todo-id^="thought-"]')).toHaveCount(0);
    expect(fixture.calls.filter(c => c.name === "ConfirmThought")).toMatchObject([{ id: "record-1", choices: [choice] }]);
    expect(fixture.calls.filter(c => c.name === "CreateThought").map(c => c.input?.sourceText)).toEqual([laterSource]);
    await evidence(info, fixture);
  });
}


test("AC-03/05: 감정만 적어도 같은 시트에서 확인한 뒤 원문만 보관한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await setup(page);
  await openThinking(page);
  const note = "오늘은 조금 피곤하네.";
  await page.getByRole("textbox", { name: "생각 입력" }).fill(note);
  await page.getByRole("button", { name: "정리하기" }).click();
  const save = page.getByRole("button", { name: "원문만 저장" });
  await expect(save).toBeEnabled();
  await expect(page.getByRole("button", { name: "수정하기" })).toBeEnabled();
  await expect(page.getByRole("group", { name: "입력한 원문" })).toHaveText(note);
  await expect(page.getByText("할 일을 찾지 못했어요. 원문만 남길 수 있어요.")).toBeVisible();
  expect(fixture.records.get("record-1")?.state).toBe("review");
  expect(fixture.calls.some(c => c.name === "ConfirmThought")).toBe(false);
  await screenshot(page, info, "empty-review");
  await save.click();
  await expect(page.getByText("활동 기록에 원문만 저장했어요.")).toBeVisible();
  expect(fixture.calls.filter(c => c.name === "ConfirmThought")).toMatchObject([{ id: "record-1", choices: [] }]);
  expect(fixture.records.get("record-1")).toMatchObject({ state: "no_tasks", sourceText: note, results: [] });
  await expect(page.locator('[data-daylo-todo-id^="thought-"]')).toHaveCount(0);
  await evidence(info, fixture);
});

test("AC-03/05: 내일만 미리 지정하고 사용자가 바꾼 날짜와 나중에 선택을 보존한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await setup(page);
  await openThinking(page);
  await page.getByRole("textbox", { name: "생각 입력" }).fill(planSource);
  await page.getByRole("button", { name: "정리하기" }).click();
  const actions = phrases(page);
  const confirm = page.getByRole("button", { name: "이대로 정리하기" });
  await expect(actions).toHaveText(["밥먹고", "내일 포트폴리오 만들어야지", "파리 여행가야지"]);
  await expect(actions.first()).toHaveAttribute("data-choice", "unassigned");
  await expect(actions.nth(1)).toHaveAttribute("data-label", "내일");
  await expect(actions.last()).toHaveAttribute("data-choice", "unassigned");
  await expect(confirm).toBeDisabled();
  await screenshot(page, info, "plan-initial");
  await assign(page, 0, "오늘");
  await actions.nth(1).click();
  const field = page.getByLabel("날짜 지정", {exact: true});
  await field.click();
  await screenshot(page, info, "plan-dates");
  const selected = dateKey(new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate() + 3));
  await applyDate(page,selected);
  await expect(actions.nth(1)).toHaveAttribute("data-choice", "date");
  await expect(actions.nth(1)).not.toHaveAttribute("data-label", "내일");
  await expect(confirm).toBeDisabled();
  await assign(page, 2, "나중에");
  await expect(confirm).toBeEnabled();
  await screenshot(page, info, "plan-selected");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Thinking Space" })).toHaveCount(0);
  await page.getByRole("button", { name: "메뉴 열기" }).click();
  await page.getByRole("button", { name: "Thinking Space", exact: true }).click();
  await expect(actions.last()).toHaveAttribute("data-label", "나중에");
  expect(fixture.calls.some(c => c.name === "ConfirmThought")).toBe(false);
  await confirm.click();
  await expect(page.locator('[data-daylo-todo-id="thought-meal"]')).toBeVisible();
  await expect(page.locator('[data-daylo-todo-id^="thought-"]')).toHaveCount(1);
  expect(fixture.calls.filter(c => c.name === "ConfirmThought")).toMatchObject([{ choices: [today, selected, "later"] }]);
  await page.getByRole("button", { name: "다른 날짜 보기" }).click();
  await expect(page.locator(".daylo-home")).toHaveAttribute("data-daylo-date", selected);
  await expect(page.locator('[data-daylo-todo-id="thought-portfolio"]')).toContainText("포트폴리오 만들기");
  await evidence(info, fixture);
});

for (const mode of ["light", "dark"]) {
  test(`AC-03/12: 네 프리셋의 행동 하이라이트가 같은 원문 안에서 통일되고 테마마다 달라진다 · ${mode}`, async ({page},info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const fixture = await setup(page);
    const palettes = new Set<string>();
    for (const preset of ["original", "studio", "soft", "folio"]) {
      if (page.url() === "about:blank") await page.goto("/");
      await page.evaluate(style => localStorage.setItem("daylo.style.v1", JSON.stringify(style)), { preset, mode });
      await page.reload();
      await openThinking(page);
      await expect(page.locator("html")).toHaveAttribute("data-scheme", mode);
      await expect(page.locator("html")).toHaveAttribute("data-preset", preset);
      await page.getByRole("textbox", { name: "생각 입력" }).fill(planSource);
      await page.getByRole("button", { name: "정리하기" }).click();
      await expect(phrases(page)).toHaveCount(3);
      const colors = await phrases(page).evaluateAll(buttons => buttons.map(button => {
        const style = getComputedStyle(button);
        return [style.color, style.backgroundColor].join("|");
      }));
      expect(colors).toHaveLength(3);
      expect(new Set(colors).size).toBe(1);
      palettes.add(colors[0]);
      const sheet = page.getByRole("dialog", {name: "Thinking Space"});
      expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await screenshot(page, info, `plan-${preset}-${mode}`);
      await page.getByRole("button", { name: "수정하기" }).click();
      await expect(page.getByRole("textbox", { name: "생각 입력" })).toBeEditable();
    }
    expect(palettes.size).toBe(4);
    await evidence(info,fixture);
  });
}

async function openLater(page: Page, info?: TestInfo) {
  await page.getByRole("button", { name: "메뉴 열기" }).click();
  const menu = page.getByRole("navigation", { name: "Daylo 메뉴" });
  await expect(menu.getByRole("button")).toHaveText(["설정", "활동 기록", "나중에", "Thinking Space"]);
  if (info) await screenshot(page, info, "later-menu");
  await menu.getByRole("button", { name: "나중에", exact: true }).click();
  await expect(page.getByRole("heading", { name: "나중에", exact: true })).toBeVisible();
}

test("AC-02/08 나중에 목록 · 오늘 이동과 AI 첫걸음 날짜 지정을 독립적으로 확정한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await setup(page);
  fixture.seedLater();
  await page.goto(`/#/date-tasks?date=${today}&page=page-a`);
  await openLater(page, info);
  const meal = page.getByRole("region", { name: "나중에 할 일" }).getByRole("button", { name: /밥 먹기/ });
  const paris = page.getByRole("button", { name: /파리 여행 가기/ });
  await expect(meal).toBeVisible();
  await expect(paris).toBeVisible();
  await expect(page.getByRole("button", { name: /포트폴리오 만들기/ })).toBeVisible();
  expect(fixture.later.suggestions).toHaveLength(0);
  await screenshot(page, info, "later-list");
  await meal.click();
  await page.getByRole("button", { name: "오늘 할 일로 옮기기" }).click();
  await expect(meal).toHaveCount(0);
  expect(fixture.later.resolutions).toMatchObject([{ recordId: "record-seed", start: planSource.indexOf("밥먹고"), dateKey: today }]);
  await paris.click();
  const dialog = page.getByRole("dialog", { name: parisTitle });
  await expect(dialog).toBeVisible();
  await screenshot(page, info, "later-sheet");
  await dialog.getByRole("button", { name: /AI로 첫걸음 제안받기/ }).click();
  const idea = dialog.getByRole("button", { name: new RegExp(firstStep) });
  await expect(idea).toHaveAttribute("aria-pressed", "false");
  expect(fixture.later.resolutions).toHaveLength(1);
  expect(fixture.later.suggestions).toEqual([{ recordId: "record-seed", start: planSource.indexOf(laterSource) }]);
  await idea.click();
  await expect(idea).toHaveAttribute("aria-pressed", "true");
  await screenshot(page, info, "later-suggestion");
  await dialog.getByLabel("날짜 지정", { exact: true }).click();
  await applyDate(page,tomorrow);
  await expect(dialog).not.toBeVisible();
  await expect(paris).toHaveCount(0);
  expect(fixture.later.resolutions.slice(1)).toMatchObject([{
    recordId: "record-seed", start: planSource.indexOf(laterSource), dateKey: tomorrow, useSuggestion: true,
  }]);
  await page.getByRole("button", { name: "뒤로 가기" }).click();
  await expect(page.locator('[data-daylo-todo-id^="later-"]')).toHaveText(["밥 먹기"]);
  await expect(page.locator('[data-daylo-todo-id="existing-a"]')).toBeVisible();
  await page.goto(`/#/date-tasks?date=${tomorrow}`);
  await expect(page.locator('[data-daylo-todo-id^="later-"]')).toHaveText([firstStep]);
  await evidence(info, fixture);
});

test("AC-02/08 나중에 목록 · Thinking Space에서 보관하고 삭제해도 활동 기록 원문을 유지한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await setup(page);
  await openThinking(page);
  await page.getByRole("textbox", { name: "생각 입력" }).fill(laterSource);
  await page.getByRole("button", { name: "정리하기" }).click();
  await assign(page, 0, "나중에");
  await page.getByRole("button", { name: "이대로 정리하기" }).click();
  await expect(page.getByText("나중에 할 일 1개를 보관했어요.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Thinking Space" })).toHaveCount(0);
  await openLater(page);
  await page.getByRole("button", { name: /파리 여행 가기/ }).click();
  const dialog = page.getByRole("dialog", { name: parisTitle });
  const remove = dialog.getByRole("button", { name: "나중에에서 삭제" });
  await remove.click();
  await expect(dialog.getByText(/원문/)).toBeVisible();
  await screenshot(page, info, "later-remove");
  await dialog.getByRole("button", { name: "취소", exact: true }).click();
  expect(fixture.later.resolutions).toHaveLength(0);
  await remove.click();
  await dialog.getByRole("button", { name: "삭제", exact: true }).click();
  await expect(page.getByText("나중에 할 일이 없어요")).toBeVisible();
  await screenshot(page, info, "later-empty");
  expect(fixture.later.resolutions).toMatchObject([{ recordId: "record-1", start: 0, remove: true }]);
  await page.getByRole("button", { name: "뒤로 가기" }).click();
  await openArchive(page);
  await page.getByRole("button", { name: /파리 여행가야지/ }).click();
  await expect(page.getByText(laterSource, { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "나중에" })).toHaveCount(0);
  await evidence(info, fixture);
});

test("AC-02/05/12 나중에 목록 · 오류 재시도와 중복 및 AI 실패 시 보관 유지", async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("daylo.style.v1", JSON.stringify({ preset: "folio", mode: "dark" })));
  const fixture = await setup(page);
  fixture.seedLater();
  fixture.later.offline = true;
  await page.goto(`/#/date-tasks?date=${today}&page=page-a`);
  await openLater(page);
  const retry = page.getByRole("button", { name: "다시 시도" });
  await expect(retry).toBeVisible({ timeout: 12000 });
  fixture.later.offline = false;
  await retry.click();
  const paris = page.getByRole("button", { name: /파리 여행 가기/ });
  await expect(paris).toBeVisible();
  await screenshot(page, info, "later-desktop-dark");
  await paris.click();
  const dialog = page.getByRole("dialog", { name: parisTitle });
  fixture.later.aiUnavailable = true;
  await dialog.getByRole("button", { name: /AI로 첫걸음 제안받기/ }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  expect(fixture.later.resolutions).toHaveLength(0);
  expect(fixture.later.suggestions).toHaveLength(1);
  fixture.later.duplicate = true;
  await dialog.getByRole("button", { name: "오늘 할 일로 옮기기" }).click();
  await expect(dialog.getByRole("alert")).toContainText("그날 같은 할 일이 있어요.");
  expect(fixture.later.resolutions).toHaveLength(1);
  if (await dialog.isVisible()) await dialog.getByRole("button", { name: "닫기" }).click();
  await expect(paris).toBeVisible();
  expect(await page.locator("body").evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await evidence(info, fixture);
});

test("CAPTURE: iOS 키보드 겹침만 전달돼도 긴 글 아래 정리 버튼을 누르고 저장 오류를 확인한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { calls, errors, unexpectedRequests } = await setup(page, { failCreate: true });
  await openThinking(page);
  const input = page.getByRole("textbox", { name: "생각 입력" });
  const text = "테스트 메모\n".repeat(30);
  await input.fill(text);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("daylo:keyboard-inset", { detail: 360 })));
  const button = page.getByRole("button", { name: "정리하기" });
  await expect.poll(() => button.evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThan(484);
  await page.locator(".daylo-thinking-sheet").evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  const position = await button.boundingBox();
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", { configurable: true, value: 484 });
    viewport.dispatchEvent(new Event("resize"));
  });
  expect(await button.boundingBox()).toEqual(position);
  await screenshot(page, info, "ios-inset");
  await button.click();
  await page.evaluate(() => {
    Reflect.deleteProperty(window.visualViewport!, "height");
    window.visualViewport!.dispatchEvent(new Event("resize"));
    window.dispatchEvent(new CustomEvent("daylo:keyboard-inset", { detail: 0 }));
  });
  const alert = page.getByRole("alert");
  await expect(alert).toHaveText("저장 여부를 확인할 수 없어요.");
  await expect(input).toHaveValue(text);
  expect(calls.filter(call => call.name === "CreateThought")).toHaveLength(1);
  expect(errors).toEqual([]);
  expect(unexpectedRequests).toEqual([]);
  const retry = page.getByRole("button", { name: "다시 시도" });
  await expect(retry).toBeEnabled();
  await expect.poll(() => retry.evaluate(el => el.getBoundingClientRect().bottom)).toBeGreaterThan(800);
  await page.screenshot({ path: info.outputPath("save-error.png"), animations: "disabled" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(retry).toBeInViewport();
  await expect(alert).toBeInViewport();
});

test.describe("Thinking Space 터치 입력", () => {
  test.use({ hasTouch: true });
  for (const [width, height, keyboard, reported] of [[390, 844, 380, false], [320, 568, 320, true]] as const) {
    test(`키보드 높이 ${reported ? "수신" : "미수신"} 시 긴 입력 아래 정리하기를 한 번에 누른다`, async ({ page }, info) => {
      await page.setViewportSize({ width, height });
      const { calls } = await setup(page, { failCreate: true });
      await openThinking(page);
      const input = page.getByRole("textbox", { name: "생각 입력" });
      await input.tap();
      if (reported) await page.evaluate(detail => window.dispatchEvent(new CustomEvent("daylo:keyboard-inset", { detail })), keyboard);
      await input.fill("오늘 할 일 확인하기\n".repeat(25));
      const submit = page.getByRole("button", { name: "정리하기" });
      await expect.poll(() => submit.evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThan(height - keyboard);
      await screenshot(page, info, "keyboard-touch");
      await submit.tap();
      await expect(page.getByRole("alert")).toHaveText("저장 여부를 확인할 수 없어요.");
      expect(calls.filter(call => call.name === "CreateThought")).toHaveLength(1);
    });
  }
});

test.describe("iOS Thinking Space 가시 영역", () => {
  test.use({ hasTouch: true, viewport: { width: 402, height: 812 } });
  test("한글 키보드 높이가 일부만 전달된 경우에도 짧은 입력과 정리 버튼을 함께 표시한다", async ({ page }, info) => {
    const { calls } = await setup(page, { failCreate: true });
    await openThinking(page);
    const input = page.getByRole("textbox", { name: "생각 입력" });
    await input.tap();
    await input.fill("여행가기");
    await page.evaluate(() => {
      const viewport = window.visualViewport!;
      Object.defineProperty(viewport, "height", { configurable: true, value: 602 });
      viewport.dispatchEvent(new Event("resize"));
    });
    const submit = page.getByRole("button", { name: "정리하기" });
    // 874pt 화면에서 상단 안전 영역 62pt를 제외한 웹 영역의 459pt부터 가려지는 조건.
    await expect.poll(() => submit.evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThan(459);
    await expect(input).toBeInViewport({ ratio: 1 });
    await screenshot(page, info, "korean-keyboard");
    await submit.tap();
    await expect(page.getByRole("alert")).toBeVisible();
    expect(calls.filter(call => call.name === "CreateThought")).toHaveLength(1);
  });
});

test.describe("생각 초안 지우기", () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 700 } });
  test("제목 옆에서 지우고 되돌려도 입력을 유지하고 닫기와 구분한다", async ({ page }, info) => {
    const { calls } = await setup(page);
    await openThinking(page);
    const input = page.getByRole("textbox", { name: "생각 입력" });
    const header = page.locator(".daylo-capture-head");
    const clear = header.getByRole("button", { name: "지우기" });
    const undo = header.getByRole("button", { name: "실행 취소" });
    await expect(clear).toHaveCount(0);
    await input.tap();
    await input.fill("여행가기");
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("daylo:keyboard-inset", { detail: 310 })));
    await expect(clear).toBeVisible();
    await screenshot(page, info, "clear");
    await clear.tap();
    await expect(input).toHaveValue("");
    await expect(input).toBeFocused();
    await screenshot(page, info, "undo");
    await undo.tap();
    await expect(input).toHaveValue("여행가기");
    await expect(input).toBeFocused();
    await clear.tap();
    await input.fill("다른 생각");
    await expect(undo).toHaveCount(0);
    await page.touchscreen.tap(100, 50);
    await expect(input).toHaveCount(0);
    await openThinking(page);
    await expect(input).toHaveValue("다른 생각");
    await clear.tap();
    await header.getByRole("button", { name: "닫기" }).tap();
    await openThinking(page);
    await expect(input).toHaveValue("");
    expect(calls.filter(call => call.name === "CreateThought")).toHaveLength(0);
  });
});

test.describe("Thinking Space 시트 모션", () => {
  test.use({ hasTouch: true, viewport: { width: 402, height: 476 } });

  // iOS가 키보드만큼 화면을 줄인 상태에서 실제 헤더와 정리 버튼의 이동을 기록한다.
  async function openEditor(page: Page) {
    await setup(page);
    await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => {
      Object.assign(document.documentElement.dataset, {
        nativeResizeHost: "ios", keyboardContainerHeight: "812", keyboardResized: "336",
      });
    }));
    await openThinking(page);
    const input = page.getByRole("textbox", { name: "생각 입력" });
    await input.tap();
    await page.locator(".daylo-thinking-sheet").evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
    return input;
  }

  async function sample(page: Page, action: () => Promise<void>) {
    const trace = await page.evaluateHandle(() => {
      const points: { top: number; bottom: number }[] = [];
      const header = document.querySelector(".daylo-capture-head")!;
      const button = document.querySelector(".daylo-thought-submit")!;
      function frame() {
        if (!header.isConnected) return;
        points.push({ top: header.getBoundingClientRect().top, bottom: button.getBoundingClientRect().bottom });
        id = requestAnimationFrame(frame);
      }
      let id = 0;
      frame();
      return () => { cancelAnimationFrame(id); return points; };
    });
    await action();
    await page.waitForTimeout(350);
    const frames = await trace.evaluate(stop => stop());
    await trace.dispose();
    return frames;
  }

  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    test(`긴 초안 지우기와 복원 시 버튼과 포커스 유지 (${reducedMotion})`, async ({ page }, info) => {
      await page.emulateMedia({ reducedMotion });
      const input = await openEditor(page);
      const text = "주말 여행 일정 정리하기. 이동 수단과 숙소 알아보기. ".repeat(10);
      await input.fill(text);
      await screenshot(page, info, "long-draft");
      for (const [label, expected] of [["지우기", ""], ["실행 취소", text]]) {
        const frames = await sample(page, () => page.getByRole("button", { name: label, exact: true }).tap());
        await expect(input).toBeFocused();
        await expect(input).toHaveValue(expected);
        const start = frames[0].top;
        const end = frames[frames.length - 1].top;
        expect((end - start) * (expected ? -1 : 1)).toBeGreaterThan(50);
        expect(frames.some(f => f.top > Math.min(start, end) + 1 && f.top < Math.max(start, end) - 1)).toBe(reducedMotion === "no-preference");
        expect(Math.max(...frames.map(f => Math.abs(f.bottom - 466)))).toBeLessThan(1);
      }
    });
  }

  test("짧게 끌면 복귀하고 길게 끌면 중복 닫기에도 홈으로 한 번만 돌아간다", async ({ page }) => {
    const input = await openEditor(page);
    await input.fill("여행가기");
    const header = page.locator(".daylo-capture-head");
    const top = await header.evaluate(el => el.getBoundingClientRect().top);
    const drag = async (offset: number) => {
      await page.mouse.move(180, top + 10);
      await page.mouse.down();
      await page.mouse.move(180, top + 10 + offset, { steps: 4 });
    };
    await drag(46);
    const back = await sample(page, () => page.mouse.up());
    expect(back.some(f => f.top > top + 1 && f.top < top + 45)).toBe(true);
    expect(back[back.length - 1].top).toBeCloseTo(top, 0);
    await expect(input).toHaveValue("여행가기");
    await drag(90);
    const exit = await sample(page, async () => {
      await page.mouse.up();
      await page.keyboard.press("Escape");
    });
    expect(exit.some(f => f.top > top + 92)).toBe(true);
    await expect(input).toHaveCount(0);
    await expect(page.getByRole("button", { name: "메뉴 열기" })).toBeVisible();
    await expect(page).toHaveURL(/#\/date-tasks/);
  });
});

test.describe("iOS WebView 크기 조절", () => {
  test.use({ hasTouch: true, viewport: { width: 402, height: 812 } });
  test("키보드 신호가 앞서도 컨테이너를 따라 한 번만 움직이고 닫힐 때 되튀지 않는다", async ({ page }, info) => {
    await setup(page);
    await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.dataset.nativeResizeHost = "ios";
      document.documentElement.style.setProperty("--native-safe-area-inset-bottom", "34px");
    }));
    await openThinking(page);
    const editor = page.getByRole("textbox", { name: "생각 입력" });
    const submit = page.getByRole("button", { name: "정리하기" });
    const bottom = () => submit.evaluate(el => el.getBoundingClientRect().bottom);
    await editor.tap();
    await editor.fill("여행가기");
    await page.evaluate(() => {
      Object.defineProperty(window.visualViewport, "height", { configurable: true, value: 459 });
      window.visualViewport!.dispatchEvent(new Event("resize"));
    });
    await page.waitForTimeout(400);
    await expect.poll(bottom).toBe(760);
    const signal = (open: boolean) => page.evaluate(visible => {
      const root = document.documentElement;
      if (visible) {
        root.dataset.keyboardContainerHeight = "812";
        root.dataset.keyboardResized = "353";
      } else {
        delete root.dataset.keyboardContainerHeight;
        delete root.dataset.keyboardResized;
      }
      window.dispatchEvent(new CustomEvent("daylo:keyboard-inset", { detail: 0 }));
    }, open);
    await signal(true);
    expect(await bottom()).toBe(760);
    const resize = async (height: number) => {
      await page.setViewportSize({ width: 402, height });
      const progress = (812 - height) / 353;
      const expected = height - (52 * (1 - progress) + 10 * progress);
      await expect.poll(async () => Math.abs(await bottom() - expected)).toBeLessThan(1);
    };
    for (const height of [780, 700, 612, 521, 459]) await resize(height);
    await screenshot(page, info, "native-keyboard-open");
    await signal(false);
    expect(await bottom()).toBe(449);
    for (const height of [521, 612, 700, 780, 812]) await resize(height);
    await expect(editor).toHaveValue("여행가기");
    await expect(editor).toBeFocused();
  });

  test("키보드가 앱 높이를 줄이면 정리 버튼을 WebView 하단에 한 번만 맞춘다", async ({ page }) => {
    await setup(page, { failCreate: true });
    await openThinking(page);
    const editor = page.getByRole("textbox", { name: "생각 입력" });
    const submit = page.getByRole("button", { name: "정리하기" });
    await editor.tap();
    await editor.fill("여행가기");
    await page.evaluate(() => {
      document.documentElement.dataset.keyboardResized = "true";
      window.dispatchEvent(new CustomEvent("daylo:keyboard-inset", { detail: 0 }));
    });
    for (const height of [459, 416, 508]) {
      await page.setViewportSize({ width: 402, height });
      await expect.poll(() => submit.evaluate(el => el.getBoundingClientRect().bottom)).toBe(height - 10);
      await expect(editor).toBeFocused();
      await expect(editor).toBeInViewport({ ratio: 1 });
    }
    await submit.tap();
    await expect(page.getByRole("alert")).toBeVisible();
    await page.evaluate(() => {
      delete document.documentElement.dataset.keyboardResized;
      window.dispatchEvent(new CustomEvent("daylo:keyboard-inset", { detail: 0 }));
    });
    await page.setViewportSize({ width: 402, height: 812 });
    await expect(editor).toHaveValue("여행가기");
    await expect.poll(() => page.getByRole("button", { name: "다시 시도" }).evaluate(el => el.getBoundingClientRect().bottom)).toBeGreaterThan(760);
  });

  test("키보드 높이가 중복 보고되거나 닫힌 뒤 이전 높이가 남아도 시트와 홈이 실제 화면을 채운다", async ({ page }) => {
    await setup(page);
    await openThinking(page);
    await page.getByRole("textbox", { name: "생각 입력" }).tap();
    await page.setViewportSize({ width: 402, height: 511 });
    await page.evaluate(() => {
      const root = document.documentElement;
      root.dataset.keyboardResized = "true";
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 210 });
      root.style.setProperty("--app-viewport-height", "210px");
      window.dispatchEvent(new CustomEvent("daylo:keyboard-inset", { detail: 0 }));
    });
    const submit = page.getByRole("button", { name: "정리하기" });
    await expect.poll(() => submit.evaluate(el => el.getBoundingClientRect().bottom)).toBe(501);
    await page.mouse.click(12, 10);
    await expect(submit).toBeHidden();
    await page.evaluate(() => {
      delete document.documentElement.dataset.keyboardResized;
      Reflect.deleteProperty(window, "innerHeight");
      document.documentElement.style.setProperty("--app-viewport-height", "511px");
      window.dispatchEvent(new CustomEvent("daylo:keyboard-inset", { detail: 0 }));
    });
    await page.setViewportSize({ width: 402, height: 812 });
    await expect(page.locator(".app-root")).toHaveCSS("height", "812px");
  });
});

test.describe("추론한 할 일", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  async function openReview(page: Page, text: string) {
    const fixture = await setup(page);
    await openThinking(page);
    await page.getByRole("textbox", { name: "생각 입력" }).fill(text);
    await page.getByRole("button", { name: "정리하기" }).tap();
    const source = page.getByRole("group", { name: "강조한 구절" });
    const suggestions = page.getByRole("region", { name: "이렇게 정리해 봤어요" });
    await expect(source).toHaveText(text);
    const row = suggestions.getByRole("button", { name: new RegExp(inferredTitle) });
    await expect(row).toHaveAccessibleName(/현재 선택 안 함/);
    const phrase = source.locator('[data-choice="inferred"]');
    await expect(phrase).toHaveText(inferredSource);
    await expect(phrase).toHaveAccessibleName(/AI 추천, 선택 안 함/);
    return { fixture, source, row, phrase };
  }

  test("명시한 행동만 필수로 배치하고 건너뛴 추천은 원래 순서대로 제외한다", async ({ page }, info) => {
    const { fixture, row } = await openReview(page, mixedInference);
    const confirm = page.getByRole("button", { name: "이대로 정리하기" });
    await expect(confirm).toBeDisabled();
    await expect(page.getByRole("dialog").getByRole("status")).toContainText("선택 필요 1개");
    await expect(row).toHaveAttribute("data-suggestion-index", "1");
    await assign(page, 0, "오늘");
    await expect(phrases(page).last()).toBeInViewport({ ratio: 1 });
    await expect(confirm).toBeEnabled();
    expect(fixture.calls.some(c => c.name === "ConfirmThought")).toBe(false);
    await screenshot(page, info, "plan-inferred-mixed");
    await confirm.tap();
    await expect(page.locator('[data-daylo-todo-id="thought-shop"]')).toBeVisible();
    expect(fixture.calls.filter(c => c.name === "ConfirmThought")).toMatchObject([{ choices: [today, "exclude", tomorrow] }]);
    expect(fixture.records.get("record-1")?.results.map(item => item.title)).toEqual(["장보기", "운동하기"]);
    await evidence(info, fixture);
  });

  test("추천만 있을 때 선택하지 않으면 원문만 저장한다", async ({ page }, info) => {
    const { fixture, phrase } = await openReview(page, inferredSource);
    const motion = await phrase.evaluate(el => [...el.querySelectorAll("svg,mark")].map(node => {
      const style = getComputedStyle(node);
      return { animated: style.animationName !== "none", iterations: style.animationIterationCount };
    }));
    expect(motion).toEqual([{ animated: true, iterations: "1" }, { animated: true, iterations: "1" }]);
    const save = page.getByRole("button", { name: "원문만 저장" });
    await expect(save).toBeEnabled();
    await expect(page.getByRole("dialog").getByRole("status")).toContainText("선택하지 않은 추천은 추가되지 않아요.");
    await screenshot(page, info, "plan-inferred-only");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "메뉴 열기" }).tap();
    await page.getByRole("button", { name: "Thinking Space", exact: true }).tap();
    await expect(phrase).toBeVisible();
    await expect(phrase.locator("mark")).toHaveCSS("animation-name", "none");
    await expect(phrase.locator("svg")).toHaveCSS("animation-name", "none");
    await save.tap();
    await expect(page.getByText("활동 기록에 원문만 저장했어요.")).toBeVisible();
    expect(fixture.calls.filter(c => c.name === "ConfirmThought")).toMatchObject([{ choices: ["exclude"] }]);
    expect(fixture.records.get("record-1")).toMatchObject({ sourceText: inferredSource, results: [] });
    await evidence(info, fixture);
  });

  test("좁은 화면에서 원문과 추천이 같은 배치를 열고 제외 후에도 다시 선택할 수 있다", async ({ page }, info) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { fixture, source, row, phrase } = await openReview(page, inferredSource);
    const picker = page.getByRole("group", { name: "할 일 배치" });
    expect(await source.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect(await phrase.evaluate(el => [...el.querySelectorAll("svg,mark")].map(node =>
      getComputedStyle(node).animationName))).toEqual(["none", "none"]);
    expect(await phrase.evaluate(el => el.getBoundingClientRect().height > parseFloat(getComputedStyle(el).lineHeight))).toBe(true);
    await phrase.tap();
    await expect(row).toHaveAttribute("aria-expanded", "true");
    await expect(picker.getByRole("button", { name: "오늘" })).toBeFocused();
    await screenshot(page, info, "plan-inferred-narrow");
    await picker.getByRole("button", { name: "제외" }).tap();
    await expect(source).toHaveText(inferredSource);
    await expect(source.getByRole("button")).toHaveCount(0);
    await expect(row).toHaveAccessibleName(/현재 제외/);
    await expect(row).toBeFocused();
    await row.tap();
    await picker.getByRole("button", { name: "나중에" }).tap();
    const restored = source.locator("[data-source-index='0']");
    await expect(restored).toHaveAttribute("data-label", "나중에");
    await row.tap();
    await expect(restored).toHaveAttribute("aria-expanded", "true");
    await picker.getByRole("button", { name: "오늘" }).tap();
    await expect(restored).toHaveAttribute("data-label", "오늘");
    await expect(row).toHaveAccessibleName(/현재 오늘/);
    await screenshot(page, info, "plan-inferred-selected");
    await page.getByRole("button", { name: "이대로 정리하기" }).tap();
    await expect(page.locator('[data-daylo-todo-id="thought-scroll"]')).toContainText(inferredTitle);
    expect(fixture.calls.filter(c => c.name === "ConfirmThought")).toMatchObject([{ choices: [today] }]);
    expect(fixture.calls.filter(c => c.name === "ConvertThought")).toHaveLength(1);
    await evidence(info, fixture);
  });
});

test.describe("완료 기록 추천", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  async function toggleHistory(page: Page, enabled: boolean) {
    await page.goto("/#/settings/privacy");
    const toggle = page.getByRole("switch", { name: "완료 기록으로 할 일 추천" });
    await expect(toggle).toHaveAttribute("aria-checked", String(!enabled));
    await toggle.tap();
    await expect(toggle).toHaveAttribute("aria-checked", String(enabled));
  }

  async function organize(page: Page) {
    await openThinking(page);
    await page.getByRole("textbox", { name: "생각 입력" }).fill(travelSource);
    await expect(page.getByText(historyHeading)).toHaveCount(0);
    await page.getByRole("button", { name: "정리하기" }).tap();
    await expect(page.getByRole("group", { name: "강조한 구절" })).toHaveText(travelSource);
    await expect(page.getByRole("region", { name: "이렇게 정리해 봤어요" })).toContainText("첫날 이동 경로 다시 짜기");
    return page.getByRole("region", { name: historyHeading });
  }

  test("기본 설정에서는 기록을 요청하지 않고 기존 추론만 표시한다", async ({ page }, info) => {
    const fixture = await setup(page);
    const history = await organize(page);
    await expect(history).toHaveCount(0);
    expect(fixture.calls.filter(c => c.name === "ConvertThought")).toMatchObject([{ includeHistory: false }]);
    await evidence(info, fixture);
  });

  test("과거 기록과 원문 추론을 분리하고 선택한 기록만 현재 페이지에 추가한다", async ({ page }, info) => {
    const fixture = await setup(page);
    await toggleHistory(page, true);
    await screenshot(page, info, "plan-history-setting");
    const history = await organize(page);
    await expect(history.locator("time")).toHaveAttribute("datetime", "2025-05-21");
    await expect(phrases(page)).toHaveCount(2);
    expect(fixture.calls.filter(c => c.name === "ConvertThought")).toMatchObject([{ includeHistory: true }]);
    const first = history.getByRole("button", { name: /렌터카 예약하기/ });
    await expect(first).toHaveAccessibleName(/선택 안 함/);
    await screenshot(page, info, "plan-history");
    await first.tap();
    await page.getByRole("group", { name: "할 일 배치" }).getByRole("button", { name: "오늘" }).tap();
    await expect(first).toHaveAccessibleName(/오늘/);
    const confirm = page.getByRole("button", { name: "이대로 정리하기" });
    await expect(confirm).toBeInViewport({ ratio: 1 });
    await confirm.tap();
    await expect(page.locator('[data-daylo-todo-id="thought-history-0"]')).toContainText(travelTitles[0]);
    expect(fixture.calls.filter(c => c.name === "ConfirmThought")).toMatchObject([{ choices: [today, "exclude", today, "exclude"] }]);
    expect(fixture.records.get("record-1")?.results.map(r => r.title)).toEqual(["제주 여행 준비하기", travelTitles[0]]);
    await evidence(info, fixture);
  });

  test("작은 화면에서 과거 추천을 제외하거나 나중에 보관한다", async ({ page }, info) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const fixture = await setup(page);
    await toggleHistory(page, true);
    const history = await organize(page);
    const picker = page.getByRole("group", { name: "할 일 배치" });
    await history.getByRole("button", { name: /렌터카/ }).tap();
    await picker.getByRole("button", { name: "제외" }).tap();
    await history.getByRole("button", { name: /여행자 보험/ }).tap();
    await picker.getByRole("button", { name: "나중에" }).tap();
    await expect(page.getByRole("group", { name: "강조한 구절" })).toHaveText(travelSource);
    const confirm = page.getByRole("button", { name: "이대로 정리하기" });
    await expect(confirm).toBeInViewport({ ratio: 1 });
    await screenshot(page, info, "plan-history-narrow");
    const inferred = page.getByRole("button", { name: /첫날 이동 경로 다시 짜기/ });
    await inferred.tap();
    await picker.getByRole("button", { name: "제외" }).tap();
    await expect(inferred).toBeInViewport();
    await expect(confirm).toBeInViewport({ ratio: 1 });
    await confirm.tap();
    await expect(page.locator('[data-daylo-todo-id="thought-trip"]')).toBeVisible();
    expect(fixture.calls.filter(c => c.name === "ConfirmThought")).toMatchObject([{ choices: [today, "exclude", "exclude", "later"] }]);
    await evidence(info, fixture);
  });

  test("검토 중 선택한 과거 추천은 설정을 끈 뒤 다시 열면 확정하지 않는다", async ({ page }, info) => {
    const fixture = await setup(page);
    await toggleHistory(page, true);
    const history = await organize(page);
    await history.getByRole("button", { name: /렌터카/ }).tap();
    await page.getByRole("group", { name: "할 일 배치" }).getByRole("button", { name: "오늘" }).tap();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Thinking Space" })).toHaveCount(0);
    await toggleHistory(page, false);
    // 검토 중이던 초안을 복원하면 입력란 없이 배치 화면으로 바로 진입한다.
    await page.goto(`/#/date-tasks?date=${today}&page=page-a`);
    await page.getByRole("button", { name: "메뉴 열기" }).tap();
    await page.getByRole("button", { name: "Thinking Space", exact: true }).tap();
    const confirm = page.getByRole("button", { name: "이대로 정리하기" });
    await expect(confirm).toBeEnabled();
    await expect(history).toHaveCount(0);
    await confirm.tap();
    await expect(page.locator('[data-daylo-todo-id="thought-trip"]')).toBeVisible();
    expect(fixture.records.get("record-1")?.results.map(r => r.title)).toEqual(["제주 여행 준비하기"]);
    await evidence(info, fixture);
  });
});

test.describe("남은 할 일 일괄 배치", () => {
  test.use({ hasTouch: true });

  async function review(page: Page, text: string) {
    const fixture = await setup(page);
    await openThinking(page);
    await page.getByRole("textbox", { name: "생각 입력" }).fill(text);
    await page.getByRole("button", { name: "정리하기", exact: true }).tap();
    const sheet = page.getByRole("dialog", { name: "Thinking Space" });
    const more = sheet.getByRole("button", { name: "남은 2개 다른 곳에 배치" });
    const picker = sheet.getByRole("group", { name: "남은 할 일 배치" });
    const undo = sheet.getByRole("button", { name: "일괄 선택 되돌리기" });
    const confirm = sheet.getByRole("button", { name: "이대로 정리하기" });
    await expect(confirm).toBeDisabled();
    return { fixture, more, picker, undo, confirm };
  }

  test("좁은 화면에서 선택창을 닫고 다시 열어 명시된 날짜를 유지한 채 나머지 날짜를 지정한다", async ({ page }, info) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { fixture, more, picker, undo, confirm } = await review(page, planSource);
    await expect(more).toBeInViewport({ ratio: 1 });
    await more.tap();
    await expect(picker.getByRole("button", { name: "내일" })).toBeFocused();
    await expect(picker).toBeInViewport({ ratio: 1 });
    await expect(phrases(page).last()).toBeInViewport({ ratio: 1 });
    expect(await picker.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await screenshot(page, info, "plan-bulk-picker-320");
    await page.keyboard.press("Escape");
    await expect(picker).toHaveCount(0);
    await expect(more).toBeFocused();
    await expect(confirm).toBeDisabled();

    await more.tap();
    const selected = dateKey(new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate() + 3));
    await picker.getByLabel("날짜 지정", { exact: true }).click();
    await applyDate(page,selected);
    await expect(phrases(page).nth(1)).toHaveAttribute("data-label", "내일");
    await expect(phrases(page).last()).toBeInViewport({ ratio: 1 });
    await expect(undo).toBeInViewport({ ratio: 1 });
    await expect(confirm).toBeEnabled();
    await screenshot(page, info, "plan-bulk-date-320");
    expect(fixture.calls.some(call => call.name === "ConfirmThought")).toBe(false);
    await confirm.tap();
    await expect(page.getByRole("dialog", { name: "Thinking Space" })).toHaveCount(0);
    expect(fixture.calls.filter(call => call.name === "ConfirmThought")).toMatchObject([
      { choices: [selected, tomorrow, selected] },
    ]);
    await evidence(info, fixture);
  });

  test("내일로 선택하고 한 건을 수정한 뒤 되돌려도 개별 수정과 미선택 추천을 유지한다", async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { fixture, more, picker, undo, confirm } = await review(page, bulkInference);
    const suggestion = page.getByRole("region", { name: "이렇게 정리해 봤어요" }).getByRole("button");
    await more.tap();
    await picker.getByRole("button", { name: "내일" }).tap();
    await expect(phrases(page).first()).toHaveAccessibleName(/현재 내일/);
    await expect(phrases(page).last()).toHaveAccessibleName(/현재 내일/);
    await expect(suggestion).toHaveAccessibleName(/현재 선택 안 함/);
    await expect(confirm).toBeEnabled();
    await screenshot(page, info, "plan-bulk-tomorrow-390");
    await assign(page, 0, "나중에");
    await undo.tap();
    await expect(phrases(page).first()).toHaveAccessibleName(/현재 나중에/);
    await expect(phrases(page).last()).toHaveAccessibleName(/현재 선택 필요/);
    await expect(suggestion).toHaveAccessibleName(/현재 선택 안 함/);
    await expect(confirm).toBeDisabled();
    await expect(undo).toHaveCount(0);
    await assign(page, 2, "오늘");
    await confirm.tap();
    await expect(page.locator('[data-daylo-todo-id="thought-exercise"]')).toBeVisible();
    expect(fixture.calls.filter(call => call.name === "ConfirmThought")).toMatchObject([
      { choices: ["later", "exclude", today] },
    ]);
    await evidence(info, fixture);
  });

  test("사용자가 미리 지정한 한 건을 유지하고 나머지를 나중에 보관한다", async ({ page }, info) => {
    await page.setViewportSize({ width: 320, height: 640 });
    const { fixture, more, picker, undo, confirm } = await review(page, mixedSource);
    await assign(page, 1, "오늘");
    await more.tap();
    await picker.getByRole("button", { name: "일괄 배치 닫기" }).tap();
    await expect(more).toBeFocused();
    await more.tap();
    await picker.getByRole("button", { name: "나중에" }).tap();
    await expect(undo).toBeVisible();
    await expect(phrases(page).nth(1)).toHaveAccessibleName(/현재 오늘/);
    await screenshot(page, info, "plan-bulk-later-320");
    await confirm.tap();
    await expect(page.locator('[data-daylo-todo-id="thought-laundry"]')).toBeVisible();
    expect(fixture.calls.filter(call => call.name === "ConfirmThought")).toMatchObject([
      { choices: ["later", today, "later"] },
    ]);
    await evidence(info, fixture);
  });

  test("검토를 다시 열어 오늘로 일괄 선택한 항목만 되돌리고 직접 고른 추천은 남긴다", async ({ page }, info) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const { fixture, more, picker, undo, confirm } = await review(page, bulkInference);
    const suggestion = page.getByRole("region", { name: "이렇게 정리해 봤어요" }).getByRole("button");
    await suggestion.click();
    await page.getByRole("group", { name: "할 일 배치", exact: true }).getByRole("button", { name: "오늘" }).click();
    await page.getByRole("button", { name: "남은 2개 오늘로" }).click();
    await expect(undo).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Thinking Space" })).toHaveCount(0);
    await page.getByRole("button", { name: "메뉴 열기" }).click();
    await page.getByRole("button", { name: "Thinking Space", exact: true }).click();
    await undo.click();
    await expect(suggestion).toHaveAccessibleName(/현재 오늘/);
    await expect(confirm).toBeDisabled();
    await more.click();
    await screenshot(page, info, "plan-bulk-picker-1440");
    await picker.getByRole("button", { name: "내일" }).click();
    await confirm.click();
    await expect(page.locator('[data-daylo-todo-id="thought-scroll"]')).toBeVisible();
    expect(fixture.calls.filter(call => call.name === "ConfirmThought")).toMatchObject([
      { choices: [tomorrow, today, tomorrow] },
    ]);
    await evidence(info, fixture);
  });
});

test("핍 일정 · 미리보기를 닫으면 원문을 유지하고 확인했을 때만 예약 시간을 반영한다", async ({page},info) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const fixture = await setup(page);
  const command = "내일 회의 오후 3시로 옮겨줘";
  const scheduledStartAt = new Date(tomorrow + "T15:00:00").toISOString();
  const previews: unknown[] = [];
  const writes: unknown[] = [];
  await page.route("**/graphql", route => {
    const { query, variables } = route.request().postDataJSON();
    if (query.includes("mutation PreviewSchedule")) {
      previews.push(variables.input);
      return route.fulfill({ json: { data: { previewSchedule: { dateKey: tomorrow, targetDateKey: tomorrow,
        expectedRevision: 7, scheduledStartAt, reason: "예약 시각을 확인해 주세요.",
        items: [{ id: "meeting", content: "회의", scheduledStartAt: null, targetFocusMinutes: 30 }] } } } });
    }
    if (query.includes("mutation ConfirmScheduleTime")) {
      writes.push(variables.input);
      return route.fulfill({ json: { data: { confirmScheduleTime: true } } });
    }
    return route.fallback();
  });
  await openThinking(page);
  const button = (name:string) => page.getByRole("button", {name, exact:true});
  const editor = page.getByRole("textbox",{name:"생각 입력"});
  await editor.fill(command);
  await button("일정 조정").click();
  await expect(page.getByRole("textbox",{name:"일정 요청"})).toHaveValue(command);
  await button("변경 미리보기").click();
  await expect(button("변경 적용")).toBeVisible();
  await expect(page.getByRole("dialog",{name:"일정 조정"})).toContainText("회의");
  await screenshot(page,info,"plan-confirm");
  expect(previews).toEqual([expect.objectContaining({command,today})]);
  await button("닫기").click();
  await expect(editor).toHaveValue(command);
  expect(writes).toEqual([]);
  await editor.fill("보존할 별도 메모");
  await button("일정 조정").click();
  await page.getByRole("textbox",{name:"일정 요청"}).fill(command);
  await button("변경 미리보기").click();
  await button("변경 적용").click();
  await expect(editor).toHaveValue("보존할 별도 메모");
  expect(writes).toEqual([{ dateKey: tomorrow, todoId:"meeting", expectedRevision:7, scheduledStartAt }]);
  expect(fixture.calls.some(call=>call.name==="CreateThought" || call.name==="ConvertThought")).toBe(false);
  await evidence(info,fixture);
});

test("핍 일정 · 자연어 반복 설정을 확인하고 한 번 등록한 뒤 아침 브리핑에서 조회한다", async ({page},info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await setup(page);
  const rules: Record<string,unknown>[] = [];
  const materialized: string[] = [];
  await page.route("**/graphql", route => {
    const { query, variables } = route.request().postDataJSON();
    if (query.includes("query RecurringTodos")) return route.fulfill({json:{data:{recurringTodos:rules}}});
    if (query.includes("mutation CreateRecurringTodo")) {
      rules.push({id:"repeat-1",...variables.input});
      return route.fulfill({json:{data:{createRecurringTodo:rules[0]}}});
    }
    if (query.includes("mutation MaterializeRecurringTodos")) {
      materialized.push(variables.dateKey);
      return route.fulfill({json:{data:{materializeRecurringTodos:0}}});
    }
    return route.fallback();
  });
  const button = (name:string) => page.getByRole("button", {name, exact:true});
  await openThinking(page);
  const editor = page.getByRole("textbox",{name:"생각 입력"});
  await editor.fill("매일 오후 6시에 주간 회고 추가해줘");
  await button("일정 조정").click();
  await button("반복 설정 확인").click();
  await expect(page.getByRole("textbox",{name:"반복할 내용"})).toHaveValue("주간 회고");
  await expect(page.getByLabel("시작 시각 (선택)")).toContainText("18:00");
  expect(rules).toHaveLength(0);
  await screenshot(page,info,"plan-recurrence");
  await button("시작 시각 (선택)").click();
  await screenshot(page,info,"plan-wheel");
  const wheel = page.getByRole("dialog",{name:"시작 시각",exact:true});
  await wheel.locator("[data-rwp]").last().press("ArrowDown");
  await expect(wheel.locator(".time-picker-readout .sr-only")).not.toHaveText("18:00");
  await wheel.getByRole("button",{name:"취소"}).click();
  await expect(button("시작 시각 (선택)")).toContainText("18:00");
  await button("시작 시각 (선택)").click();
  await button("적용").click();
  await button("종료일 (선택)").click();
  const calendar = page.getByRole("dialog",{name:"날짜 선택"});
  await calendar.getByLabel("다음 달").click();
  await calendar.getByRole("button",{name:"내일",exact:true}).click();
  await screenshot(page,info,"plan-mini-calendar");
  await page.keyboard.press("Escape");
  await expect(button("종료일 (선택)")).toContainText("선택");
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.setViewportSize({width:1440,height:900});
  await button("종료일 (선택)").click();
  await calendar.getByRole("button",{name:"모레"}).click();
  await expect(calendar.locator(".date-days")).toHaveCSS("animation-name","none");
  await expect(calendar.getByRole("button",{name:/일 적용$/})).toBeInViewport();
  await calendar.getByRole("button",{name:/일 적용$/}).click();
  await button("종료일 지우기").click();
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({reducedMotion:"no-preference"});
  await button("반복 등록").click();
  await expect(editor).toHaveValue("");
  expect(rules).toEqual([expect.objectContaining({ content:"주간 회고",weekdays:[0,1,2,3,4,5,6],startDateKey:today,scheduledTimeHHmm:"18:00" })]);
  await button("닫기").click();
  await expect.poll(()=>materialized).toContain(today);
  await button("페이지 관리").click();
  await button("핍의 아침 브리핑").click();
  const briefing = page.getByRole("dialog",{name:"핍의 아침 브리핑"});
  await expect(briefing).toContainText("오늘 남은 일 2개");
  await expect(briefing).toContainText("다음 페이지 할 일");
  await expect(briefing).toContainText("어제 남은 일 0개");
  await screenshot(page,info,"plan-briefing");
  await button("반복 할 일").click();
  await expect(page.getByRole("dialog",{name:"반복 할 일"})).toContainText("주간 회고");
  expect(rules).toHaveLength(1);
  await evidence(info,fixture);
});

test("핍 일정 · 남은 시간에 맞춘 제안은 확인 후 선택된 일만 기존 이월로 처리한다",async({page},info)=>{
  const fixture=await setup(page);
  const moves:unknown[]=[];
  await page.route("**/graphql",route=>{
    const {query,variables}=route.request().postDataJSON();
    if (query.includes("mutation PreviewSchedule")) {
      expect(variables.input).toMatchObject({today,availableMinutes:35});
      return route.fulfill({json:{data:{previewSchedule:{
        dateKey:today,targetDateKey:tomorrow,expectedRevision:4,scheduledStartAt:null,
        items:[{id:"move-1",content:"기획서 정리",scheduledStartAt:null,targetFocusMinutes:45}],reason:"남은 시간 35분",
      }}}});
    }
    if(query.includes("mutation CarryTodos")) {
      moves.push(variables.input);
      return route.fulfill({json:{data:{carryTodos:{id:"r",dateKey:today,targetDateKey:tomorrow}}}});
    }
    return route.fallback();
  });
  await openThinking(page);
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("일정 조정").click();
  await page.getByLabel("오늘 남은 시간 (분, 선택)").fill("35");
  await button("변경 미리보기").click();
  await expect(page.getByText("기획서 정리 · 45분")).toBeVisible();
  await screenshot(page,info,"plan-budget");
  expect(moves).toHaveLength(0);
  await button("변경 적용").click();
  await expect(page.getByRole("textbox",{name:"생각 입력"})).toBeVisible();
  expect(moves).toEqual([expect.objectContaining({dateKey:today,targetDateKey:tomorrow,expectedRevision:4,todoIds:["move-1"]})]);
  await evidence(info,fixture);
});

test("MCP 메모를 날짜가 없는 보관함에서 복귀 시 조회하고 기존 초안은 제출하지 않는다", async ({ page }) => {
  const fixture = await setup(page);
  await openThinking(page);
  const draft = page.getByRole("textbox", { name: "생각 입력" });
  await draft.fill("작성 중인 초안");
  const resume = () => page.evaluate(() => {
    window.dispatchEvent(new CustomEvent("focus-hybrid-native-bridge", {
      detail: { type: "RN_APP_STATE_CHANGED", payload: { isActive: true } },
    }));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await resume();
  await expect(draft).toHaveValue("작성 중인 초안");
  await page.goto("/#/memo?mode=pending");
  await expect(page.getByText("미정리 생각이 없어요")).toBeVisible();
  fixture.records.set("mcp-note", {
    id: "mcp-note", clientRecordId: "mcp-client", sourceText: "외부에서 저장한 메모", recordedDateKey: today,
    targetDateKey: today, targetPageId: null, mode: "current", state: "saved", errorCode: null,
    createdAt: new Date().toISOString(), results: [], affectedDates: [],
  });
  const reads = () => fixture.calls.filter(row => row.name === "ThoughtArchive").length;
  const before = reads();
  await resume();
  await expect(page.getByRole("button", { name: /외부에서 저장한 메모/ })).toBeVisible();
  expect(reads()).toBe(before + 1);
  expect(fixture.calls.filter(row => /CreateThought|ConvertThought/.test(row.name))).toEqual([]);
});
