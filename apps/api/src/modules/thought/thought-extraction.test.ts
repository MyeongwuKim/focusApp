import { describe, expect, it, vi } from "vitest";
import { extractThought, hasSelfCorrection, type ExtractionContext } from "./thought-extraction.js";

const context: ExtractionContext = {
  sourceText: "집에 가서 밥 먹고 빨래하고 책 읽다가 자야겠다.",
  recordedDateKey: "2026-12-11",
  targetDateKey: "2026-12-11",
  timezone: "Asia/Seoul",
};

function item(sourceText: string, title: string, extra = {}) {
  return { sourceText, sourceOccurrence: 1, title, suggestBreakdown: false, dateEvidence: null, explicitDate: null, timeEvidence: null, explicitTime: null, ...extra };
}

function provider(items: unknown[]) {
  return vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify({ items }) }] }] }), { status: 200 }));
}

describe("Thought extraction", () => {
  it.each([{}, { classify: true }, { manualPlanning: true }])("추천 여부와 원문 위치를 한 번에 추출한다 %o", async options => {
    const titles = ["밥 먹기", "잠자기", "빨래하기", "엄마에게 전화하기", "책 30페이지 읽기", "로그인 버튼 수정하기",
      "포트폴리오 만들기", "이직 준비하기", "여행 준비하기", "집 전체 대청소하기", "앱 리뉴얼하기"];
    const sourceText = titles.join(". ");
    const fetcher = provider(titles.map((title, index) => item(title, title, {
      ...("classify" in options ? { classification: "task" } : "manualPlanning" in options ? { inferred: false } : {}), suggestBreakdown: index >= 6,
    })));
    const result = await extractThought({ ...context, sourceText }, { ...options, model: "test-model", apiKey: "fixture", fetcher });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(result.map(row => row.suggestBreakdown)).toEqual([false, false, false, false, false, false, true, true, true, true, true]);
    expect(result.map(row => sourceText.slice(row.start, row.end))).toEqual(titles);
  });

  it("같은 날 같은 시각에 반복한 행동은 최초 원문 위치만 남기고 다른 일정은 보존한다", async () => {
    const sourceText = "오늘 오전 9시에 약 먹기. 아 맞다, 오늘 오전 9시에 약 먹기! 오늘 오후 9시에 약 먹기. 내일 오전 9시에 약 먹기.";
    const morning = { dateEvidence: "오늘", explicitDate: "2026-12-11", timeEvidence: "오전 9시", explicitTime: "09:00" };
    const result = await extractThought({ ...context, sourceText }, {
      apiKey: "fixture", model: "test-model", fetcher: provider([
        item("약 먹기", "약 먹기", morning),
        item("약 먹기", "약   먹기", { ...morning, sourceOccurrence: 2 }),
        item("약 먹기", "약 먹기", { ...morning, sourceOccurrence: 3, timeEvidence: "오후 9시", explicitTime: "21:00" }),
        item("약 먹기", "약 먹기", { ...morning, sourceOccurrence: 4, dateEvidence: "내일", explicitDate: "2026-12-12" }),
      ]),
    });
    expect(result.map(row => [row.start, row.scheduledStartAt?.toISOString()])).toEqual([
      [sourceText.indexOf("약 먹기"), "2026-12-11T00:00:00.000Z"],
      [sourceText.indexOf("약 먹기", sourceText.indexOf("오후")), "2026-12-11T12:00:00.000Z"],
      [sourceText.lastIndexOf("약 먹기"), "2026-12-12T00:00:00.000Z"],
    ]);
  });

  it.each(["gpt-6-luna", "gpt-4.1-mini"])("%s에 맞는 추론 옵션으로 정리한다", async model => {
    const fetcher = provider([]);
    await extractThought(context, { apiKey: "fixture", model, fetcher });
    const request = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
    expect(request.model).toBe(model);
    const fields = ["sourceText", "sourceOccurrence", "title", "suggestBreakdown", "dateEvidence", "explicitDate", "timeEvidence", "explicitTime"];
    const row = request.text.format.schema.properties.items.items;
    expect(row.additionalProperties).toBe(false);
    expect(Object.keys(row.properties).sort()).toEqual([...fields].sort());
    expect([...row.required].sort()).toEqual([...fields].sort());
    if (model === "gpt-6-luna") expect(request.reasoning).toEqual({ effort: "none" });
    else expect(request).not.toHaveProperty("reasoning");
  });

  it("원문 대응 구간이 실제 원문과 일치하는 구조화 응답을 반환한다", async () => {
    const fetcher = provider([item("밥 먹고", "밥 먹기"), item("빨래하고", "빨래하기"), item("책 읽다가", "책 읽기"), item("자야겠다", "잠자기")]);
    const result = await extractThought(context, { apiKey: "fixture", model: "test-model", fetcher });
    expect(result.map(({ title, start, end }) => [title, context.sourceText.slice(start, end)])).toEqual([
      ["밥 먹기", "밥 먹고"], ["빨래하기", "빨래하고"], ["책 읽기", "책 읽다가"], ["잠자기", "자야겠다"],
    ]);
    const request = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
    expect(request.store).toBe(false);
    expect(request.text.format.strict).toBe(true);
  });

  it("근거가 없는 구절을 반환하면 저장 가능한 결과로 취급하지 않는다", async () => {
    await expect(extractThought(context, { apiKey: "fixture", model: "test-model", fetcher: provider([item("없는 문구", "만들어낸 할 일")]) })).rejects.toThrow("INVALID_EXTRACTION");
  });

  it("완료한 문장과 미래 계획에 같은 구절이 있으면 두 번째 구절에 Flow가 대응한다", async () => {
    const sourceText = "💊 어제 약 먹기 성공. 내일도 약 먹기 잊지 말자.";
    const result = await extractThought({ ...context, sourceText }, {
      apiKey: "fixture", model: "test-model", fetcher: provider([
        item("약 먹기", "약 먹기", { sourceOccurrence: 2, dateEvidence: "내일", explicitDate: "2026-12-12" }),
      ]),
    });
    expect(result).toEqual([{
      suggestBreakdown: false,
      title: "약 먹기", dateKey: "2026-12-12", scheduledStartAt: null,
      start: sourceText.lastIndexOf("약 먹기"), end: sourceText.indexOf(" 잊지"),
    }]);
  });

  it.each([
    ["실제 횟수를 넘긴 occurrence", [item("약 먹기", "약 먹기", { sourceOccurrence: 3 })]],
    ["동일 범위의 중복 매핑", [item("약 먹기", "약 먹기"), item("약 먹기", "약 먹기")]],
    ["서로 겹치는 매핑", [item("오늘 약 먹기", "약 먹기"), item("약 먹기", "약 챙겨 먹기")]],
    ["다른 문장의 날짜를 가져온 매핑", [
      item("약 먹기", "약 먹기", { sourceOccurrence: 2, dateEvidence: "오늘", explicitDate: "2026-12-11" }),
    ]],
  ] as const)("%s은 전체 응답을 거부한다", async (_, rows) => {
    await expect(extractThought({ ...context, sourceText: "오늘 약 먹기. 내일 약 먹기." }, {
      apiKey: "fixture", model: "test-model", fetcher: provider([...rows]),
    })).rejects.toThrow("INVALID_EXTRACTION");
  });

  it("조건부 행동은 제목에 조건을 유지하고 근거가 null이면 시각을 예약하지 않는다", async () => {
    const sourceText = "내일 비가 그치면 산책해야지.";
    const result = await extractThought({ ...context, sourceText }, {
      apiKey: "fixture", model: "test-model", fetcher: provider([
        item("내일 비가 그치면 산책해야지", "내일 비가 그치면 산책하기"),
      ]),
    });
    expect(result).toEqual([{
      suggestBreakdown: false,
      title: "내일 비가 그치면 산책하기", start: 0, end: sourceText.length - 1,
      dateKey: context.targetDateKey, scheduledStartAt: null,
    }]);
  });

  it.each([
    ["Asia/Seoul", "2026-12-31T15:30:00.000Z"],
    ["America/Los_Angeles", "2027-01-01T08:30:00.000Z"],
  ])("연말의 내일은 선택 날짜가 아닌 현지 작성일과 %s 기준으로 계산한다", async (timezone, utc) => {
    const sourceText = "내일 오전 12시 30분에 새해 인사 보내기";
    const result = await extractThought({ ...context, sourceText, recordedDateKey: "2026-12-31", timezone }, {
      apiKey: "fixture", model: "test-model", fetcher: provider([
        item(sourceText, "새해 인사 보내기", {
          dateEvidence: "내일", explicitDate: "2027-01-01", timeEvidence: "오전 12시 30분", explicitTime: "00:30",
        }),
      ]),
    });
    expect(result[0].dateKey).toBe("2027-01-01");
    expect(result[0].scheduledStartAt?.toISOString()).toBe(utc);
  });

  it("실제 공급자가 유일한 구절의 occurrence를 목록 순번으로 반환해도 정확한 원문 위치를 복원한다", async () => {
    const result = await extractThought(context, { apiKey: "fixture", model: "test-model", fetcher: provider([
      item("밥 먹고", "밥 먹기"), item("빨래하고", "빨래하기", {sourceOccurrence:2}), item("책 읽다가", "책 읽기", {sourceOccurrence:3}), item("자야겠다", "잠자기", {sourceOccurrence:4}),
    ]) });
    expect(result.map(value=>context.sourceText.slice(value.start,value.end))).toEqual(["밥 먹고","빨래하고","책 읽다가","자야겠다"]);
  });

  it("명시된 상대 날짜와 시간을 검증하고 선택 날짜와 구분한다", async () => {
    const sourceText = "오늘 빨래하고, 내일 오후 3시에 장 보고, 금요일에 병원 예약해야겠다.";
    const result = await extractThought({ ...context, sourceText, targetDateKey: "2026-12-25" }, {
      apiKey: "fixture", model: "test-model", fetcher: provider([
        item("오늘 빨래하고", "빨래하기", { dateEvidence: "오늘", explicitDate: "2026-12-11" }),
        item("내일 오후 3시에 장 보고", "장보기", { dateEvidence: "내일", explicitDate: "2026-12-12", timeEvidence: "오후 3시", explicitTime: "15:00" }),
        item("금요일에 병원 예약해야겠다", "병원 예약하기", { dateEvidence: "금요일", explicitDate: "2026-12-11" }),
      ]),
    });
    expect(result.map(value => value.dateKey)).toEqual(["2026-12-11", "2026-12-12", "2026-12-11"]);
    expect(result[1].scheduledStartAt?.toISOString()).toBe("2026-12-12T06:00:00.000Z");
  });

  it("감정 기록만 있는 응답의 빈 목록과 공급자 오류를 구분한다", async () => {
    const sourceText = "오늘 기분이 조금 우울했다.";
    await expect(extractThought({ ...context, sourceText }, { apiKey: "fixture", model: "test-model", fetcher: provider([]) })).resolves.toEqual([]);
    const failed = vi.fn(async () => new Response("private provider payload", { status: 503 }));
    await expect(extractThought(context, { apiKey: "fixture", model: "test-model", fetcher: failed })).rejects.toThrow("AI_REQUEST_FAILED");
  });

  it("같은 문장의 명시된 날짜를 공유하더라도 원문 구간은 겹치지 않는다", async () => {
    const sourceText = "내일 장보고 책 읽기";
    const result = await extractThought({ ...context, sourceText }, { apiKey: "fixture", model: "test-model", fetcher: provider([
      item("내일 장보고", "장보기", { dateEvidence: "내일", explicitDate: "2026-12-12" }),
      item("책 읽기", "책 읽기", { dateEvidence: "내일", explicitDate: "2026-12-12" }),
    ]) });
    expect(result.map(item => item.dateKey)).toEqual(["2026-12-12", "2026-12-12"]);
    expect(result[0].end).toBeLessThan(result[1].start);
  });

  it("숫자 날짜 안의 마침표는 공유 근거의 문장 경계를 끊지 않는다", async () => {
    const sourceText = "12.31 장 보고 우유 사기";
    const date = { dateEvidence: "12.31", explicitDate: "2026-12-31" };
    const result = await extractThought({ ...context, sourceText }, {
      apiKey: "fixture", model: "test-model", fetcher: provider([
        item("12.31 장 보고", "장 보기", date),
        item("우유 사기", "우유 사기", date),
      ]),
    });
    expect(result.map(row => row.dateKey)).toEqual(["2026-12-31", "2026-12-31"]);
  });

  it("다음 달의 명시된 일자는 실제 다음 달로 추가하고 확인할 수 없는 확정 날짜는 거부한다", async () => {
    const sourceText = "다음 달 5일 은행 가기";
    const result = await extractThought({ ...context, sourceText }, { apiKey: "fixture", model: "test-model", fetcher: provider([
      item(sourceText, "은행 가기", { dateEvidence: "다음 달 5일", explicitDate: "2027-01-05" }),
    ]) });
    expect(result[0].dateKey).toBe("2027-01-05");
    await expect(extractThought({ ...context, sourceText }, { apiKey: "fixture", model: "test-model", fetcher: provider([
      item(sourceText, "은행 가기", { dateEvidence: "은행", explicitDate: "2027-01-05" }),
    ]) })).rejects.toThrow("INVALID_EXTRACTION");
  });

  it("오후 콜론 시간은 실제 예약 시각으로 확인하고 불명확한 시각을 만들지 않는다", async () => {
    const sourceText = "오후 3:30 약속 준비";
    const result = await extractThought({ ...context, sourceText }, { apiKey: "fixture", model: "test-model", fetcher: provider([
      item(sourceText, "약속 준비", { timeEvidence: "오후 3:30", explicitTime: "15:30" }),
    ]) });
    expect(result[0].scheduledStartAt?.toISOString()).toBe("2026-12-11T06:30:00.000Z");
  });
});

describe("조건과 확정 시각 구분", () => {
  it("조건이 붙은 행동에는 모델이 시각을 반환해도 예약을 만들지 않는다", async () => {
    const sourceText = "내일 오후 3시에 비가 그치면 산책해야겠다.";
    const items = await extractThought({ ...context, sourceText }, {
      apiKey: "fixture", model: "test-model", fetcher: provider([
        item(sourceText, "내일 오후 3시에 비가 그치면 산책하기", {
          dateEvidence: "내일", explicitDate: "2026-12-12", timeEvidence: "오후 3시", explicitTime: "15:00",
        }),
      ]),
    });
    expect(items[0]).toMatchObject({ dateKey: context.targetDateKey, scheduledStartAt: null });
  });

  it("명사로 끝나는 라면은 조건이 아니다", async () => {
    const sourceText = "내일 라면 사기";
    const items = await extractThought({ ...context, sourceText }, {
      apiKey: "fixture", model: "test-model", fetcher: provider([
        item(sourceText, "라면 사기", { dateEvidence: "내일", explicitDate: "2026-12-12" }),
      ]),
    });
    expect(items[0].dateKey).toBe("2026-12-12");
  });
});

describe("문장별 날짜 범위", () => {
  it("이전 문장의 날짜만 잘못 붙은 고유 구절은 선택 날짜에 남긴다", async () => {
    const sourceText = "동생이 내일 떠난대. 나는 안부를 물어봐야지.";
    const result = await extractThought({ ...context, sourceText }, {
      apiKey: "fixture", model: "test-model", fetcher: provider([
        item("안부를 물어봐야지", "안부 묻기", { dateEvidence: "내일", explicitDate: "2026-12-12" }),
      ]),
    });
    expect(result[0]).toMatchObject({ dateKey: context.targetDateKey, scheduledStartAt: null });
  });

  it.each(["시간이 나면 책을 읽어야지", "책을 읽어야지"])("조건을 제목에서 제거한 응답은 확정된 행동으로 저장하지 않는다 (%s)", async quote => {
    const sourceText = "시간이 나면 책을 읽어야지";
    await expect(extractThought({ ...context, sourceText }, {
      apiKey: "fixture", model: "test-model", fetcher: provider([item(quote, "책 읽기")]),
    })).rejects.toThrow("INVALID_EXTRACTION");
  });
});

describe("말을 고친 원문의 Flow 위치", () => {
  const sourceText = "집에서 자야지 아니 밥먹고 자야지";

  it("모델이 띄어 쓴 인용을 유일한 원문의 범위로 복원한다", async () => {
    const rows = await extractThought({ ...context, sourceText }, {
      apiKey: "fixture", model: "test-model", fetcher: provider([
        item("밥 먹고", "밥 먹기"), item("자야지", "잠자기", { sourceOccurrence: 2 }),
      ]),
    });
    expect(rows.map(row => [row.title, row.start, row.end, sourceText.slice(row.start, row.end)])).toEqual([
      ["밥 먹기", 11, 14, "밥먹고"], ["잠자기", 15, 18, "자야지"],
    ]);
  });

  it("정정으로 앞 단계가 추가되면 순번이 잘못된 마지막 의도도 정정 뒤에 대응한다", async () => {
    const rows = await extractThought({ ...context, sourceText }, {
      apiKey: "fixture", model: "test-model", fetcher: provider([
        item("밥먹고", "밥 먹기"), item("자야지", "잠자기"),
      ]),
    });
    expect(rows.map(row => [row.title, row.start])).toEqual([["밥 먹기", 11], ["잠자기", 15]]);
  });

  it("정정 전후가 모두 추출돼도 먼저 나온 잘못된 인용을 남기지 않는다", async () => {
    const rows = await extractThought({ ...context, sourceText }, {
      apiKey: "fixture", model: "test-model", fetcher: provider([
        item("자야지", "잠자기"), item("밥먹고", "밥 먹기"), item("자야지", "잠자기", { sourceOccurrence: 2 }),
      ]),
    });
    expect(rows.map(row => [row.title, row.start])).toEqual([["밥 먹기", 11], ["잠자기", 15]]);
  });

  it.each([
    ["밥먹고 밥먹고", "밥 먹고"],
    ["밥\n먹고", "밥 먹고"],
    ["밥먹고", "밥 먹기"],
    ["아버지가 방에 들어가신다", "아버지 가방에 들어가신다"],
  ])("근거를 단정할 수 없는 공백·구절 변경은 거절한다 (%s)", async (note, quote) => {
    await expect(extractThought({ ...context, sourceText: note }, {
      apiKey: "fixture", model: "test-model", fetcher: provider([item(quote, "확인하기")]),
    })).rejects.toThrow("INVALID_EXTRACTION");
  });

  it("이모지 뒤 공백 보정은 UTF-16 위치와 기존 행동을 유지한다", async () => {
    const note = "🗓 장보기. 집에서 자야지, 아니 밥먹고 자야지.";
    const rows = await extractThought({ ...context, sourceText: note }, {
      apiKey: "fixture", model: "test-model", fetcher: provider([
        item("장보기", "장보기"), item("밥 먹고", "밥 먹기"), item("자야지", "잠자기"),
      ]),
    });
    expect(rows.map(row => note.slice(row.start, row.end))).toEqual(["장보기", "밥먹고", "자야지"]);
    expect(rows[2].start).toBe(note.lastIndexOf("자야지"));
  });

  it("정정 전 표현의 조건을 버려 실행이 확정된 것으로 만들지 않는다", async () => {
    const note = "시간이 나면 자야지 아니 밥먹고 자야지";
    await expect(extractThought({ ...context, sourceText: note }, {
      apiKey: "fixture", model: "test-model", fetcher: provider([
        item("밥먹고", "밥 먹기"), item("자야지", "잠자기"),
      ]),
    })).rejects.toThrow("INVALID_EXTRACTION");
  });
});

describe("자기 정정 확인이 필요한 발화", () => {
  it.each([
    ["집에서 자야지 아니 밥먹고 자야지", true],
    ["3시, 아니 4시에 만나야지", true],
    ["자야지. 아니다, 먼저 씻어야지", true],
    ["목요일로 할래. 정정: 금요일", true],
    ["아니 오늘은 그냥 쉴래", false],
    ["아니면 내일 가기", false],
    ["나는 오늘 당번이 아니야", false],
    ["밥 먹고 잘 게", false],
  ])("독립된 정정 표현을 구분한다 (%s)", (source, expected) => {
    expect(hasSelfCorrection(source)).toBe(expected);
  });
});

describe("Thinking Space 분류 요청", () => {
  const options = { apiKey: "fixture", model: "test-model", classify: true };

  it("검토용 분류를 필수로 요청하고 원문 구간 및 날짜와 함께 반환한다", async () => {
    const sourceText = "파리 여행가야지. 내일 항공권 검색해야지. 운동할까?";
    const fetcher = provider([
      item("파리 여행가야지", "파리 여행 가기", { classification: "later" }),
      item("항공권 검색해야지", "항공권 검색하기", { classification: "task", dateEvidence: "내일", explicitDate: "2026-12-12" }),
      item("운동할까", "운동하기", { classification: "uncertain" }),
    ]);
    const result = await extractThought({ ...context, sourceText }, { ...options, fetcher });
    expect(result.map(row => [sourceText.slice(row.start, row.end), row.classification, row.dateKey])).toEqual([
      ["파리 여행가야지", "later", "2026-12-11"],
      ["항공권 검색해야지", "task", "2026-12-12"],
      ["운동할까", "uncertain", "2026-12-11"],
    ]);
    const format = JSON.parse(String(fetcher.mock.calls[0][1]?.body)).text.format;
    const row = format.schema.properties.items.items;
    expect(format.strict).toBe(true);
    expect(row.additionalProperties).toBe(false);
    expect(row.required).toContain("classification");
    expect(row.properties.classification.enum).toEqual(["task", "later", "uncertain"]);
  });

  it.each([undefined, "wish", null])("분류가 누락되거나 잘못된 응답을 거절한다 (%s)", async classification => {
    const fetcher = provider([item("밥 먹고", "밥 먹기", { classification })]);
    await expect(extractThought(context, { ...options, fetcher })).rejects.toThrow("INVALID_EXTRACTION");
  });

  it("즉시 실행으로 잘못 분류된 장기 목표와 희망을 거르고 독립된 준비 행동과 날짜는 유지한다", async () => {
    const sourceText = "파리 여행가야지. 나중에 악기 배우기. 언젠가 책 써야지. 등산하고 싶다. 파리 여행 항공권 검색해야지. 빨래해야지. 내일 파리 여행 가야지.";
    const fetcher = provider([
      item("파리 여행가야지", "파리 여행 가기", { classification: "task" }),
      item("악기 배우기", "악기 배우기", { classification: "task" }),
      item("언젠가 책 써야지", "책 쓰기", { classification: "task" }),
      item("등산하고 싶다", "등산하기", { classification: "task" }),
      item("파리 여행 항공권 검색해야지", "파리 여행 항공권 검색하기", { classification: "task" }),
      item("빨래해야지", "빨래하기", { classification: "task" }),
      item("내일 파리 여행 가야지", "파리 여행 가기", { classification: "task", dateEvidence: "내일", explicitDate: "2026-12-12" }),
    ]);
    const result = await extractThought({ ...context, sourceText }, { ...options, fetcher });
    expect(result.map(row => row.classification)).toEqual(["later", "later", "later", "later", "task", "task", "task"]);
  });

  it("제목에서 여행이 빠지거나 짧게 인용해도 원문에 드러난 희망과 고민은 바로 실행하지 않는다", async () => {
    const sourceText = "파리 여행가야지. 산책하고 싶다. 운동할까? 내일 여행 준비해야지.";
    const fetcher = provider([
      item("파리 여행가야지", "파리 가기", { classification: "task" }),
      item("산책", "산책하기", { classification: "task" }),
      item("운동할까", "운동하기", { classification: "task" }),
      item("여행 준비해야지", "여행 준비하기", { classification: "task", dateEvidence: "내일", explicitDate: "2026-12-12" }),
    ]);
    const result = await extractThought({ ...context, sourceText }, { ...options, fetcher });
    expect(result.map(row => row.classification)).toEqual(["later", "later", "uncertain", "task"]);
  });

  it.each([
    ["task", "later"], ["later", "task"],
    ["task", "uncertain"], ["uncertain", "task"],
    ["later", "uncertain"], ["uncertain", "later"],
  ] as const)("동일한 행동의 분류가 %s → %s로 상충하면 확인할 후보 하나를 남긴다", async (first, second) => {
    const quote = { task: "책 읽어야지", later: "나중에 책 읽기", uncertain: "책 읽을까" };
    const sourceText = quote[first] + ". " + quote[second] + ".";
    const fetcher = provider([
      item(quote[first], "책 읽기", { classification: first }),
      item(quote[second], "책   읽기", { classification: second }),
    ]);
    const result = await extractThought({ ...context, sourceText }, { ...options, fetcher });
    expect(result).toMatchObject([{ title: "책 읽기", classification: "uncertain", start: 0, end: quote[first].length }]);
  });
});

describe("Thinking Space 사용자 일정 선택", () => {
  const options = { apiKey: "fixture", model: "test-model", manualPlanning: true };

  const action = (text: string, title: string, extra = {}) => ({ ...item(text, title, extra), inferred: false });

  it("명시된 행동과 문제에서 추론한 후보를 한 번에 구별하고 근거 구절만 인용한다", async () => {
    const issue = "도서 검색 결과 레이아웃 스크롤 되어서 어색함";
    const sourceText = "내일 운동해야지. " + issue + ". 냉장고에 먹을 게 없네. 오늘은 피곤하다.";
    const fetcher = provider([
      action("내일 운동해야지", "운동하기", { dateEvidence: "내일", explicitDate: "2026-12-12" }),
      item(issue, "도서 검색 결과 레이아웃 스크롤 동작 개선하기", { inferred: true }),
      item("냉장고에 먹을 게 없네", "장보기", { inferred: true }),
    ]);
    const rows = await extractThought({ ...context, sourceText }, { ...options, fetcher });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(rows.map(row => [sourceText.slice(row.start, row.end), row.inferred, row.explicitDate])).toEqual([
      ["내일 운동해야지", false, "2026-12-12"], [issue, true, null], ["냉장고에 먹을 게 없네", true, null],
    ]);
  });

  it("불편을 재현하는 조건은 실행 약속으로 보지 않고 추천을 유지한다", async () => {
    const sourceText = "목록을 스크롤하면 표지가 겹침";
    const fetcher = provider([item(sourceText, "목록 스크롤 시 표지 겹침 개선하기", { inferred: true })]);
    const rows = await extractThought({ ...context, sourceText }, { ...options, fetcher });
    expect(rows).toMatchObject([{ inferred: true, start: 0, end: sourceText.length, scheduledStartAt: null }]);
  });

  it.each([undefined, null, "false", 1])("추론 여부가 불명확하면 자동으로 일반 후보가 되지 않는다 (%s)", async inferred => {
    const fetcher = provider([item("밥 먹고", "밥 먹기", { inferred })]);
    await expect(extractThought(context, { ...options, fetcher })).rejects.toThrow("INVALID_EXTRACTION");
  });

  it.each([false, true])("기존 추출 경로는 inferred 응답을 받지 않는다 (classify=%s)", async classify => {
    const fetcher = provider([item("밥 먹고", "밥 먹기", { inferred: true, ...(classify ? { classification: "task" } : {}) })]);
    await expect(extractThought(context, { ...options, manualPlanning: false, classify, fetcher }))
      .rejects.toThrow("INVALID_EXTRACTION");
    const request = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
    expect(request.text.format.schema.properties.items.items.properties).not.toHaveProperty("inferred");
  });

  it("문제 발생 날짜와 시각을 실행 일정으로 쓰지 않으며 거짓 근거도 거절한다", async () => {
    const sourceText = "내일 오후 3시 회의 자료 없음";
    const row = item(sourceText, "회의 자료 준비하기", {
      inferred: true, dateEvidence: "내일", explicitDate: "2026-12-12", timeEvidence: "오후 3시", explicitTime: "15:00",
    });
    const rows = await extractThought({ ...context, sourceText }, { ...options, fetcher: provider([row]) });
    expect(rows).toMatchObject([{ inferred: true, classification: "action", explicitDate: null,
      explicitTime: null, scheduledStartAt: null, dateKey: context.targetDateKey }]);
    await expect(extractThought({ ...context, sourceText }, {
      ...options, fetcher: provider([{ ...row, dateEvidence: "모레" }]),
    })).rejects.toThrow("INVALID_EXTRACTION");
  });

  it("같은 행동을 직접 적었다면 추론보다 우선하며 다른 행동과 원문 순서를 유지한다", async () => {
    const sourceText = "냉장고가 비었다. 책 읽기. 내일 장보기. 식재료 부족.";
    const fetcher = provider([
      item("냉장고가 비었다", "장보기", { inferred: true }),
      action("책 읽기", "책 읽기"),
      action("내일 장보기", "장보기", { dateEvidence: "내일", explicitDate: "2026-12-12" }),
      item("식재료 부족", "장보기", { inferred: true }),
    ]);
    const rows = await extractThought({ ...context, sourceText }, { ...options, fetcher });
    expect(rows.map(row => sourceText.slice(row.start, row.end))).toEqual(["책 읽기", "내일 장보기"]);
  });

  it.each([
    ["표지 겹침 수정하기", 1],
    ["다른 목록 표지 겹침 수정하기", 2],
    ["표지 겹침 원인 조사하기", 2],
    ["목록 속도 개선하기", 2],
  ] as const)("바로 이어지는 명시 행동만 같은 개선 제안보다 우선한다 (%s)", async (title, count) => {
    const issue = "독서 목록을 스크롤하면 표지가 겹침";
    const stated = title.replace(/하기$/, "해야지");
    const sourceText = issue + ". " + stated;
    const fetcher = provider([
      item(issue, "독서 목록 스크롤 시 표지 겹침 개선하기", { inferred: true }),
      action(stated, title),
    ]);
    const rows = await extractThought({ ...context, sourceText }, { ...options, fetcher });
    expect(rows).toHaveLength(count);
    expect(rows.at(-1)).toMatchObject({ title, inferred: false, start: sourceText.indexOf(stated) });
  });

  it("원문에 날짜가 16개라도 사용자가 제외하거나 보관할 후보를 먼저 확인한다", async () => {
    const dates = Array.from({ length: 16 }, (_, i) => String(i + 1) + "일 뒤");
    const sourceText = dates.map(date => date + " 산책").join(". ");
    const rows = dates.map((dateEvidence, i) => item(dateEvidence + " 산책", "산책하기", {
      dateEvidence, explicitDate: "2026-12-" + String(12 + i),
    }));
    await expect(extractThought({ ...context, sourceText }, { ...options, fetcher: provider(rows.map(row => ({ ...row, inferred: false }))) }))
      .resolves.toHaveLength(16);
    await expect(extractThought({ ...context, sourceText }, { ...options, manualPlanning: false, fetcher: provider(rows) }))
      .rejects.toThrow("INVALID_EXTRACTION");
  });

  it("날짜 변경에 필요한 현지 시각만 보존하며 조건에 붙은 시각은 제외한다", async () => {
    const sourceText = "오후 3시 회의하기. 시간이 나면 내일 오전 9시 산책하기.";
    const fetcher = provider([
      action("오후 3시 회의하기", "회의하기", { timeEvidence: "오후 3시", explicitTime: "15:00" }),
      action("시간이 나면 내일 오전 9시 산책하기", "시간이 나면 산책하기", {
        dateEvidence: "내일", explicitDate: "2026-12-12", timeEvidence: "오전 9시", explicitTime: "09:00",
      }),
    ]);
    const result = await extractThought({ ...context, sourceText }, { ...options, fetcher });
    expect(result.map(row => [row.explicitDate, row.explicitTime])).toEqual([[null, "15:00"], [null, null]]);
  });

  it("모델이 직접 분류한 응답은 수동 일정 선택에 허용하지 않는다", async () => {
    const fetcher = provider([action("밥 먹고", "밥 먹기", { classification: "task" })]);
    await expect(extractThought(context, { ...options, fetcher })).rejects.toThrow("INVALID_EXTRACTION");
  });

  it("명시한 날짜가 화면 날짜와 같아도 날짜 없는 동일 행동과 섞지 않는다", async () => {
    const sourceText = "책 읽고 오늘 책 읽기. 책 읽기.";
    const fetcher = provider([
      action("책 읽고", "책 읽기"),
      action("오늘 책 읽기", "책 읽기", { dateEvidence: "오늘", explicitDate: context.recordedDateKey }),
      action("책 읽기", "책 읽기", { sourceOccurrence: 2 }),
    ]);
    const result = await extractThought({ ...context, sourceText }, { ...options, fetcher });
    expect(result.map(row => row.explicitDate)).toEqual([null, "2026-12-11"]);
  });

  it("명시된 날짜만 제공하고 일상 행동과 장기 목표 모두 같은 후보로 다룬다", async () => {
    const sourceText = "집에가서 밥먹고 내일 포트폴리오 만들어야지. 파리 여행가야지. 오늘은 피곤해.";
    const fetcher = provider([
      action("밥먹고", "밥 먹기"),
      action("내일 포트폴리오 만들어야지", "포트폴리오 만들기", { dateEvidence: "내일", explicitDate: "2026-12-12" }),
      action("파리 여행가야지", "파리 여행 가기"),
    ]);
    const result = await extractThought({ ...context, sourceText, targetDateKey: "2026-12-20" }, {
      ...options, classify: true, fetcher,
    });
    expect(result.map(row => [sourceText.slice(row.start, row.end), row.classification, row.explicitDate, row.dateKey])).toEqual([
      ["밥먹고", "action", null, "2026-12-20"],
      ["내일 포트폴리오 만들어야지", "action", "2026-12-12", "2026-12-12"],
      ["파리 여행가야지", "action", null, "2026-12-20"],
    ]);
    const request = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
    const row = request.text.format.schema.properties.items.items;
    expect(row.required).toHaveLength(9);
    expect(row.required).toContain("inferred");
    expect(row.properties.inferred).toEqual({ type: "boolean" });
    expect(row.required).toContain("suggestBreakdown");
    expect(row.properties).not.toHaveProperty("classification");
    expect(request.input[0].content).not.toMatch(/set classification|skip .*hopes/i);
  });
});
