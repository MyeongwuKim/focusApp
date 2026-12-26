import { TypedDocumentString, type DayloSearchFilter } from "../graphql/generated";
import { requestGraphql } from "./graphqlClient";

export type ThoughtMode = "current" | "new";
export type ThoughtDate = `${number}-${number}-${number}`;
export type ThoughtChoice = ThoughtDate | "later" | "exclude";
export type ThoughtResult = {
  title: string;
  start: number;
  end: number;
  dateKey: string;
  pageId: string | null;
  todoId: string | null;
  historyDateKey?: string | null;
  explicitDate?: string | null;
  classification?: "action" | "inferred" | "task" | "later" | "uncertain" | null;
  status: "created" | "later" | "proposed" | "duplicate" | "undone";
};
export type ThoughtRecord = {
  id: string;
  clientRecordId: string | null;
  sourceText: string;
  recordedDateKey: string;
  targetDateKey: string;
  targetPageId: string | null;
  mode: ThoughtMode;
  state: "saved" | "processing" | "review" | "committed" | "no_tasks" | "failed" | "cancelled" | "undone" | "legacy";
  errorCode: string | null;
  createdAt: string;
  results: ThoughtResult[];
  historySuggestions?: ThoughtResult[];
  affectedDates: string[];
};
export type CreateThoughtInput = {
  clientRecordId: string;
  sourceText: string;
  recordedDateKey: string;
  timezone: string;
  targetDateKey: string;
  targetPageId: string | null;
  mode: ThoughtMode;
};
export type LinkedThoughtTodo = Pick<ThoughtResult, "title" | "dateKey" | "pageId" | "todoId" | "status"> & {
  currentTitle: string | null;
  done: boolean | null;
  linkState: "active" | "duplicate" | "deleted" | "undone";
};
const RECORD_FIELDS = "id clientRecordId sourceText recordedDateKey targetDateKey targetPageId mode state errorCode createdAt results { title start end dateKey pageId todoId status classification explicitDate } affectedDates";

// 비활성 기기와 일반 보관함은 과거 제안 필드 자체를 요청하지 않는다.
function reviewFields(includeHistory: boolean) {
  return includeHistory
    ? RECORD_FIELDS + " historySuggestions { title start end dateKey pageId todoId status classification explicitDate historyDateKey }"
    : RECORD_FIELDS;
}

/** 로그인된 사용자의 원문을 먼저 저장한다. 동일 clientRecordId는 서버에서 중복 저장을 방지한다. */
export async function createThought(input: CreateThoughtInput, signal?: AbortSignal) {
  const document = new TypedDocumentString<{ createThought: ThoughtRecord }, { input: CreateThoughtInput }>(
    `mutation CreateThought($input: CreateThoughtInput!) { createThought(input: $input) { ${RECORD_FIELDS} } }`
  );
  return (await requestGraphql(document, { input }, { signal })).createThought;
}

type RecordOperation = "thoughtConversionStatus" | "cancelThoughtConversion" | "undoThoughtConversion";
async function executeRecordOperation(name: RecordOperation, id: string, signal?: AbortSignal, includeHistory = false) {
  const operation = name === "thoughtConversionStatus" ? "query" : "mutation";
  const operationName = name.charAt(0).toUpperCase() + name.slice(1);
  const document = new TypedDocumentString<Record<RecordOperation, ThoughtRecord>, { id: string }>(
    `${operation} ${operationName}($id: ID!) { ${name}(id: $id) { ${reviewFields(includeHistory)} } }`
  );
  return (await requestGraphql(document, { id }, { signal }))[name];
}

/** 서버의 실제 AI 결과 및 원문 저장 상태를 읽거나 변경한다. 모의 결과를 생성하지 않는다. */
export async function convertThought(id: string, signal?: AbortSignal, includeHistory = false) {
  const document = new TypedDocumentString<{ convertThought: ThoughtRecord }, { id: string }>(
    `mutation ConvertThought($id: ID!) { convertThought(id: $id, reviewCorrections: true, classify: true, reviewEmpty: true, manualPlanning: true${includeHistory ? ", includeHistory: true" : ""}) { ${reviewFields(includeHistory)} } }`
  );
  return (await requestGraphql(document, { id }, { signal })).convertThought;
}

/** 사용자가 강조한 구절을 확인한 뒤 서버에 보관된 제안만 확정한다. */
export async function confirmThought(id: string, choices: ThoughtChoice[], signal?: AbortSignal, includeHistory = false) {
  const document = new TypedDocumentString<{ confirmThought: ThoughtRecord }, { id: string; choices: ThoughtChoice[] }>(
    `mutation ConfirmThought($id: ID!, $choices: [String!]) { confirmThought(id: $id, choices: $choices) { ${reviewFields(includeHistory)} } }`
  );
  return (await requestGraphql(document, { id, choices }, { signal })).confirmThought;
}
export const fetchThoughtStatus = (id: string, signal?: AbortSignal, includeHistory = false) => executeRecordOperation("thoughtConversionStatus", id, signal, includeHistory);
export const cancelThoughtConversion = (id: string, signal?: AbortSignal) => executeRecordOperation("cancelThoughtConversion", id, signal);
export const undoThoughtConversion = (id: string, signal?: AbortSignal) => executeRecordOperation("undoThoughtConversion", id, signal);

export type ThoughtArchivePage = { items: ThoughtRecord[]; nextCursor: string | null };
/** 신규 생각 기록과 구 메모를 함께 페이지 단위로 조회한다. */
export async function fetchThoughtArchive(cursor: string | null, signal?: AbortSignal, dateKey?: string, pendingOnly = false) {
  const document = new TypedDocumentString<{ thoughtArchive: ThoughtArchivePage }, { cursor: string | null; dateKey?: string }>(
    `query ThoughtArchive($cursor: String, $dateKey: String) { thoughtArchive(limit: 30, cursor: $cursor, dateKey: $dateKey${pendingOnly ? ", pendingOnly: true" : ""}) { nextCursor items { ${RECORD_FIELDS} } } }`
  );
  return (await requestGraphql(document, { cursor, dateKey }, { signal })).thoughtArchive;
}

export type DayloSearchItem = {
  kind: "thought" | "todo" | "later";
  id: string;
  dateKey: string;
  text: string;
  done: boolean | null;
};
type SearchPage = { items: DayloSearchItem[]; nextCursor: string | null };
export type SearchConditions = {
  filter?: DayloSearchFilter;
  from?: string;
  through?: string;
};

/** 검색어는 URL에 넣지 않고 GraphQL 요청 본문으로만 전달한다. */
export async function fetchDayloSearch(text: string, cursor: string | null, signal: AbortSignal, conditions: SearchConditions) {
  const document = new TypedDocumentString<{ dayloSearch: SearchPage }, SearchConditions & { text: string; cursor: string | null }>(
    `query DayloSearch($text: String!, $cursor: String, $filter: DayloSearchFilter, $from: String, $through: String) {
      dayloSearch(text: $text, cursor: $cursor, filter: $filter, from: $from, through: $through) {
        items { kind id dateKey text done }
        nextCursor
      }
    }`
  );
  return (await requestGraphql(document, { ...conditions, text, cursor }, { signal })).dayloSearch;
}

/** 할 일에서 출발한 경우 현재 할 일을 만든 원문만, 검색에서는 선택한 기록만 요청한다. */
export async function fetchArchiveDetail(kind: "todo" | "thought", id: string, signal: AbortSignal) {
  if (kind === "todo") {
    const source = new TypedDocumentString<{ todoSource: ThoughtRecord | null }, { todoId: string }>(
      `query TodoSource($todoId: ID!) { todoSource(todoId: $todoId) { ${RECORD_FIELDS} } }`
    );
    return (await requestGraphql(source, { todoId: id }, { signal })).todoSource;
  }
  const document = new TypedDocumentString<{ thoughtRecord: ThoughtRecord | null }, { id: string }>(
    `query ThoughtRecord($id: ID!) { thoughtRecord(id: $id) { ${RECORD_FIELDS} } }`
  );
  return (await requestGraphql(document, { id }, { signal })).thoughtRecord;
}

/** 현재 할 일의 삭제·수정·완료 상태를 원문 기록과 별도로 확인한다. */
export async function fetchLinkedThoughtTodos(id: string, signal?: AbortSignal) {
  const document = new TypedDocumentString<{ linkedThoughtTodos: LinkedThoughtTodo[] }, { id: string }>(
    "query LinkedThoughtTodos($id: ID!) { linkedThoughtTodos(id: $id) { title dateKey pageId todoId status currentTitle done linkState } }"
  );
  return (await requestGraphql(document, { id }, { signal })).linkedThoughtTodos;
}
