import { readLater } from "../thought/thought-receipt.js";
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";

/** 같은 사용자가 같은 희망을 다시 정리해도 이미 반영한 제안을 식별할 수 있는 UUIDv8. */
function ideaId(userId: string, source: string) {
  const key = source.normalize("NFKC").toLowerCase().replace(/[\s.!?。！？]/gu, "");
  const hex = createHash("sha256").update(JSON.stringify([userId, key])).digest("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), "8" + hex.slice(13, 16), "a" + hex.slice(17, 20), hex.slice(20, 32)].join("-");
}

/** 직접 보관한 구절만 후보로 둔다. 기존 기록은 할 일 범위와 겹치지 않는 희망 표현을 찾는다. */
function wishPhrases(sourceText: string, result: Prisma.JsonValue) {
  const phrases: string[] = [];
  // 문장부호로 나누기 전에 주소·연락처가 섞인 줄 전체를 제외하고 원래 위치를 보존한다.
  const safeText = sourceText.replace(/[^\r\n]+/gu, line =>
    /@|(?:https?|ftp):|www\.|[a-z0-9-]+\.[a-z]{2,}|(?:\d[ .()\-]*){7,}/iu.test(line.normalize("NFKC"))
      ? " ".repeat(line.length) : line);
  const later = readLater(result);
  if (later) {
    for (const { start, end } of later) {
      if (end <= start || end > sourceText.length || end - start > 120) continue;
      const quote = safeText.slice(start, end);
      if (quote.trim() && quote === sourceText.slice(start, end)) phrases.push(quote.trim());
    }
    return phrases;
  }
  for (const match of safeText.matchAll(/[^\r\n.!?。！？,，]+[.!?。！？]?/gu)) {
    const text = match[0].trim();
    if (text.length < 5 || text.length > 120) continue;
    const compact = text.replace(/\s+/gu, "");
    if (!/고싶(?:다|어|어요|네|은데|고|기도하다)?[.!。！]?$/u.test(compact) &&
        !/^(?:나중에|언젠가).+(?:해보기|해봐야지|해보고싶어|해야지|하기)[.!。！]?$/u.test(compact)) continue;
    if (/않|못하|말고|안하고|않고|취소|포기|이미|끝냈|완료|친구|동료|언니|엄마|아빠|동생|형이|누나|오빠|님이|라고|다면|https?:|@|[\p{Cc}\p{Cf}]/iu.test(compact)) continue;
    const start = match.index + match[0].indexOf(text);
    if (Array.isArray(result) && result.some(ref =>
      ref && typeof ref === "object" && !Array.isArray(ref) &&
      typeof ref.start === "number" && typeof ref.end === "number" &&
      ref.start < start + text.length && ref.end > start)) continue;
    phrases.push(text);
  }
  return phrases;
}

/** 선택일 이전 30일의 최근 100건에서 반복한 날짜 수와 최신 인용을 계산한다. 모델에는 상위 세 구절만 보낸다. */
export async function pastIdeas(tx: Prisma.TransactionClient, userId: string, dateKey: string) {
  const start = new Date(dateKey + "T00:00:00.000Z");
  start.setUTCDate(start.getUTCDate() - 30);
  const range = { gte: start.toISOString().slice(0, 10), lt: dateKey };
  const records = await tx.thoughtRecord.findMany({
    where: { userId, recordedDateKey: range, state: { in: ["committed", "no_tasks", "undone"] } },
    orderBy: [{ recordedDateKey: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    select: { state: true, recordedDateKey: true, sourceText: true, result: true }, take: 100,
  });
  const grouped = new Map<string, { sourceText: string; dates: Set<string> }>();
  for (const row of records) {
    if (row.state === "undone" && Array.isArray(row.result)) continue;
    for (const sourceText of wishPhrases(row.sourceText, row.result)) {
      const id = ideaId(userId, sourceText);
      const entry = grouped.get(id) ?? { sourceText, dates: new Set<string>() };
      entry.dates.add(row.recordedDateKey);
      grouped.set(id, entry);
    }
  }
  if (!grouped.size) return [];
  // 회고를 역순으로 열어도 같은 희망을 두 번 추가하지 않는다. 선택일 자체는 회고를 유지한 채 별도로 숨긴다.
  const end = new Date(dateKey + "T00:00:00.000Z");
  end.setUTCDate(end.getUTCDate() + 30);
  const receipts = await tx.todoCarry.findMany({
    where: { userId, dateKey: { gte: range.gte, lte: end.toISOString().slice(0, 10), not: dateKey }, undone: false },
    select: { items: true },
  });
  for (const { items } of receipts) {
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      if (item && typeof item === "object" && !Array.isArray(item) && typeof item.sourceThoughtId === "string" && typeof item.ideaId === "string") {
        grouped.delete(item.ideaId);
      }
    }
  }
  return Array.from(grouped, ([id, { sourceText, dates }]) => ({
    ideaId: id, sourceText, dateKey: [...dates][0], days: dates.size,
  })).sort((a, b) => b.days - a.days || b.dateKey.localeCompare(a.dateKey)).slice(0, 3);
}
