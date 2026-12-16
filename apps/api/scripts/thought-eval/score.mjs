function position(text, quote, occurrence) {
  if (!quote || !Number.isInteger(occurrence) || occurrence < 1 || occurrence > text.length) return -1;
  let index = -1;
  for (let i = 0; i < occurrence; i++) {
    index = text.indexOf(quote, index + 1);
    if (index < 0) break;
  }
  return index;
}

// 후처리 전 출력에서 행동 누락과 원문 매핑 오류를 분리한다. 제목은 미리 정한 자연스러운 표현과 대조한다.
export function score({ id, context, expected }, raw) {
  const { sourceText, targetDateKey } = context;
  const remaining = new Set(expected);
  const errors = { extra: 0, duplicates: 0, title: 0, schedule: 0, mapping: 0, condition: 0 };
  let previousEnd = 0;
  for (const item of raw) {
    const start = position(sourceText, item.sourceText, item.sourceOccurrence);
    const end = start + item.sourceText.length;
    const matches = expected.filter(t => t.action.test(item.title));
    const covers = task => {
      const offset = position(sourceText, task.anchor, task.occurrence);
      return start <= offset && offset + task.anchor.length <= end;
    };
    const available = matches.filter(t => remaining.has(t));
    const task = available.find(covers) ?? (matches.some(covers) ? undefined : available[0]);
    if (start < previousEnd || (task && !covers(task))) errors.mapping++;
    previousEnd = Math.max(previousEnd, end);
    if (!task) {
      if (matches.length) errors.duplicates++;
      else errors.extra++;
      continue;
    }
    remaining.delete(task);
    if (task.inferred !== undefined && item.inferred !== task.inferred) errors.intent = (errors.intent ?? 0) + 1;
    if (!task.titles.includes(item.title)) errors.title++;
    if (id === "condition" && !/비.*그치면/.test(item.title)) errors.condition++;
    // 원시 JSON의 명시 시각은 현지 HH:mm이다. UTC 변환은 별도 timezone 회귀 테스트에서 확인한다.
    const date = item.explicitDate ?? targetDateKey;
    if (date !== task.date || item.explicitTime !== task.time || (task.inferred && item.explicitDate != null)) errors.schedule++;
    if (id === "condition") errors.conditionQuote = Number(!item.sourceText.includes("비가 그치면"));
  }
  return { expected: expected.length, actual: raw.length, missing: remaining.size, ...errors };
}
