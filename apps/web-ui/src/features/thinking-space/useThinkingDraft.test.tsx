import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { graphql, HttpResponse } from "msw";
import { server } from "../../test/mocks/server";
import { useAuthStore } from "../../stores/useAuthStore";
import { formatDateKey } from "../../utils/holidays";
import { isPlanDate } from "./thoughtPlanning";
import { readThoughtSession, thoughtDraftKey } from "./thoughtDraft";
import { setHistoryEnabled, useHistoryPreference } from "./historyPreference";
import { pendingThoughtCount, startThoughtSync } from "./offlineThoughts";
import { useThinkingDraft } from "./useThinkingDraft";
import type { CreateThoughtInput, ThoughtRecord } from "../../api/thoughtApi";

const dateKey="2026-12-11";
const recordId="test-thought-1";
const buildRecord=(input:CreateThoughtInput,state:ThoughtRecord["state"]):ThoughtRecord=>({
  ...input,id:recordId,state,errorCode:null,createdAt:"2026-12-11T10:00:00Z",results:state==="committed"?[{title:"책 읽기",start:0,end:4,dateKey,pageId:"page-1",todoId:"todo-1",status:"created"}]:[],affectedDates:state==="committed"?[dateKey]:[],
});
function mount(archiveId?: string) {
  const queryClient=new QueryClient({defaultOptions:{queries:{retry:false}}});
  const wrapper=({children}:{children:ReactNode})=><QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  const scope=readThoughtSession()!.scope;
  const onCommitted=vi.fn(async()=>undefined);
  const hook=renderHook(()=>useThinkingDraft({scope,dateKey,pageId:"page-1",archiveId,onCommitted}),{wrapper});
  return {...hook,scope,onCommitted,queryClient};
}

beforeEach(()=>{
  vi.stubEnv("VITE_API_ORIGIN","http://localhost:4000");
  useAuthStore.getState().setAuthToken("test-account-session");
  useAuthStore.getState().setAuthUser({id:"test-account",email:"test@example.test"});
});
afterEach(()=>{
  useAuthStore.getState().clearAuth();
  localStorage.clear();
  vi.unstubAllEnvs();
});

describe("Thinking Space 저장 및 변환",()=>{
  it("원문 저장을 확인한 뒤에만 AI를 호출하고 확정된 영수증을 전달한다",async()=>{
    let input:CreateThoughtInput;
    const calls:string[]=[];
    server.use(
      graphql.mutation("CreateThought",({variables})=>{
        calls.push("save");
        input=variables.input as CreateThoughtInput;
        return HttpResponse.json({data:{createThought:buildRecord(input,"saved")}});
      }),
      graphql.mutation("ConvertThought",()=>{
        calls.push("convert");
        expect(input.sourceText).toBe("책 읽기");
        return HttpResponse.json({data:{convertThought:buildRecord(input,"committed")}});
      })
    );
    const hook=mount();
    act(()=>hook.result.current.edit("책 읽기"));
    await act(()=>hook.result.current.submit("current"));
    expect(calls).toEqual(["save","convert"]);
    expect(hook.onCommitted).toHaveBeenCalledWith(expect.objectContaining({id:recordId,state:"committed"}),expect.anything(),true);
    expect(localStorage.getItem(thoughtDraftKey(hook.scope))).toBeNull();
  });

  it("원문 응답을 잃은 경우 같은 요청 ID로 다시 저장하고 텍스트를 잃지 않는다",async()=>{
    const inputs:CreateThoughtInput[]=[];
    server.use(
      graphql.mutation("CreateThought",({variables})=>{
        const input=variables.input as CreateThoughtInput;
        inputs.push(input);
        if(inputs.length===1)return HttpResponse.error();
        return HttpResponse.json({data:{createThought:buildRecord(input,"saved")}});
      }),
      graphql.mutation("ConvertThought",()=>HttpResponse.json({data:{convertThought:buildRecord(inputs[1],"no_tasks")}}))
    );
    const hook=mount();
    act(()=>hook.result.current.edit("기록으로만 남길 생각"));
    await act(()=>hook.result.current.submit("new"));
    expect(hook.result.current.feedback?.error).toBe(true);
    expect(hook.result.current.draft.sourceText).toBe("기록으로만 남길 생각");
    await act(()=>hook.result.current.submit("current"));
    expect(inputs).toHaveLength(2);
    expect(inputs[1]).toEqual(inputs[0]);
    expect(hook.result.current.record?.state).toBe("no_tasks");
    expect(hook.onCommitted).not.toHaveBeenCalled();
  });

  it("취소 확인 이후 늦게 도착한 변환 응답을 새 결과로 적용하지 않는다",async()=>{
    let input:CreateThoughtInput;
    let release:()=>void=()=>undefined;
    const pending=new Promise<void>(resolve=>{release=resolve;});
    let conversionStarted=false;
    server.use(
      graphql.mutation("CreateThought",({variables})=>{
        input=variables.input as CreateThoughtInput;
        return HttpResponse.json({data:{createThought:buildRecord(input,"saved")}});
      }),
      graphql.mutation("ConvertThought",async()=>{
        conversionStarted=true;
        await pending;
        return HttpResponse.json({data:{convertThought:buildRecord(input,"committed")}});
      }),
      graphql.mutation("CancelThoughtConversion",()=>HttpResponse.json({data:{cancelThoughtConversion:buildRecord(input,"cancelled")}}))
    );
    const hook=mount();
    act(()=>hook.result.current.edit("책 읽기"));
    let submission:Promise<void>;
    act(()=>{submission=hook.result.current.submit("current");});
    await waitFor(()=>expect(conversionStarted).toBe(true));
    act(()=>hook.result.current.cancel());
    await waitFor(()=>expect(hook.result.current.record?.state).toBe("cancelled"));
    release();
    await act(()=>submission!);
    expect(hook.onCommitted).not.toHaveBeenCalled();
    expect(hook.result.current.draft.sourceText).toBe("책 읽기");
  });

  it("동일 제출이 processing 영수증을 반환해도 명시적 재시도는 서버 claim을 호출한다", async()=>{
    let input:CreateThoughtInput;
    let claimCount=0;
    server.use(
      graphql.mutation("CreateThought",({variables})=>{
        input=variables.input as CreateThoughtInput;
        return HttpResponse.json({data:{createThought:buildRecord(input,"processing")}});
      }),
      graphql.mutation("ConvertThought",()=>{
        claimCount++;
        return HttpResponse.json({data:{convertThought:buildRecord(input,"committed")}});
      })
    );
    const hook=mount();
    act(()=>hook.result.current.edit("책 읽기"));
    await act(()=>hook.result.current.submit("current"));
    expect(claimCount).toBe(1);
    expect(hook.onCommitted).toHaveBeenCalled();
  });

  it("변환 중 홈으로 돌아갔어도 같은 세션의 실제 저장 결과를 재조회하고 화면을 강제로 이동시키지 않는다", async()=>{
    let input:CreateThoughtInput;
    let release:()=>void=()=>undefined;
    const pending=new Promise<void>(resolve=>{release=resolve;});
    let conversionStarted=false;
    server.use(
      graphql.mutation("CreateThought",({variables})=>{
        input=variables.input as CreateThoughtInput;
        return HttpResponse.json({data:{createThought:buildRecord(input,"saved")}});
      }),
      graphql.mutation("ConvertThought",async()=>{
        conversionStarted=true;
        await pending;
        return HttpResponse.json({data:{convertThought:buildRecord(input,"committed")}});
      })
    );
    const hook=mount();
    const invalidate=vi.spyOn(hook.queryClient,"invalidateQueries");
    act(()=>hook.result.current.edit("책 읽기"));
    let submission:Promise<void>;
    act(()=>{submission=hook.result.current.submit("current");});
    await waitFor(()=>expect(conversionStarted).toBe(true));
    hook.unmount();
    release();
    await submission!;
    expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({queryKey:["daily-log-by-date",dateKey]}));
    expect(hook.onCommitted).not.toHaveBeenCalled();
  });

  it("취소 요청이 이미 확정된 결과를 반환할 때 화면을 떠났어도 실제 변경을 재조회한다", async()=>{
    let input:CreateThoughtInput;
    let resolveConvert:()=>void=()=>undefined, resolveCancel:()=>void=()=>undefined;
    const conversionPending=new Promise<void>(resolve=>{resolveConvert=resolve;});
    const cancellationPending=new Promise<void>(resolve=>{resolveCancel=resolve;});
    let conversionStarted=false, cancellationStarted=false;
    server.use(
      graphql.mutation("CreateThought",({variables})=>{input=variables.input as CreateThoughtInput;return HttpResponse.json({data:{createThought:buildRecord(input,"saved")}});}),
      graphql.mutation("ConvertThought",async()=>{conversionStarted=true;await conversionPending;return HttpResponse.json({data:{convertThought:buildRecord(input,"committed")}});}),
      graphql.mutation("CancelThoughtConversion",async()=>{cancellationStarted=true;await cancellationPending;return HttpResponse.json({data:{cancelThoughtConversion:buildRecord(input,"committed")}});})
    );
    const hook=mount();
    const invalidate=vi.spyOn(hook.queryClient,"invalidateQueries");
    act(()=>hook.result.current.edit("책 읽기"));
    let submission:Promise<void>;
    act(()=>{submission=hook.result.current.submit("current");});
    await waitFor(()=>expect(conversionStarted).toBe(true));
    act(()=>hook.result.current.cancel());
    await waitFor(()=>expect(cancellationStarted).toBe(true));
    hook.unmount();
    resolveCancel();
    await waitFor(()=>expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({queryKey:["daily-log-by-date",dateKey]})));
    resolveConvert();
    await submission!;
    expect(hook.onCommitted).not.toHaveBeenCalled();
  });
});

function correctionFixture() {
  let input: CreateThoughtInput;
  const requests: string[] = [];
  let optedIn = false;
  const review = (): ThoughtRecord => ({
    ...buildRecord(input, "review"),
    results: [{ title: "책 읽기", start: 0, end: 4, dateKey, explicitDate: dateKey, pageId: null, todoId: null, status: "proposed" }],
  });
  server.use(
    graphql.mutation("CreateThought", ({ variables }) => {
      input = variables.input as CreateThoughtInput;
      return HttpResponse.json({ data: { createThought: buildRecord(input, "saved") } });
    }),
    graphql.mutation("ConvertThought", async ({ request, variables }) => {
      requests.push("convert");
      optedIn = variables.reviewCorrections === true || /reviewCorrections:\s*true/.test(await request.text());
      return HttpResponse.json({ data: { convertThought: review() } });
    }),
    graphql.query("ThoughtConversionStatus", () => HttpResponse.json({ data: { thoughtConversionStatus: review() } })),
    graphql.mutation("ConfirmThought", ({ variables }) => {
      requests.push("confirm:" + variables.id);
      return HttpResponse.json({ data: { confirmThought: buildRecord(input, "committed") } });
    }),
    graphql.mutation("CancelThoughtConversion", () => {
      requests.push("cancel");
      return HttpResponse.json({ data: { cancelThoughtConversion: buildRecord(input, "cancelled") } });
    }),
  );
  return { requests, optedIn: () => optedIn };
}

it("자기정정은 확인을 요청하고 시트를 다시 열어도 추가 탭 전에는 확정하지 않는다", async () => {
  const fixture = correctionFixture();
  const hook = mount();
  act(() => hook.result.current.edit("책 읽기, 운동은 아니고 책만 읽어야지"));
  await act(() => hook.result.current.submit("new"));
  expect(fixture.optedIn()).toBe(true);
  expect(hook.result.current.record?.state).toBe("review");
  expect(hook.onCommitted).not.toHaveBeenCalled();
  hook.unmount();
  const restored = mount();
  await waitFor(() => expect(restored.result.current.record?.state).toBe("review"));
  expect(fixture.requests).toEqual(["convert"]);
  await act(async () => { await Promise.all([restored.result.current.confirm(), restored.result.current.confirm()]); });
  expect(fixture.requests).toEqual(["convert", "confirm:" + recordId]);
  expect(restored.onCommitted).toHaveBeenCalledOnce();
  expect(localStorage.getItem(thoughtDraftKey(restored.scope))).toBeNull();
});

it("자기정정의 수정하기는 원문을 유지하고 서버 취소가 확인돼야 새 ID로 편집한다", async () => {
  const fixture = correctionFixture();
  const hook = mount();
  const text = "책 읽기, 아니 운동 말고 책만 읽기";
  act(() => hook.result.current.edit(text));
  await act(() => hook.result.current.submit("current"));
  const id = hook.result.current.draft.clientRecordId;
  server.use(graphql.mutation("CancelThoughtConversion", () => HttpResponse.error(), { once: true }));
  await act(() => hook.result.current.revise());
  expect(hook.result.current.record?.state).toBe("review");
  expect(hook.result.current.feedback?.error).toBe(true);
  expect(hook.result.current.draft.clientRecordId).toBe(id);
  await act(() => hook.result.current.revise());
  expect(fixture.requests).toEqual(["convert", "cancel"]);
  expect(hook.onCommitted).not.toHaveBeenCalled();
  expect(hook.result.current.record).toBeNull();
  expect(hook.result.current.draft).toMatchObject({ sourceText: text, mode: null, recordId: null });
  expect(hook.result.current.draft.clientRecordId).not.toBe(id);
});

it("추가 응답을 잃어도 같은 영수증을 확인해 이미 확정한 할 일을 다시 만들지 않는다", async () => {
  const fixture = correctionFixture();
  const hook = mount();
  act(() => hook.result.current.edit("책 읽기, 운동은 아니고 독서만"));
  await act(() => hook.result.current.submit("current"));
  const current = hook.result.current.record!;
  server.use(
    graphql.mutation("ConfirmThought", () => HttpResponse.error()),
    graphql.query("ThoughtConversionStatus", () => HttpResponse.json({ data: {
      thoughtConversionStatus: { ...current, state: "committed", affectedDates: [dateKey], results: [] },
    } })),
  );
  await act(() => hook.result.current.confirm());
  expect(hook.onCommitted).toHaveBeenCalledOnce();
  expect(fixture.requests).toEqual(["convert"]);
});

it("확인 중 원래 페이지가 삭제되면 수정하기를 안내하고 원문을 복구한다", async () => {
  correctionFixture();
  const hook = mount();
  const text = "집에서 자야지 아니 밥먹고 자야지";
  act(() => hook.result.current.edit(text));
  await act(() => hook.result.current.submit("current"));
  const current = hook.result.current.record!;
  server.use(graphql.mutation("ConfirmThought", () => HttpResponse.json({ data: {
    confirmThought: { ...current, errorCode: "THOUGHT_TARGET_CHANGED" },
  } })));
  await act(() => hook.result.current.confirm());
  expect(hook.result.current.feedback?.message).toContain("수정하기");
  await act(() => hook.result.current.revise());
  expect(hook.result.current.draft.sourceText).toBe(text);
  expect(hook.result.current.draft.targetPageId).toBeNull();
  await act(() => hook.result.current.submit("current"));
  expect(hook.result.current.draft.targetPageId).toBeNull();
  expect(hook.onCommitted).not.toHaveBeenCalled();
});

it("구버전 분류는 미지정으로 두고 재진입 후에도 서버가 제안한 순서대로 선택을 보낸다", async () => {
  correctionFixture();
  const hook = mount();
  const text = "책 읽기, 파리 여행가야지, 운동할까?";
  const proposals = ["운동할까?", "책 읽기", "파리 여행가야지"].map((title, index) => ({
    title, start: text.indexOf(title), end: text.indexOf(title) + title.length, dateKey, pageId: null,
    todoId: null, status: "proposed", classification: ["uncertain", "task", "later"][index],
  }));
  let review: ThoughtRecord;
  let choices: unknown;
  let optedIn = false;
  server.use(
    graphql.mutation("ConvertThought", async ({ request }) => {
      optedIn = /classify:\s*true/.test(await request.text());
      review = { ...buildRecord({ ...hook.result.current.draft, mode: "current" }, "review"), results: proposals as ThoughtRecord["results"] };
      return HttpResponse.json({ data: { convertThought: review } });
    }),
    graphql.query("ThoughtConversionStatus", () => HttpResponse.json({ data: { thoughtConversionStatus: review } })),
    graphql.mutation("ConfirmThought", ({ variables }) => {
      choices = variables.choices;
      return HttpResponse.json({ data: { confirmThought: {
        ...review, state: "no_tasks", results: [{ ...proposals[2], status: "later" }],
      } } });
    }),
  );
  act(() => hook.result.current.edit(text));
  await act(() => hook.result.current.submit("current"));
  expect(optedIn).toBe(true);
  expect(hook.result.current.choices).toEqual([null, null, null]);
  act(() => hook.result.current.selectChoice(0, "exclude"));
  act(() => hook.result.current.selectChoice(1, "exclude"));
  act(() => hook.result.current.selectChoice(2, "later"));
  hook.unmount();
  const restored = mount();
  await waitFor(() => expect(restored.result.current.record?.state).toBe("review"));
  await act(() => restored.result.current.confirm());
  expect(choices).toEqual(["exclude", "exclude", "later"]);
  expect(restored.onCommitted).not.toHaveBeenCalled();
  expect(restored.result.current.feedback?.message).toContain("나중에");
  expect(localStorage.getItem(thoughtDraftKey(restored.scope))).toBeNull();
  restored.unmount();
  expect(mount().result.current.draft.sourceText).toBe("");
});

it("모든 구절을 제외하면 원문만 저장하고 재진입 시 기기에 남은 초안을 표시하지 않는다", async () => {
  correctionFixture();
  const hook = mount();
  act(() => hook.result.current.edit("책 읽기, 아니 오늘은 쉬어야지"));
  await act(() => hook.result.current.submit("current"));
  act(() => hook.result.current.selectChoice(0, "exclude"));
  const current = hook.result.current.record!;
  let choices: unknown;
  server.use(graphql.mutation("ConfirmThought", ({ variables }) => {
    choices = variables.choices;
    return HttpResponse.json({ data: { confirmThought: { ...current, state: "no_tasks", results: [] } } });
  }));
  await act(() => hook.result.current.confirm());
  expect(choices).toEqual(["exclude"]);
  expect(hook.result.current.feedback?.message).toContain("원문만 저장");
  expect(localStorage.getItem(thoughtDraftKey(hook.scope))).toBeNull();
  hook.unmount();
  expect(mount().result.current.draft.sourceText).toBe("");
});

it("처음 선택한 페이지가 없어져도 나중에 또는 제외로 바꾸면 페이지 없이 확정한다", async () => {
  correctionFixture();
  const hook = mount();
  act(() => hook.result.current.edit("책 읽기"));
  await act(() => hook.result.current.submit("current"));
  const current = hook.result.current.record!;
  server.use(graphql.mutation("ConfirmThought", ({ variables }) => HttpResponse.json({ data: {
    confirmThought: variables.choices[0] === dateKey
      ? { ...current, errorCode: "THOUGHT_TARGET_CHANGED" }
      : { ...current, state: "no_tasks", results: [] },
  } })));
  await act(() => hook.result.current.confirm());
  expect(hook.result.current.missingPage).toBe(true);
  act(() => hook.result.current.selectChoice(0, "later"));
  expect(hook.result.current.missingPage).toBe(false);
  expect(hook.result.current.feedback).toBeNull();
  act(() => hook.result.current.selectChoice(0, "exclude"));
  expect(hook.result.current.missingPage).toBe(false);
  await act(() => hook.result.current.confirm());
  expect(hook.result.current.record?.state).toBe("no_tasks");
  expect(hook.onCommitted).not.toHaveBeenCalled();
});

it("후보가 없는 검토도 원문만 저장을 누르면 빈 배열로 확정하고 Flow를 실행하지 않는다", async () => {
  correctionFixture();
  const hook = mount();
  act(() => hook.result.current.edit("오늘은 좀 피곤하네."));
  let choices: unknown;
  server.use(
    graphql.mutation("ConvertThought", () => HttpResponse.json({ data: { convertThought: {
      ...buildRecord({ ...hook.result.current.draft, mode: "current" }, "review"), results: [],
    } } })),
    graphql.mutation("ConfirmThought", ({ variables }) => {
      choices = variables.choices;
      return HttpResponse.json({ data: { confirmThought: { ...hook.result.current.record, state: "no_tasks", results: [] } } });
    }),
  );
  await act(() => hook.result.current.submit("current"));
  expect(hook.result.current.record?.state).toBe("review");
  expect(choices).toBeUndefined();
  await act(() => hook.result.current.confirm());
  expect(choices).toEqual([]);
  expect(hook.result.current.record?.state).toBe("no_tasks");
  expect(hook.onCommitted).not.toHaveBeenCalled();
});

it("달력 날짜가 없는 행동은 직접 지정해야 하고 명시일은 바꿀 수 있다", async () => {
  correctionFixture();
  const hook = mount();
  act(() => hook.result.current.edit("밥먹고 내일 포트폴리오 만들어야지"));
  const review = {
    ...buildRecord({ ...hook.result.current.draft, mode: "new" }, "review"),
    results: [
      { title: "밥 먹기", start: 0, end: 3, dateKey, explicitDate: null },
      { title: "포트폴리오 만들기", start: 4, end: 18, dateKey: "2026-12-12", explicitDate: "2026-12-12" },
    ].map(item => ({ ...item, classification: "action", status: "proposed", pageId: null, todoId: null })),
  };
  const received: unknown[] = [];
  let document = "";
  server.use(
    graphql.mutation("ConvertThought", async ({ request }) => {
      document = await request.text();
      return HttpResponse.json({ data: { convertThought: review } });
    }),
    graphql.mutation("ConfirmThought", ({ variables }) => {
      received.push(variables.choices);
      return HttpResponse.json({ data: { confirmThought: { ...review, state: "committed" } } });
    }),
  );
  await act(() => hook.result.current.submit("new"));
  expect(document).toMatch(/manualPlanning:\s*true/);
  expect(document).toContain("explicitDate");
  expect(hook.result.current.choices).toEqual([null, "2026-12-12"]);
  await act(() => hook.result.current.confirm());
  expect(received).toEqual([]);
  act(() => hook.result.current.selectChoice(0, "2026-02-30"));
  expect(hook.result.current.choices[0]).toBeNull();
  act(() => hook.result.current.selectChoice(0, dateKey));
  act(() => hook.result.current.selectChoice(1, "2026-12-20"));
  await act(() => hook.result.current.confirm());
  expect(received).toEqual([[dateKey, "2026-12-20"]]);
});

it("현지 시각이 없는 날짜는 다시 선택하도록 안내하고 확정 전까지 원문을 유지한다", async () => {
  correctionFixture();
  const hook = mount();
  act(() => hook.result.current.edit("책 읽기"));
  await act(() => hook.result.current.submit("current"));
  const current = hook.result.current.record!;
  server.use(graphql.mutation("ConfirmThought", () => HttpResponse.json({ data: {
    confirmThought: { ...current, errorCode: "THOUGHT_TIME_INVALID" },
  } })));
  await act(() => hook.result.current.confirm());
  expect(hook.result.current.feedback?.message).toContain("다른 날짜");
  expect(hook.result.current.draft.sourceText).toBe("책 읽기");
  act(() => hook.result.current.selectChoice(0, "2026-12-12"));
  expect(hook.result.current.feedback).toBeNull();
  expect(hook.onCommitted).not.toHaveBeenCalled();
});

it("15개를 초과한 서로 다른 날짜는 확정하지 않고 사용자가 줄인 후에만 보낸다", async () => {
  const fixture = correctionFixture();
  const hook = mount();
  act(() => hook.result.current.edit("일".repeat(16)));
  server.use(graphql.mutation("ConvertThought", () => HttpResponse.json({ data: { convertThought: {
    ...buildRecord({ ...hook.result.current.draft, mode: "current" }, "review"),
    results: Array.from({length:16}, (_, index) => ({
      title:"일", start:index, end:index+1, status:"proposed", classification:"action", dateKey,
      pageId:null, todoId:null, explicitDate:null,
    })),
  } } })));
  await act(() => hook.result.current.submit("current"));
  for (let i=0; i<16; i++) {
    act(() => hook.result.current.selectChoice(i, `2026-12-${i+10}`));
  }
  await act(() => hook.result.current.confirm());
  expect(fixture.requests).toHaveLength(0);
  act(() => hook.result.current.selectChoice(0, "later"));
  await act(() => hook.result.current.confirm());
  expect(fixture.requests).toEqual(["confirm:" + recordId]);
});

it("추론은 명시일이 와도 자동 배정하지 않고 미선택한 후보만 원래 순서대로 제외한다", async () => {
  correctionFixture();
  const hook = mount();
  const source = "냉장고가 비었네. 책 읽기. 로그인 버튼이 안 눌림";
  act(() => hook.result.current.edit(source));
  const review: ThoughtRecord = {
    ...buildRecord({ ...hook.result.current.draft, mode: "current" }, "review"),
    results: ["냉장고가 비었네", "책 읽기", "로그인 버튼이 안 눌림"].map((phrase, index) => ({
      start: source.indexOf(phrase), end: source.indexOf(phrase) + phrase.length,
      title: ["장보기", "책 읽기", "로그인 버튼 동작 점검하기"][index],
      classification: index === 1 ? "action" : "inferred", explicitDate: index === 0 ? dateKey : null,
      status: "proposed", pageId: null, todoId: null, dateKey,
    })),
  };
  const received: unknown[] = [];
  server.use(
    graphql.mutation("ConvertThought", () => HttpResponse.json({ data: { convertThought: review } })),
    graphql.query("ThoughtConversionStatus", () => HttpResponse.json({ data: { thoughtConversionStatus: review } })),
    graphql.mutation("ConfirmThought", ({ variables }) => {
      received.push(variables.choices);
      return HttpResponse.json({ data: { confirmThought: { ...review, state: "committed", results: [] } } });
    }),
  );
  await act(() => hook.result.current.submit("current"));
  expect(hook.result.current.choices).toEqual([null, null, null]);
  act(() => hook.result.current.selectChoice(2, "later"));
  await act(() => hook.result.current.confirm());
  expect(received).toEqual([]);
  act(() => hook.result.current.selectChoice(1, dateKey));
  hook.unmount();
  const restored = mount();
  await waitFor(() => expect(restored.result.current.choices).toEqual([null, dateKey, "later"]));
  await act(() => restored.result.current.confirm());
  expect(received).toEqual([["exclude", dateKey, "later"]]);
});

it("기기에서 완료 기록 사용 설정을 사용자와 API 환경마다 분리한다", () => {
  const pref = renderHook(useHistoryPreference);
  expect(pref.result.current.enabled).toBe(false);
  act(() => { setHistoryEnabled(true); });
  expect(pref.result.current.enabled).toBe(true);
  act(() => useAuthStore.getState().setAuthUser({id:"other",email:"other@example.test"}));
  expect(pref.result.current.enabled).toBe(false);
  act(() => useAuthStore.getState().setAuthUser({id:"test-account",email:"test@example.test"}));
  expect(pref.result.current.enabled).toBe(true);
  vi.stubEnv("VITE_API_ORIGIN","http://localhost:4100");
  pref.rerender();
  expect(pref.result.current.enabled).toBe(false);
});

it("기록 추천을 끄고 다시 켜도 과거 선택은 복원하지 않고, 출처 변경 시 원문만 확정할 수 있다", async () => {
  correctionFixture();
  setHistoryEnabled(true);
  const hook = mount();
  const source = "제주 여행 준비하기";
  act(() => hook.result.current.edit(source));
  const item = { title: source, start: 0, end: source.length, status:"proposed", pageId:null, todoId:null, dateKey } as const;
  const review: ThoughtRecord = {
    ...buildRecord({ ...hook.result.current.draft, mode: "current" }, "review"),
    results: [{...item, classification:"action"}],
    historySuggestions: [{...item, title:"숙소 예약하기", classification:"inferred", historyDateKey:"2026-05-10",
      start: source.length + 1, end: source.length + 1}],
  };
  const received: unknown[] = [];
  server.use(
    graphql.mutation("ConvertThought", () => HttpResponse.json({data:{convertThought:review}})),
    graphql.mutation("ConfirmThought", ({variables}) => {
      received.push(variables.choices);
      const result = received.length === 1 ? {...review,errorCode:"THOUGHT_HISTORY_CHANGED"} :
        {...review,state:"committed",results:[],historySuggestions:[]};
      return HttpResponse.json({data:{confirmThought:result}});
    }),
  );
  await act(() => hook.result.current.submit("current"));
  act(() => hook.result.current.selectChoice(0,dateKey));
  act(() => hook.result.current.selectChoice(1,"later"));
  act(() => { setHistoryEnabled(false); });
  expect(hook.result.current.choices).toEqual([dateKey]);
  act(() => { setHistoryEnabled(true); });
  expect(hook.result.current.choices).toEqual([dateKey,null]);
  act(() => hook.result.current.selectChoice(1,dateKey));
  await act(() => hook.result.current.confirm());
  expect(hook.result.current.feedback?.message).toContain("지난 기록");
  act(() => hook.result.current.selectChoice(1,"exclude"));
  await act(() => hook.result.current.confirm());
  expect(received).toEqual([[dateKey,dateKey],[dateKey,"exclude"]]);
});

it("초안은 현재 탭에서만 복구하고 계정 전환 즉시 정리한다", () => {
  const first = mount();
  const key = thoughtDraftKey(first.scope);
  act(() => first.result.current.edit("fixture-private-draft"));
  expect(localStorage.getItem(key)).toBeNull();
  expect(sessionStorage.getItem(key)).toContain("fixture-private-draft");
  first.unmount();
  const restored = mount();
  expect(restored.result.current.draft.sourceText).toBe("fixture-private-draft");
  restored.unmount();
  act(() => useAuthStore.getState().setAuthToken("next-fixture"));
  expect(sessionStorage.getItem(key)).toBeNull();
});

it("원문만 저장은 응답 유실 후 동일한 ID로 재시도하고 AI를 호출하지 않는다", async () => {
  const attempts: CreateThoughtInput[] = [];
  const convert = vi.fn();
  server.use(
    graphql.mutation("CreateThought", ({variables}) => {
      const input = variables.input as CreateThoughtInput;
      attempts.push(input);
      if (attempts.length === 1) return HttpResponse.error();
      return HttpResponse.json({data: {createThought: buildRecord(input, "saved")}});
    }),
    graphql.mutation("ConvertThought", () => {convert(); return HttpResponse.error();}),
  );
  const first = mount();
  act(() => first.result.current.edit("생각 모아 두기"));
  await act(() => first.result.current.saveOnly());
  expect(first.result.current.feedback?.error).toBeTruthy();
  first.unmount();
  const hook = mount();
  expect(hook.result.current.draft.sourceText).toBe("생각 모아 두기");
  await act(async () => {
    await Promise.all([hook.result.current.saveOnly(), hook.result.current.saveOnly()]);
  });
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  expect(convert).not.toHaveBeenCalled();
  expect(hook.result.current.draft.sourceText).toBe("");
  expect(hook.result.current.feedback?.message).toContain("미정리 생각");
  expect(sessionStorage.getItem(thoughtDraftKey(hook.scope))).toBeNull();
});

it("보관함에서 정리를 눌러야 저장한 ID로 변환하고 별도 초안은 유지한다", async () => {
  const first = mount();
  act(() => first.result.current.edit("원래 초안"));
  const saved = buildRecord({ ...first.result.current.draft, sourceText: "보관함 생각", mode: "current" }, "saved");
  first.unmount();
  const convert = vi.fn();
  const create = vi.fn();
  server.use(
    graphql.mutation("CreateThought", () => {create(); return HttpResponse.error();}),
    graphql.query("ThoughtConversionStatus", () => HttpResponse.json({data: {thoughtConversionStatus: saved}})),
    graphql.mutation("ConvertThought", ({variables}) => {
      convert(variables.id);
      return HttpResponse.json({data: {convertThought: {...saved, state:"no_tasks"}}});
    }),
  );
  const hook = mount(recordId);
  await waitFor(() => expect(hook.result.current.draft.sourceText).toBe("보관함 생각"));
  expect(convert).not.toHaveBeenCalled();
  await act(() => hook.result.current.submit("current"));
  expect(convert).toHaveBeenCalledWith(recordId);
  expect(create).not.toHaveBeenCalled();
  hook.unmount();
  expect(mount().result.current.draft.sourceText).toBe("원래 초안");
});

async function bulkReview() {
  correctionFixture();
  const hook = mount();
  const source = "준비하고 쓰고 먹고 읽고 사기";
  act(() => hook.result.current.edit(source));
  const review: ThoughtRecord = {
    ...buildRecord({...hook.result.current.draft, mode:"current"}, "review"),
    results: [0, 1, 2, 3, 4].map(i => ({title: "준비", start:i, end:i+1, dateKey, status:"proposed",
      pageId:null, todoId:null, explicitDate: i === 1 ? "2027-01-03" : null, classification: i === 4 ? "inferred" : "action"})),
  };
  server.use(
    graphql.mutation("ConvertThought", () => HttpResponse.json({data: {convertThought:review}})),
    graphql.query("ThoughtConversionStatus", () => HttpResponse.json({ data: { thoughtConversionStatus: review } })),
  );
  await act(() => hook.result.current.submit("current"));
  return hook;
}

it("사용자가 보관한 선택·명시 날짜·추천을 건드리지 않고 남은 직접 행동만 오늘로 지정한다", async () => {
  const hook = await bulkReview();
  act(() => hook.result.current.selectChoice(2, "later"));
  const today = formatDateKey(new Date());
  if (!isPlanDate(today)) throw new Error("잘못된 날짜");
  act(() => hook.result.current.selectRemaining(today));
  expect(hook.result.current.choices).toEqual([today, "2027-01-03", "later", today, null]);
  act(() => hook.result.current.selectChoice(0, "exclude"));
  act(() => hook.result.current.selectRemaining(null));
  expect(hook.result.current.choices).toEqual(["exclude", "2027-01-03", "later", null, null]);
});

it("같은 날짜를 직접 다시 고른 항목도 재진입 후 일괄 선택 취소에서 제외한다", async () => {
  const hook = await bulkReview();
  act(() => hook.result.current.selectRemaining("2027-02-29"));
  expect(hook.result.current.bulk).toBeUndefined();
  act(() => hook.result.current.selectRemaining("2027-01-03"));
  expect(hook.result.current.bulk?.indices).toEqual([0, 2, 3]);
  act(() => hook.result.current.selectChoice(3, "2027-01-03"));
  hook.unmount();
  const restored = mount();
  await waitFor(() => expect(restored.result.current.bulk?.indices).toEqual([0, 2]));
  act(() => restored.result.current.selectRemaining(null));
  expect(restored.result.current.choices).toEqual([null, "2027-01-03", null, "2027-01-03", null]);
  expect(restored.result.current.bulk).toBeUndefined();
});

it("나중에를 함께 선택한 뒤에는 개별 수정분을 남기고 미배치 항목만 다시 지정한다", async () => {
  const hook = await bulkReview();
  act(() => hook.result.current.selectRemaining("later"));
  expect(hook.result.current.choices).toEqual(["later", "2027-01-03", "later", "later", null]);
  act(() => hook.result.current.selectChoice(2, dateKey));
  act(() => hook.result.current.selectRemaining(null));
  act(() => hook.result.current.selectRemaining("2028-02-29"));
  expect(hook.result.current.choices).toEqual(["2028-02-29", "2027-01-03", dateKey, "2028-02-29", null]);
  act(() => useAuthStore.getState().clearAuth());
  act(() => hook.result.current.selectRemaining(null));
  expect(hook.result.current.bulk?.indices).toEqual([0, 3]);
});

it("일괄 선택으로 16번째 날짜가 생기면 확정을 막고 되돌린 뒤 기존 날짜로 지정할 수 있다", async () => {
  const fixture = correctionFixture();
  const hook = mount();
  act(() => hook.result.current.edit("일".repeat(17)));
  const review: ThoughtRecord = {
    ...buildRecord({ ...hook.result.current.draft, mode: "current" }, "review"),
    results: Array.from({length: 17}, (_, i) => ({
      title: "일", start: i, end: i + 1, status: "proposed", classification: "action", dateKey,
      pageId: null, todoId: null, explicitDate: i < 15 ? `2026-12-${i + 10}` : null,
    })),
  };
  server.use(graphql.mutation("ConvertThought", () => HttpResponse.json({data: {convertThought: review}})));
  await act(() => hook.result.current.submit("current"));
  act(() => hook.result.current.selectRemaining("2026-12-25"));
  await act(() => hook.result.current.confirm());
  expect(fixture.requests).toEqual([]);
  act(() => hook.result.current.selectRemaining(null));
  expect(hook.result.current.choices.slice(-3)).toEqual(["2026-12-24", null, null]);
  act(() => hook.result.current.selectRemaining("2026-12-24"));
  await act(() => hook.result.current.confirm());
  expect(fixture.requests).toEqual(["confirm:" + recordId]);
});

it("공유·음성 텍스트는 마지막 초안에 이어 쓰며 길이 초과나 세션 변경 시 거절한다", () => {
  const hook = mount();
  const insert = hook.result.current.appendText;
  act(() => hook.result.current.edit("기존 초안"));
  act(() => {expect(insert("새 문장")).toBe(true);});
  expect(insert("ㄱ".repeat(8000))).toBe(false);
  expect(hook.result.current.draft.sourceText).toBe("기존 초안\n새 문장");
  act(() => useAuthStore.getState().clearAuth());
  expect(insert("뒤늦은 도착")).toBe(false);
});

describe("오프라인 원문 보관", () => {
  afterEach(() => vi.restoreAllMocks());

  it("두 건을 대기하고 시트를 닫은 뒤 연결이 여러 번 복구돼도 순서대로 한 번씩만 보낸다", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const sent: CreateThoughtInput[] = [];
    const convert = vi.fn();
    server.use(
      graphql.mutation("CreateThought", ({ variables }) => {
        const input = variables.input as CreateThoughtInput;
        sent.push(input);
        return HttpResponse.json({ data: { createThought: buildRecord(input, "saved") } });
      }),
      graphql.mutation("ConvertThought", () => { convert(); return HttpResponse.error(); }),
    );
    const hook = mount();
    const stop = startThoughtSync(readThoughtSession()!, hook.queryClient);
    try {
      for (const text of ["첫 메모", "둘째 메모"]) {
        act(() => hook.result.current.edit(text));
        await act(() => hook.result.current.saveOnly());
        expect(hook.result.current.draft.sourceText).toBe("");
      }
      hook.unmount();
      expect(sent).toHaveLength(0);
      expect(pendingThoughtCount(hook.scope)).toBe(2);
      online.mockReturnValue(true);
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new Event("online"));
      await waitFor(() => expect(pendingThoughtCount(hook.scope)).toBe(0));
      expect(sent.map(input => input.sourceText)).toEqual(["첫 메모", "둘째 메모"]);
      expect(sent[0].clientRecordId).not.toBe(sent[1].clientRecordId);
      expect(sent[0]).toMatchObject({ targetPageId: "page-1", targetDateKey: dateKey, mode: "current" });
      expect(convert).not.toHaveBeenCalled();
    } finally { stop(); }
  });

  it("동기화 중 응답을 잃으면 같은 요청 ID로 다시 저장하고 새 초안은 유지한다", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const sent: CreateThoughtInput[] = [];
    server.use(graphql.mutation("CreateThought", ({ variables }) => {
      const input = variables.input as CreateThoughtInput;
      sent.push(input);
      if (sent.length === 1) return HttpResponse.error();
      return HttpResponse.json({ data: { createThought: buildRecord(input, "saved") } });
    }));
    const hook = mount();
    act(() => hook.result.current.edit("전송할 메모"));
    await act(() => hook.result.current.saveOnly());
    act(() => hook.result.current.edit("새 메모"));
    online.mockReturnValue(true);
    const stop = startThoughtSync(readThoughtSession()!, hook.queryClient);
    try {
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(pendingThoughtCount(hook.scope)).toBe(1);
      window.dispatchEvent(new Event("online"));
      await waitFor(() => expect(pendingThoughtCount(hook.scope)).toBe(0));
      expect(sent[1]).toEqual(sent[0]);
      expect(hook.result.current.draft.sourceText).toBe("새 메모");
    } finally { stop(); }
  });

  it("계정을 교체하면 이전 사용자의 대기열을 비우고 전송하지 않는다", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const create = vi.fn();
    server.use(graphql.mutation("CreateThought", () => { create(); return HttpResponse.error(); }));
    const hook = mount();
    const stop = startThoughtSync(readThoughtSession()!, hook.queryClient);
    try {
      act(() => hook.result.current.edit("계정별 메모"));
      await act(() => hook.result.current.saveOnly());
      expect(pendingThoughtCount(hook.scope)).toBe(1);
      act(() => useAuthStore.getState().setAuthUser({ id: "other", email: "other@example.test" }));
      expect(pendingThoughtCount(hook.scope)).toBe(0);
      online.mockReturnValue(true);
      window.dispatchEvent(new Event("online"));
      expect(create).not.toHaveBeenCalled();
    } finally { stop(); }
  });

  it("저장 공간이 부족할 때 원문과 요청 ID를 지우지 않는다", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const hook = mount();
    act(() => hook.result.current.edit("복구할 메모"));
    const { clientRecordId } = hook.result.current.draft;
    const write = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      if (key.endsWith(":outbox")) throw new DOMException("QuotaExceededError");
      return write.call(this, key, value);
    });
    await act(() => hook.result.current.saveOnly());
    expect(hook.result.current.draft).toMatchObject({ clientRecordId, sourceText: "복구할 메모" });
    expect(hook.result.current.feedback?.error).toBe(true);
  });
});
