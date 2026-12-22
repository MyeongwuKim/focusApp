import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pastIdeas } from "../recap/reflection.js";
import { ThoughtService } from "./thought.service.js";
import { recordView, ThoughtRepository, readThoughtResults, type CreateThoughtInput } from "./thought.repository.js";

// 별도로 준비한 로컬 전용 replica set에서만 이 테스트를 실행한다.
const url = process.env.DAYLO_TEST_MONGO_URL;
const allowed = Boolean(url && /^mongodb:\/\/127\.0\.0\.1:\d+\/daylo_test_[a-zA-Z0-9_-]+\?replicaSet=daylo-test-rs$/.test(url));
const suite = allowed ? describe : describe.skip;

suite("ThoughtRepository isolated Mongo integration", () => {
  let prisma: PrismaClient;
  let repo: ThoughtRepository;
  const fixtureOwners: Array<{ userId: string; sessionToken: string }> = [];
  const day = "2026-12-11";
  const nextDay = "2026-12-12";

  async function owner() {
    const id = randomUUID();
    const user = await prisma.user.create({ data: { email: `${id}@example.invalid` } });
    const sessionToken = `test-${id}`;
    await prisma.session.create({ data: { userId: user.id, token: sessionToken, expiresAt: new Date(Date.now() + 600_000) } });
    const value = { userId: user.id, sessionToken };
    fixtureOwners.push(value);
    return value;
  }

  function input(content = "책 읽고 내일 장보기"): CreateThoughtInput {
    return { clientRecordId: randomUUID(), sourceText: content, recordedDateKey: day, targetDateKey: day, targetPageId: null, timezone: "Asia/Seoul", mode: "new" };
  }

  beforeAll(async () => {
    prisma = new PrismaClient({ datasourceUrl: url! });
    await prisma.$connect();
    await prisma.$runCommandRaw({ createIndexes: "DailyLog", indexes: [{ key: { userId: 1, dateKey: 1 }, name: "DailyLog_userId_dateKey_key", unique: true }] });
    await prisma.$runCommandRaw({ createIndexes: "ThoughtRecord", indexes: [{ key: { userId: 1, clientRecordId: 1 }, name: "ThoughtRecord_userId_clientRecordId_key", unique: true }] });
    await prisma.$runCommandRaw({ createIndexes: "ThoughtQuota", indexes: [{ key: { userId: 1 }, name: "ThoughtQuota_userId_key", unique: true }] });
    repo = new ThoughtRepository(prisma, 20);
  });

  afterAll(async () => { await prisma?.$disconnect(); });

  it("이전 완료 근거는 사용자와 설정별로 분리하고 선택한 항목만 확정·재전송·취소한다", async () => {
    const auth = await owner();
    const source = "제주도 여행 준비하기";
    const titles = ["렌터카 예약하기", "보험 가입하기"];
    const priorDate = "2026-05-11";
    const history = await prisma.dailyLog.create({ data: {
      userId: auth.userId, dateKey: priorDate, monthKey: "2026-05",
      todos: [{ id: randomUUID(), content: source, done: true, createdAt: new Date(), order: 0,
        deviationSeconds: 0, resumeCount: 0, subtasks: titles.map(title => ({ id: randomUUID(), title, done: true })) }],
    } });
    const service = new ThoughtService(repo, async context => {
      expect(context).toEqual({ sourceText: source, recordedDateKey: day, targetDateKey: day, timezone: "Asia/Seoul" });
      return [{ title: source, start: 0, end: source.length, classification: "action", dateKey: day, scheduledStartAt: null }];
    });
    async function review(user: typeof auth, enabled: boolean) {
      const { id } = await repo.create(user, input(source));
      return service.convert(user, id, true, true, true, enabled);
    }
    expect(recordView(await review(await owner(), true)).historySuggestions).toEqual([]);
    expect(recordView(await review(auth, false)).historySuggestions).toEqual([]);
    const cancelled = await review(auth, true);
    expect((await repo.cancel(auth, cancelled.id)).result).toEqual({ proposals: expect.any(Array) });
    const crossDate = await review(auth, true);
    const legacy = await review(auth, true);
    expect(recordView(await repo.confirm(auth, legacy.id, ["exclude"])).results).toEqual([]);
    const stale = await review(auth, true);
    const record = await review(auth, true);
    const view = recordView(record);
    expect(view.results).toHaveLength(1);
    expect(view.historySuggestions).toEqual(titles.map((title, i) => expect.objectContaining({
      title, historyDateKey: priorDate, start: source.length + i + 1, end: source.length + i + 1,
      classification: "inferred", explicitDate: null,
    })));
    const choices = [day, day, "later"];
    const first = await repo.confirm(auth, record.id, choices);
    expect(recordView(first).results.map(r => [r.title, r.status])).toEqual([[source, "created"], [titles[0], "created"], [titles[1], "later"]]);
    expect((await repo.confirm(auth, record.id, choices)).result).toEqual(first.result);
    expect((await repo.confirm(auth, stale.id, choices)).errorCode).toBe("THOUGHT_HISTORY_CHANGED");
    expect((await repo.undo(auth, record.id)).state).toBe("undone");
    // 다른 제안의 배치일에 동명 항목이 있어도 자신의 날짜와 다르면 추가할 수 있다.
    await prisma.dailyLog.create({ data: {
      userId: auth.userId, dateKey: nextDay, monthKey: nextDay.slice(0, 7),
      todos: [{ id: randomUUID(), content: titles[0], done: false, createdAt: new Date(), order: 0,
        deviationSeconds: 0, resumeCount: 0 }],
    } });
    const crossed = await repo.confirm(auth, crossDate.id, ["exclude", day, nextDay]);
    expect(recordView(crossed).results.map(r => [r.title, r.dateKey])).toEqual([[titles[0], day], [titles[1], nextDay]]);
    await repo.undo(auth, crossDate.id);
    await prisma.dailyLog.delete({ where: { id: history.id } });
    expect((await repo.confirm(auth, stale.id, choices)).errorCode).toBe("THOUGHT_HISTORY_CHANGED");
    expect(recordView(await repo.confirm(auth, stale.id, [day, "exclude", "exclude"])).results).toHaveLength(1);
  });

  async function savedLater(auth: Awaited<ReturnType<typeof owner>>) {
    const phrases = ["산책하기", "파리 여행 가기", "빵 굽기"];
    const text = phrases.join(". ");
    const { id } = await repo.create(auth, input(text));
    const service = new ThoughtService(repo, async () => phrases.map(title => ({
      title, suggestBreakdown: title === "파리 여행 가기", start: text.indexOf(title), end: text.indexOf(title) + title.length,
      classification: "action" as const, dateKey: day, scheduledStartAt: null,
    })));
    await service.convert(auth, id, false, true, true);
    await repo.confirm(auth, id, [day, "later", "later"]);
    return { id, text, first: text.indexOf(phrases[1]), second: text.indexOf(phrases[2]) };
  }

  it.each(["exclude", "later", "2026-12-12"])("추론한 행동은 검토만으로 추가되지 않고 선택 %s에만 반영된다", async choice => {
    const auth = await owner();
    const sourceText = "도서 검색 스크롤이 어색함";
    const title = "도서 검색 스크롤 동작 개선하기";
    const { id } = await repo.create(auth, input(sourceText));
    const service = new ThoughtService(repo, async () => [{
      title, start: 0, end: sourceText.length, classification: "action", inferred: true,
      dateKey: day, explicitDate: null, explicitTime: null, scheduledStartAt: null,
    }]);
    const review = await service.convert(auth, id, true, true, true);
    expect(review.result).toMatchObject({ proposals: [{ classification: "action", inferred: true }] });
    expect(recordView(review)).toMatchObject({ state: "review", sourceText,
      results: [{ title, classification: "inferred", status: "proposed", explicitDate: null }] });
    expect((await repo.confirm(auth, id)).state).toBe("review");
    await expect(repo.confirm(auth, id, ["task"])).rejects.toThrow("INVALID_THOUGHT");
    expect(await prisma.dailyLog.count({ where: { userId: auth.userId } })).toBe(0);

    const saved = recordView(await repo.confirm(auth, id, [choice]));
    expect(saved.sourceText).toBe(sourceText);
    if (choice === "exclude") expect(saved.results).toEqual([]);
    else expect(saved.results).toMatchObject([{ title, status: choice === "later" ? "later" : "created" }]);
    expect(saved.affectedDates).toEqual(choice === nextDay ? [nextDay] : []);
    expect(recordView(await repo.confirm(auth, id, [day]))).toEqual(saved);
    expect(await prisma.dailyLog.count({ where: { userId: auth.userId } })).toBe(choice === nextDay ? 1 : 0);
  });

  it("나중에만 조회하고 동시에 두 번 옮겨도 한 번만 생성하며 기존 Flow 취소와 분리한다", async () => {
    const auth = await owner();
    const other = await owner();
    const { id, text, first, second } = await savedLater(auth);
    expect((await repo.listLater(other.userId)).items).toEqual([]);
    expect((await repo.listLater(auth.userId)).items.map(item => item.title)).toEqual(["파리 여행 가기", "빵 굽기"]);
    const move = { recordId: id, start: first, dateKey: nextDay };
    await expect(repo.resolveLater(other, move)).rejects.toThrow("THOUGHT_NOT_FOUND");
    await expect(repo.resolveLater(auth, { ...move, dateKey: "2026-02-30" })).rejects.toThrow("INVALID_THOUGHT");
    const [one, two] = await Promise.all([repo.resolveLater(auth, move), repo.resolveLater(auth, move)]);
    expect(one).toMatchObject({ status: "created", dateKey: nextDay });
    expect(two).toEqual(one);
    const moved = await prisma.dailyLog.findFirstOrThrow({ where: { userId: auth.userId, dateKey: nextDay } });
    expect(moved.todos[0].suggestBreakdown).toBe(true);
    const original = recordView(await repo.get(auth.userId, id));
    expect(original.results.filter(item => item.status === "created")).toHaveLength(1);
    const archive = await repo.archive(auth.userId, 10);
    expect(archive.items[0].results.filter(item => item.status === "created")).toHaveLength(2);
    expect(await repo.resolveLater(auth, { recordId: id, start: second, remove: true })).toMatchObject({ status: "removed" });
    expect((await repo.listLater(auth.userId)).items).toEqual([]);
    const undone = await repo.undo(auth, id);
    expect(undone.sourceText).toBe(text);
    expect(await repo.linkedTodos(auth.userId, id)).toMatchObject([
      { linkState: "undone" }, { linkState: "active", currentTitle: "파리 여행 가기" },
    ]);
    expect(await prisma.$transaction(tx => pastIdeas(tx, auth.userId, nextDay))).toEqual([]);
    expect((await prisma.dailyLog.findFirst({ where: { userId: auth.userId, dateKey: nextDay } }))?.todos).toHaveLength(1);
  });

  it("선택한 제목의 첫 행동만 제안하고 확정 전에는 날짜를 바꾸지 않는다", async () => {
    const auth = await owner();
    const { id, first, second } = await savedLater(auth);
    let calls = 0;
    const propose = async (title: string) => {
      expect(title).toBe("파리 여행 가기");
      calls++;
      return "파리 항공편 검색하기";
    };
    const pick = { recordId: id, start: first, dateKey: nextDay, useSuggestion: true };
    await expect(repo.resolveLater(auth, pick)).rejects.toThrow("INVALID_THOUGHT");
    await expect(repo.suggestLater(await owner(), id, first, propose)).rejects.toThrow("THOUGHT_NOT_FOUND");
    const title = await repo.suggestLater(auth, id, first, propose);
    expect(await repo.suggestLater(auth, id, first, propose)).toBe(title);
    expect(calls).toBe(1);
    expect((await repo.listLater(auth.userId)).items[0]).toMatchObject({ suggestion: title });
    expect(await repo.linkedTodos(auth.userId, id)).toHaveLength(1);
    const placed = await repo.resolveLater(auth, pick);
    expect(await repo.resolveLater(auth, pick)).toEqual(placed);
    expect(await repo.resolveLater(auth, { ...pick, useSuggestion: false })).toEqual({ status: "unavailable" });
    expect((await repo.linkedTodos(auth.userId, id))[1].currentTitle).toBe(title);
    const moved = await prisma.dailyLog.findFirstOrThrow({ where: { userId: auth.userId, dateKey: nextDay } });
    expect(moved.todos[0].suggestBreakdown).toBe(false);
    await expect(repo.suggestLater(auth, id, second, async () => { throw new Error("private"); }))
      .rejects.toThrow("LATER_AI_FAILED");
    expect((await repo.listLater(auth.userId)).items[0]).toMatchObject({ title: "빵 굽기", suggestion: null });
    expect(await repo.suggestLater(auth, id, second, async () => "제빵용 밀가루 준비하기")).toBe("제빵용 밀가루 준비하기");
  });

  it("제안 도중 삭제한 행동을 복구하지 않고 한도와 실행 잠금을 지킨다", async () => {
    const auth = await owner();
    const { id, first, second } = await savedLater(auth);
    const limited = new ThoughtRepository(prisma, 2);
    let notify!: () => void;
    let complete!: (title: string) => void;
    const started = new Promise<void>(resolve => { notify = resolve; });
    const pending = new Promise<string>(resolve => { complete = resolve; });
    const request = limited.suggestLater(auth, id, first, () => { notify(); return pending; });
    await started;
    await expect(limited.suggestLater(auth, id, first, () => pending)).rejects.toThrow("THOUGHT_BUSY");
    await limited.resolveLater(auth, { recordId: id, start: first, remove: true });
    complete("파리 항공편 확인하기");
    await expect(request).rejects.toThrow("THOUGHT_NOT_FOUND");
    await expect(limited.suggestLater(auth, id, second, () => pending)).rejects.toThrow("THOUGHT_DAILY_LIMIT");
    expect((await limited.listLater(auth.userId)).items.map(item => item.title)).toEqual(["빵 굽기"]);
  });

  it("같은 날짜에 미완료 할 일이 있으면 나중에에 남기고 다른 날짜로 옮길 수 있다", async () => {
    const auth = await owner();
    const a = await savedLater(auth);
    const b = await savedLater(auth);
    await repo.resolveLater(auth, { recordId: a.id, start: a.first, dateKey: day });
    const choice = { recordId: b.id, start: b.first, dateKey: day };
    expect((await repo.resolveLater(auth, choice)).status).toBe("duplicate");
    expect((await repo.listLater(auth.userId)).items.some(item => item.start === b.first)).toBe(true);
    expect((await repo.resolveLater(auth, { ...choice, dateKey: nextDay })).status).toBe("created");
    await expect(repo.listLater(auth.userId, "broken")).rejects.toThrow("INVALID_ARCHIVE_CURSOR");
  });

  it("행동만 제안하고 선택한 날짜의 현지 시각과 보관 결정을 한 번만 적용한다", async () => {
    const auth = await owner();
    const phrases = ["밥먹고", "내일 오후 3시 포트폴리오 만들어야지", "파리 여행가야지"];
    const text = phrases.join(". ");
    const { id } = await repo.create(auth, input(text));
    const service = new ThoughtService(repo, async () => phrases.map((phrase, i) => ({
      title: ["밥 먹기", "포트폴리오 만들기", "파리 여행 가기"][i],
      start: text.indexOf(phrase), end: text.indexOf(phrase) + phrase.length,
      suggestBreakdown: i === 1,
      classification: "action" as const, dateKey: i === 1 ? nextDay : day,
      explicitDate: i === 1 ? nextDay : null, explicitTime: i === 1 ? "15:00" : null,
      scheduledStartAt: i === 1 ? new Date("2026-12-12T06:00:00Z") : null,
    })));
    const review = await service.convert(auth, id, false, true, true);
    expect(recordView(review)).toMatchObject({ state: "review", results: [
      { explicitDate: null }, { explicitDate: nextDay }, { explicitDate: null },
    ] });
    for (const invalid of ["task", "", "2026-02-29", "tomorrow"]) {
      await expect(repo.confirm(auth, id, [day, invalid, "later"])).rejects.toThrow("INVALID_THOUGHT");
    }
    expect(await repo.linkedTodos(auth.userId, id)).toHaveLength(0);
    const moved = "2026-12-15";
    const result = await repo.confirm(auth, id, [day, moved, "later"]);
    expect(await repo.confirm(auth, id, [day, nextDay, day])).toEqual(result);
    expect(recordView(result).affectedDates).toEqual([day, moved]);
    const saved = await prisma.dailyLog.findFirstOrThrow({ where: { userId: auth.userId, dateKey: moved } });
    expect(saved.todos[0]).toMatchObject({ content: "포트폴리오 만들기", suggestBreakdown: true });
    expect(readThoughtResults(result)[1].initialScheduledStartAt).toBe("2026-12-15T06:00:00.000Z");
    expect(await repo.linkedTodos(auth.userId, id)).toHaveLength(2);
    const undone = await repo.undo(auth, id);
    expect(recordView(undone).results.map(item => item.status)).toEqual(["undone", "undone", "later"]);
  });

  it("선택한 날짜 수를 확인하고 같은 날짜에 여러 행동을 넣을 수 있다", async () => {
    const auth = await owner();
    const titles = Array.from({ length: 16 }, (_, i) => String(i + 1) + "번 검토하기");
    const source = titles.join(". ");
    const { id } = await repo.create(auth, input(source));
    const service = new ThoughtService(repo, async () => titles.map(title => ({
      title, start: source.indexOf(title), end: source.indexOf(title) + title.length,
      classification: "action" as const, dateKey: day, scheduledStartAt: null,
    })));
    await service.convert(auth, id, false, true, true);
    const dates = titles.map((_, index) => "2026-12-" + String(10 + index));
    await expect(repo.confirm(auth, id, dates)).rejects.toThrow("INVALID_THOUGHT");
    expect((await repo.get(auth.userId, id)).state).toBe("review");
    expect(await prisma.dailyLog.count({ where: { userId: auth.userId } })).toBe(0);
    const result = await repo.confirm(auth, id, titles.map(() => day));
    expect(readThoughtResults(result)).toHaveLength(16);
    expect(recordView(result).affectedDates).toEqual([day]);
  });

  it("선택한 날짜에 현지 시각이 없으면 일부만 저장하지 않고 다시 선택할 수 있다", async () => {
    const auth = await owner();
    const { id } = await repo.create(auth, { ...input("밥 먹기. 02:30 전화하기"), timezone: "America/New_York" });
    const service = new ThoughtService(repo, async () => [
      { title: "밥 먹기", start: 0, end: 4, dateKey: day, classification: "action", scheduledStartAt: null },
      { title: "전화하기", start: 6, end: 16, dateKey: day, classification: "action",
        scheduledStartAt: null, explicitTime: "02:30" },
    ]);
    await service.convert(auth, id, false, true, true);
    expect(await repo.confirm(auth, id, [day, "2027-03-14"])).toMatchObject({
      state: "review", errorCode: "THOUGHT_TIME_INVALID",
    });
    expect(await prisma.dailyLog.count({ where: { userId: auth.userId } })).toBe(0);
    const saved = await repo.confirm(auth, id, [day, "2027-03-15"]);
    expect(readThoughtResults(saved)[1].initialScheduledStartAt).toBe("2027-03-15T06:30:00.000Z");
  });

  it("기존 확인 대기의 선택일도 변경할 수 있고 날짜별 중복을 확정 시 검사한다", async () => {
    const auth = await owner();
    const { id } = await repo.create(auth, input("오늘 읽기. 내일 읽기."));
    const service = new ThoughtService(repo, async () => [day, nextDay].map((dateKey, index) => ({
      title: "읽기", start: index * 7, end: index * 7 + 5, dateKey, classification: "uncertain" as const,
      scheduledStartAt: new Date(dateKey + "T12:00:00Z"),
    })));
    await service.convert(auth, id, true, true);
    const saved = await repo.confirm(auth, id, [nextDay, nextDay]);
    expect(readThoughtResults(saved).map(ref => ref.status)).toEqual(["created", "duplicate"]);
    expect(recordView(saved).affectedDates).toEqual([nextDay]);
  });

  it("확정한 구절만 추가하고 나중에 선택만 회고에 남긴다", async () => {
    const auth = await owner();
    const phrases = ["빨래하기", "파리 여행가야지", "영어 공부하고 싶다"];
    const text = phrases.join(". ");
    const items = phrases.map((title, i) => ({
      title, start: text.indexOf(title), end: text.indexOf(title) + title.length, dateKey: day,
      scheduledStartAt: null, classification: (["task", "uncertain", "later"] as const)[i],
    }));
    const service = new ThoughtService(repo, async () => items);
    const { id } = await repo.create(auth, input(text));
    const review = await service.convert(auth, id, true, true);
    expect(review.state).toBe("review");
    expect(recordView(review).results[1]).toMatchObject({ classification: "uncertain" });
    expect((await repo.confirm(auth, id)).state).toBe("review");
    for (const invalid of [["task"], ["task", "later", "other"]]) {
      await expect(repo.confirm(auth, id, invalid)).rejects.toThrow("INVALID_THOUGHT");
    }
    const submit = () => repo.confirm(auth, id, ["task", "later", "exclude"]);
    const [saved, replay] = await Promise.all([submit(), submit()]);
    expect(saved).toEqual(replay);
    expect(recordView(saved).results.map(item => item.status)).toEqual(["created", "later"]);
    expect(await repo.linkedTodos(auth.userId, id)).toHaveLength(1);
    const ideas = () => prisma.$transaction(tx => pastIdeas(tx, auth.userId, nextDay));
    expect((await ideas()).map(item => item.sourceText)).toEqual([phrases[1]]);
    await repo.undo(auth, id);
    expect((await ideas()).map(item => item.sourceText)).toEqual([phrases[1]]);
  });

  it("나중에·제외만 있으면 빈 페이지를 만들지 않고 명확한 할 일도 확인 후에만 추가한다", async () => {
    const auth = await owner();
    const title = "책 읽기";
    for (const choice of ["exclude", "later", "task"]) {
      const { id } = await repo.create(auth, input(title));
      const service = new ThoughtService(repo, async () => [{
        title, start: 0, end: title.length, dateKey: day, scheduledStartAt: null,
        classification: choice === "task" ? "task" : "later",
      }]);
      const result = await service.convert(auth, id, true, true);
      expect(result.state).toBe("review");
      expect((await repo.confirm(auth, id)).state).toBe("review");
      expect(await prisma.dailyLog.count({ where: { userId: auth.userId } })).toBe(0);
      const saved = await repo.confirm(auth, id, [choice]);
      if (choice === "task") expect(saved.state).toBe("committed");
      else {
        expect(saved.state).toBe("no_tasks");
        expect(recordView(saved).results).toHaveLength(choice === "later" ? 1 : 0);
        expect(await prisma.dailyLog.count({ where: { userId: auth.userId } })).toBe(0);
      }
    }
  });

  it("후보가 없어도 원문을 수정하거나 빈 선택으로 확정할 때까지 대기한다", async () => {
    const auth = await owner();
    const { id } = await repo.create(auth, input("오늘은 좀 피곤하네."));
    const service = new ThoughtService(repo, async () => []);
    const legacy = await repo.create(auth, input("오늘은 좀 피곤하네."));
    expect((await service.convert(auth, legacy.id, true, true)).state).toBe("no_tasks");
    const review = await service.convert(auth, id, true, true, true);
    expect(recordView(review)).toMatchObject({ state: "review", results: [] });
    expect((await repo.confirm(auth, id)).state).toBe("review");
    await expect(repo.confirm(auth, id, ["task"])).rejects.toThrow("INVALID_THOUGHT");
    expect((await repo.confirm(auth, id, [])).state).toBe("no_tasks");
    expect(await prisma.dailyLog.count({ where: { userId: auth.userId } })).toBe(0);
  });

  it("나중에 후보를 할 일로 바꾸면 기존 날짜를 따르고 연락처가 있는 줄은 과거 추천에 쓰지 않는다", async () => {
    const auth = await owner();
    const text = "내일 책 읽을까?\nexample@example.invalid 여행 알아보기";
    const { id } = await repo.create(auth, input(text));
    const service = new ThoughtService(repo, async () => [
      { title: "책 읽기", start: 0, end: text.indexOf("?"), dateKey: nextDay, scheduledStartAt: null, classification: "uncertain" },
      { title: "여행 알아보기", start: text.indexOf("여행"), end: text.length, dateKey: day, scheduledStartAt: null, classification: "later" },
    ]);
    await service.convert(auth, id, true, true);
    const confirmed = await repo.confirm(auth, id, ["task", "later"]);
    expect(recordView(confirmed).affectedDates).toEqual([nextDay]);
    expect(await repo.linkedTodos(auth.userId, id)).toMatchObject([{ currentTitle: "책 읽기", dateKey: nextDay }]);
    expect(await prisma.$transaction(tx => pastIdeas(tx, auth.userId, nextDay))).toEqual([]);
  });

  it("자기정정은 원문에서 확인한 뒤에만 저장하고 확인 재시도와 취소를 구분한다", async () => {
    const auth = await owner();
    const text = "집에서 자야지 아니 밥먹고 자야지";
    const { id } = await repo.create(auth, input(text));
    const service = new ThoughtService(repo, async () => [
      { title: "밥 먹기", start: text.indexOf("밥"), end: text.indexOf("밥") + 3, dateKey: day, scheduledStartAt: null },
      { title: "잠자기", start: text.lastIndexOf("자야지"), end: text.length, dateKey: day, scheduledStartAt: null },
    ]);
    const proposed = await service.convert(auth, id, true);
    expect(proposed.state).toBe("review");
    expect(recordView(proposed).results.map(item => item.status)).toEqual(["proposed", "proposed"]);
    expect(await repo.linkedTodos(auth.userId, id)).toEqual([]);
    expect((await repo.claim(auth, id)).attemptId).toBeNull();
    await expect(repo.confirm(await owner(), id)).rejects.toThrow("THOUGHT_NOT_FOUND");
    const lost = await repo.create(auth, { ...input(text), mode: "current", targetPageId: "removed" });
    await service.convert(auth, lost.id, true);
    expect(await repo.confirm(auth, lost.id)).toMatchObject({ state: "review", errorCode: "THOUGHT_TARGET_CHANGED" });
    const other = await repo.create(auth, input(text));
    await service.convert(auth, other.id, true);
    await repo.cancel(auth, other.id);
    expect((await repo.confirm(auth, other.id)).state).toBe("cancelled");
    const logs = () => prisma.dailyLog.findMany({ where: { userId: auth.userId } });
    expect(await logs()).toHaveLength(0);
    const saved = await Promise.all([repo.confirm(auth, id), repo.confirm(auth, id)]);
    expect(saved[0]).toEqual(saved[1]);
    expect((await logs()).flatMap(log => log.todos.map(todo => todo.content))).toEqual(["밥 먹기","잠자기"]);
    expect((await repo.undo(auth, id)).state).toBe("undone");
  });

  it("동일 제출·실행 멱등성, 원자적 다중 날짜 추가와 전체 취소를 보장한다", async () => {
    const auth = await owner();
    const request = input();
    const record = await repo.create(auth, request);
    const replay = await repo.create(auth, request);
    expect(replay.id).toBe(record.id);
    await expect(repo.create(auth, { ...request, sourceText: "다른 원문" })).rejects.toThrow("THOUGHT_REQUEST_CONFLICT");
    const claim = await repo.claim(auth, record.id);
    expect(claim.attemptId).toBeTruthy();
    expect((await repo.claim(auth, record.id)).attemptId).toBeNull();
    const completed = await repo.commit(auth, record.id, claim.attemptId!, [
      { title: "책 읽기", start: 0, end: 4, dateKey: day, scheduledStartAt: null },
      { title: "장보기", start: 5, end: 11, dateKey: nextDay, scheduledStartAt: null },
    ]);
    expect(completed.state).toBe("committed");
    expect(readThoughtResults(completed).map(ref => [ref.status, ref.dateKey])).toEqual([["created", day], ["created", nextDay]]);
    expect((await repo.claim(auth, record.id)).attemptId).toBeNull();
    const logs = await prisma.dailyLog.findMany({ where: { userId: auth.userId }, orderBy: { dateKey: "asc" } });
    expect(logs.map(log => [log.dateKey, log.todos[0].id, log.pages[0].id])).toEqual(readThoughtResults(completed).map(ref => [ref.dateKey, ref.todoId, ref.pageId]));
    await expect(repo.get((await owner()).userId, record.id)).rejects.toThrow("THOUGHT_NOT_FOUND");
    const undone = await repo.undo(auth, record.id);
    expect(undone.state).toBe("undone");
    expect(undone.sourceText).toBe(request.sourceText);
    const after = await prisma.dailyLog.findMany({ where: { userId: auth.userId } });
    expect(after.every(log => log.todos.length === 0 && log.pages.length === 0)).toBe(true);
  });

  it("취소 후 늦은 AI 결과를 반영하지 않는다", async () => {
    const auth = await owner();
    const record = await repo.create(auth, input("빨래하기"));
    const claim = await repo.claim(auth, record.id);
    await repo.cancel(auth, record.id);
    const result = await repo.commit(auth, record.id, claim.attemptId!, [{ title: "빨래하기", start: 0, end: 4, dateKey: day, scheduledStartAt: null }]);
    expect(result.state).toBe("cancelled");
    expect(await prisma.dailyLog.count({ where: { userId: auth.userId } })).toBe(0);
    const quota = await prisma.thoughtQuota.findUnique({ where: { userId: auth.userId } });
    expect(quota?.activeAttemptId).toBeNull();
  });

  it("세션 종료 후 처리 완료가 사용자 데이터를 새로 생성하지 않는다", async () => {
    const auth = await owner();
    const record = await repo.create(auth, input("운동하기"));
    const claim = await repo.claim(auth, record.id);
    await prisma.session.deleteMany({ where: { userId: auth.userId, token: auth.sessionToken } });
    await expect(repo.commit(auth, record.id, claim.attemptId!, [{ title: "운동하기", start: 0, end: 4, dateKey: day, scheduledStartAt: null }])).rejects.toThrow("UNAUTHORIZED");
    expect(await prisma.dailyLog.count({ where: { userId: auth.userId } })).toBe(0);
  });

  it("원문 생성의 일일 한도가 있어도 이미 저장된 동일 제출은 한도를 소모하지 않고 재조회된다", async () => {
    const auth = await owner();
    const limited = new ThoughtRepository(prisma, 20, 2);
    const first = input("첫 입력");
    const record = await limited.create(auth, first);
    await limited.create(auth, input("둘째 입력"));
    await expect(limited.create(auth, input("한도 초과 입력"))).rejects.toThrow("THOUGHT_RECORD_LIMIT");
    expect((await limited.create(auth, first)).id).toBe(record.id);
    const quota = await prisma.thoughtQuota.findUnique({ where: { userId: auth.userId } });
    expect(quota).toMatchObject({ recordCount: 2, recordWindowCount: 2 });
    expect(await prisma.thoughtRecord.count({ where: { userId: auth.userId } })).toBe(2);
  });
});
