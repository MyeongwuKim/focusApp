import { TypedDocumentString } from "../graphql/generated";
import { requestGraphql } from "./graphqlClient";

export type LaterKey = { recordId: string; start: number };
export type LaterThought = LaterKey & {
  title: string;
  recordedDateKey: string;
  suggestion: string | null;
};
type LaterPage = { items: LaterThought[]; nextCursor: string | null };
export type LaterDecision = { kind: "remove" } | { kind: "move"; dateKey: string; useSuggestion: boolean };
type Outcome = { status: "created" | "duplicate" | "removed" | "unavailable"; dateKey: string | null; todoId: string | null };

/** 원문 전체를 가져오지 않고 아직 날짜를 정하지 않은 항목만 요청한다. */
export async function fetchLater(cursor: string | null, signal: AbortSignal) {
  const document = new TypedDocumentString<{ laterThoughts: LaterPage }, { cursor: string | null }>(
    "query LaterThoughts($cursor:String){laterThoughts(cursor:$cursor){items{recordId start title recordedDateKey suggestion} nextCursor}}"
  );
  return (await requestGraphql(document, { cursor }, { signal })).laterThoughts;
}

/** 제안 생성과 일정 등록을 분리하고 원문 ID와 시작 위치로 서버가 해당 항목을 확인한다. */
export async function suggestLater({ recordId, start }: LaterKey) {
  const document = new TypedDocumentString<{ suggestLater: string }, LaterKey>(
    "mutation SuggestLater($recordId:ID!,$start:Int!){suggestLater(recordId:$recordId,start:$start)}"
  );
  return (await requestGraphql(document, { recordId, start })).suggestLater;
}

/** 제안 제목을 재전송하지 않고 사용자가 선택한 날짜와 제안 사용 여부만 전달한다. */
export async function resolveLater({ recordId, start }: LaterKey, decision: LaterDecision) {
  const document = new TypedDocumentString<{ resolveLater: Outcome }, LaterKey & {
    remove: boolean; dateKey?: string; useSuggestion?: boolean;
  }>("mutation ResolveLater($recordId:ID!,$start:Int!,$dateKey:String,$useSuggestion:Boolean,$remove:Boolean){resolveLater(recordId:$recordId,start:$start,dateKey:$dateKey,useSuggestion:$useSuggestion,remove:$remove){status dateKey todoId}}");
  const variables = decision.kind === "remove" ? { remove: true }
    : { remove: false, dateKey: decision.dateKey, useSuggestion: decision.useSuggestion };
  return (await requestGraphql(document, { recordId, start, ...variables })).resolveLater;
}
