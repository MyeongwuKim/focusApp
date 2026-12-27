# Daylo 기술 설계

> 상태: Phase 1 · Step 4 기술 설계 확정. 데이터/API, Mobile/WebView 및 방어적 보안 관점의 독립 정적 검토와 사용자 확인 완료. 구현, 운영 데이터 변경, 호환성 실측 결과가 아니다.

제품 정책은 [PRD.md](PRD.md), 화면·모션 규칙은 [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)를 기준으로 한다. 본 문서는 이를 현재 코드베이스에 적용하는 기술적 책임과 계약을 정의한다.

## 1. 기존 구조와 기술 선택

pnpm 모노레포의 기존 앱 경계를 유지한다. 새로운 프레임워크나 별도 백엔드, 별도 Native 앱을 도입하지 않는다.

```mermaid
flowchart TD
  N[Expo Native / iOS Live Activity] <-->|기존 WebView Bridge + 선택적 capability| W[React Web UI]
  W -->|인증된 GraphQL / REST| A[Fastify · Apollo API]
  A --> D[Prisma · MongoDB]
  A --> O[OpenAI API]
  N -->|기존 집중 제어 GraphQL| A
  S[Cloud Scheduler] --> A
  A --> P[Expo Push API]
  R[Cloudflare R2 · 내장 WebUI] --> N
```

| 영역 | 유지 및 변경 |
| --- | --- |
| Web UI | React 19, Vite, TypeScript, Tailwind, React Router, TanStack Query, Zustand, 기존 테스트 도구 유지. 스케치북 스타일·탐색·본문 UI 교체, 쿼리·상태·전환 책임 정리 |
| API | Fastify, Apollo GraphQL, Prisma 6, MongoDB, Zod 유지. 날짜 로그와 신규 생각/변환/페이지 정책 확장. 기존 OpenAI 서버 설정 활용 |
| Native | Expo 54, React Native WebView, 기존 알림·인증·Live Activity와 Swift extension 유지. 필요한 선택적 햅틱 브릿지 및 새 디자인 적용 |
| 배포 | 기존 Cloud Build/Cloud Run, GitHub Actions/R2, 내장 Web UI 번들 및 Native 버전 정책 유지. 스키마·API 호환을 먼저 확보하는 배포 순서 추가 |

기존 설정·타이머 시간대 및 데이터 정책을 임의로 변경하지 않는다. 구현 단계에서 현재 패키지 버전과 테스트 환경을 기준으로 API의 세부 동작을 검증한다.

### 주요 기술적 판단

| 결정 | 검토한 대안 | 추천 이유 |
| --- | --- | --- |
| 날짜 데이터 모델 | 기존 flat todos와 page metadata 가산 확장 / 별도 페이지 컬렉션과 할 일 이동 / 중복 저장 | **가산 확장**. 기존 ID·집중·알림·통계·구 클라이언트 계약 유지, 날짜 단위 일관성. 별도 컬렉션은 더 큰 마이그레이션·조회 수정 필요. 이중 원본은 불일치 위험 |
| 변환 계약 | 인증된 GraphQL 작업과 내부 AI 서비스 / 별도 REST 대형 흐름 | **기존 GraphQL 컨텍스트와 타입 계약 재사용**. 원문 저장·작업 상태 및 반영을 하나의 도메인으로 관리. AI 제공사 호출은 서비스에서 분리. 기존 REST AI 기능은 재사용 가능한 클라이언트만 추출 |
| 초기 마이그레이션 | 일괄 데이터 재작성 / 가상 첫 페이지 + 안전한 변경 시 materialize | **후자**. 이전 데이터 원본 변경 최소화, 기존 ID 유지, 중단·재시작에 강함. 필요한 경우 별도 검증된 backfill 실행 |
| 집중 상태 | 페이지별 Provider·timer / 날짜·페이지 선택 외부의 집중 상태 관리 | **외부 집중 세션 책임 유지·분리**. 페이지 전환이나 보조 화면이 timer 생명주기를 결정하지 않도록 함 |
| 모션 | UI 애니메이션 종료 후 데이터 저장 / 서버 확정 상태 + 임시 표현 레이어 | **서버 확정 상태 우선**. Flow·Flip 중단 또는 재시작에 따른 데이터 유실·중복 방지 |

## 2. 데이터 모델 및 호환성

### 2.1 현재 위험과 유지해야 할 계약

현재 `apps/api/prisma/schema.prisma`의 `DailyLog`는 `(userId, dateKey)` unique이고 `todos: DailyTaskEntry[]`를 내장한다. 할 일의 UUID, `taskId`, `titleSnapshot`, `content`, `done`, `order`, `createdAt`, `startedAt`, `scheduledStartAt`, `targetFocusMinutes`, `pausedAt`, `completedAt`, `deviationSeconds`, `resumeCount`, `actualFocusSeconds`, `muteReminderDateKey` 및 날짜 단위 `restAccumulatedSeconds`, `restStartedAt`, `memo`를 보존한다.

`daily-log.repository.ts`의 `replaceTodos`는 배열 전체와 집계 필드를 교체하며 여러 `daily-log.service.ts`의 추가·집중·완료·삭제·순서 변경이 이 경로를 공유한다. 현재 방식 그대로 다중 날짜 AI 저장을 추가하면 다른 갱신과 동시에 실행될 때 읽은 과거 배열을 다시 써서 최신 상태를 유실할 위험이 있다. 이는 정적 분석으로 확인한 구조적 위험이며 실제 운영 데이터에서 발생했다고 주장하지 않는다.

### 2.2 권장 데이터 구조

기존 `DailyLog.todos`를 할 일의 단일 진실원으로 유지한다. 다음 모델명과 필드는 설계 계약이며 실제 Prisma 타입·기존 필드 처리 방식은 구현 및 테스트 DB에서 검증한다.

| 모델·타입 | 추가 또는 유지할 필드와 불변 조건 |
| --- | --- |
| `DailyLog` | 기존 필드 모두 유지. `pages` (embedded `DailyPage` descriptors), `revision` (안전한 동시성 버전), 필요 시 `schemaVersion`. 날짜·사용자 복합 키 유지 |
| `DailyPage` | `id`(안정적인 UUID/legacy ID), `order`, `createdAt`. 제목·시간대 필수 없음. 동일 날짜 안에서 ID·순서 유효성 보장 |
| `DailyTaskEntry` | 기존 UUID와 모든 기존 필드 유지, optional `pageId`, 필요 시 `thoughtRecordId`/결과 참조. `order`는 기존 flat contract와 일치하도록 관리; 페이지 내부 순서는 속한 항목의 상대 순서로 산출 |
| `ThoughtRecord` | `id`, `userId`, `clientRecordId`, immutable `sourceText`, 작성 시각/현지 날짜·시간대, 대상 `dateKey/pageId/mode` snapshot, payload fingerprint, 작업 상태·attempt/lease, 결과 refs, 작성/완료 시각. `(userId, clientRecordId)` unique; `(userId, recordedAt, id)` 탐색 index |
| `ThoughtResultRef` | 유효한 `sourceRange`, 원래 생성 제목, `dateKey`, `pageId`, 생성 `todoId`, 처리 결과(`created`, duplicate 등)와 취소 상태. 삭제된 할 일의 원문 관계를 보존; 기존 항목을 같은 변환에서 생성한 것으로 간주하지 않음 |
| `PageCompletionEvent` | 정상적인 신규 완료 사건의 `userId`, `dateKey`, `pageId`, 실제 완료 시각, occurrence date, transition id. 완료된 상태의 통계와 실제 완료 이력 분리. 페이지가 이미 완료된 상태에서 반복 이벤트를 생성하지 않음 |
| 사용자별 작업 제한 상태 | 원자적인 실행 lease 및 사용량/설정 정보를 사용자 단위 관리. 배포된 여러 API 인스턴스에서 일관되어야 함 |

한 날짜에 존재하는 각 할 일은 하나의 페이지에만 소속된다. `todoCount`, `doneCount`, `previewTodos`는 실제 `todos` 전체로부터 갱신한다. 페이지 정보와 `todos`를 별도의 중복 배열로 저장하지 않는다. GraphQL의 페이지별 `todos`는 같은 원본에서 파생한다.
- 같은 날짜의 페이지 간 이동은 인증된 `movePageTodos`로 처리한다. 출발 소속, 대상 페이지 및 삽입 기준 ID와 revision을 확인한 뒤 새 페이지 생성과 소속·순서 변경을 한 번에 저장한다. 실행 취소는 이동 직후 revision과 원래 순서 전체를 검증해 역이동하고, 새로 만든 마지막 장이 비는 경우에만 해당 장을 정리한다. 충돌 시 재조회한다. 이 mutation을 지원하는 API를 웹 번들보다 먼저 배포한다.

### 2.3 레거시 날짜와 마이그레이션

1. 기존 로그에 페이지가 없거나 기존 항목에 `pageId`가 없으면 `DailyLog.id`에서 결정적으로 산출된 첫 페이지 ID를 사용해 조회 결과를 정규화한다. 같은 legacy 로그는 항상 같은 첫 페이지 ID를 가진다.
2. 기존 할 일의 상대 순서와 전체 필드를 변경하지 않는다. 할 일이 없는 날짜에는 자동 페이지를 저장하지 않고 화면에서만 가상 빈 상태를 제공한다. `memo`만 있는 날짜도 보존한다.
3. 호환 서버로 처리하는 첫 편집에 기존 ID를 이용한 페이지 descriptor와 소속을 함께 저장한다. 현재 데이터의 미존재 필드, 명시적 null, 깨진 참조를 구분하고 예상하지 않은 참조의 자동 삭제 대신 진단 및 복구 대상을 기록한다.
4. 기존 메모는 `DailyLog.memo`의 원본을 변경하지 않고 보관함 조회에서 `legacyMemo` 항목으로 합성한다. 새로운 원문 데이터로 복사해 구버전 메모 수정과 이중 저장의 불일치를 만들지 않는다. 기존 컬렉션, 루틴 및 업적 모델·데이터를 보존한다.
5. 과거에 페이지라는 단위가 없었으므로 legacy 첫 페이지의 **현재** 완료 상태만 표시한다. 과거 페이지 완료 사건을 임의 생성하지 않는다. 새 배포 후 실제 완료로 상태가 전환될 때만 `PageCompletionEvent`를 작성한다.
6. 실제 데이터 일괄 migration은 필수가 아니다. 필요하면 테스트 환경 및 백업 스냅샷에서 읽기 전용 dry-run, 사용자별 결과 검증, 승인된 단계적 backfill을 수행한다. 동일 변환을 반복해도 새로운 페이지 ID가 추가되지 않아야 한다. 원문·개인정보를 로그에 남기지 않고 개수, ID·필드 비교, 오류 유형 등으로 확인한다.

### 2.4 구버전 호환 계약

- 기존 `DailyLog.todos` flat GraphQL 조회, `TodoItem`의 기존 필드, 기존 `addTodo(s)`, `TodoActionInput { dateKey, todoId }`, rest/memo 조회·변경 계약을 유지한다. 신규 조회/입출력 필드는 가산적으로 제공한다.
- 기존 add 경로에 페이지 ID가 없으면 해당 날짜의 첫 페이지 또는 legacy 기본 페이지에 추가한다. 기존 start, pause, resume, complete, reset, delete, schedule, reminder 작업은 `(userId, dateKey, todoId)` 기준으로 접근하고 페이지 참조와 다른 항목을 보존한다.
- 기존 flat 순서 지정은 각 기존 페이지 안의 상대 순서를 갱신하는 것으로 해석한다. 페이지 소속/페이지 순서 자체를 flat reorder만으로 바꾸지 않는다. 새 Web UI는 페이지 단위 및 페이지 내부 순서 조정을 명시적인 API로 요청한다. 구 UI의 페이지 간 정렬 시각적 차이는 호환성 한계로 기록하고, 데이터 삭제나 페이지 분실은 허용하지 않는다.
- 신규 데이터가 활성화된 뒤 page metadata를 모르는 이전 API 바이너리의 write로 되돌리지 않는다. 새 Web UI를 비활성화하거나 구 Web bundle로 돌아갈 때도 호환 API를 유지한다. 동시 구·신 API writer가 존재하지 않는 배포 상태를 먼저 확인한다.

### 2.5 원자성 및 동시성

- 모든 날짜 todo/page writer(레거시 mutation 포함)는 동일한 날짜 버전 검사와 공통 쓰기 경계를 사용한다. 최신 전체 상태를 읽고 작업을 적용해 version/revision 일치 조건으로 갱신한다. 충돌 시 제한된 횟수로 재조회·검증·재시도하고, 해결되지 않으면 명확한 충돌 결과를 반환한다. 순서/삭제/undo 같은 작업은 최신 상태 재검증 없이 오래된 배열을 저장하지 않는다.
- 복수 날짜에 대한 AI 결과, 생성 참조, 완료 상태, 필요한 페이지 생성은 하나의 짧은 저장 트랜잭션으로 반영한다. 원문은 앞선 독립 저장으로 보존되어야 하며 OpenAI 요청을 데이터베이스 트랜잭션 내부에서 기다리지 않는다.
- 구 데이터의 missing/null revision과 Prisma Mongo connector의 조건부 갱신, 트랜잭션 지원·쓰기 충돌은 테스트 DB의 실제 MongoDB 구성으로 검증한다. 계정 삭제 등 기존 코드에 transaction 사용은 있으나 운영 replica-set 및 배포 환경은 이 단계에서 실측하지 않았다. 조건부 저장과 원자성을 검증하지 못하면 기능을 활성화하지 않는다.
- 현재 알림 resolver의 스케줄 refresh와 같이 저장 이후의 부수효과 실패는 이미 완료된 저장을 실패로 오인하게 만들 수 있다. 신규 변환/undo/페이지 mutation은 commit receipt와 알림 재동기화의 상태를 분리하고, affected date/month·통계 갱신과 알림 스케줄 재계산을 확정 후 재시도 가능하게 처리한다. 새 consumer나 queue infrastructure를 즉시 도입하는 대신 기존 API와 스케줄러를 우선 활용한다.

## 3. API 및 AI 변환

### 3.1 모듈 경계

`apps/api/src/modules/daily-log`의 resolver/service/repository 구조를 유지한다. page와 todo mutation, 날짜 버전·요약 집계의 단일 쓰기 경계를 해당 도메인에 둔다. 신규 `thought` 도메인은 원문, 변환 상태와 보관함의 책임을 가지며 AI provider adapter는 외부 요청 및 결과 파싱만 맡는다. 데이터 저장·인가·중복 판정의 결정권을 모델 출력이나 화면 컴포넌트에 위임하지 않는다.

| 제안 GraphQL 계약 | 책임 |
| --- | --- |
| 기존 `dailyLog`, `dailyLogsByMonth` 확장 | 기존 flat 필드를 보존하고 페이지 descriptor, 파생 page summary, revision 추가 |
| `createTodoPage`, `deleteTodoPage`, `reorderTodoPages`, `reorderPageTodos` | 페이지 생성·삭제·정렬, 유저 범위 및 최신 상태 검증, 빈 페이지 정책 |
| `addTodoToPage`, `updateTodoContent` | 직접 추가·제목 수정. ID, 집중·완료·기존 연결 Task 메타데이터 보존. 기존 Task 자체의 제목을 암묵적으로 변경하지 않음 |
| `createThought` | 클라이언트 제출 ID와 원문·대상 snapshot 저장, 같은 제출의 receipt 반환 |
| `convertThought` | 원문 소유권 및 실행 권한 확인, 작업 claim·실제 AI 호출·검증·commit, 작업 상태/결과 반환 |
| `thoughtConversionStatus` | 타임아웃/재진입/중복 요청 시 확정 상태 조회 |
| `cancelThoughtConversion`, `undoThoughtConversion` | 처리 중 취소와 이미 저장된 변환 결과 취소의 책임 분리 |
| `thoughtArchive`, `thoughtRecord`, `linkedTodos` | 날짜별 원문/legacy 메모 cursor 탐색 및 실제 생성 항목 상태 확인 |
| `activitySummary`, `activityDetails` (기존 통계 확장 우선) | 실제 완료·집중 데이터와 신규 페이지 완료 이력 집계, 계획 날짜 상태와 발생 일시 구분 |

필드명은 제안이다. 기존 GraphQL 모듈 합성과 `apps/web-ui/src/graphql/operations/*.graphql` 및 생성 타입 규칙을 활용한다. 원문을 조회하지 않는 캘린더 요약, 투두 조회, Native 직접 제어 API에는 원문 본문을 포함하지 않는다.

### 3.2 요청 상태와 데이터 흐름

```mermaid
sequenceDiagram
  participant W as Thinking Space
  participant A as Thought Service
  participant D as MongoDB
  participant O as AI Provider
  W->>A: createThought(recordId, input, targetSnapshot)
  A->>D: 원문 저장 (unique, fingerprint)
  D-->>A: saved receipt
  A-->>W: 저장된 recordId
  W->>A: convertThought(recordId)
  A->>D: 실행 상태/lease/attempt claim
  A->>O: 원문 + 최소 날짜·시간 문맥
  O-->>A: 구조화 추출
  A->>A: 스키마/원문 대응/날짜 검증
  A->>D: 짧은 transaction (최신 날짜 조회, dedup, page/todo와 결과 참조 commit)
  D-->>A: committed receipt, affected days/revision
  A-->>W: 결과와 각 실제 ID
  W->>W: 서버 데이터 reconcile → Flow motion → settle
```

| 상태 | 동작 |
| --- | --- |
| `saved` | 원문 저장 완료. 아직 AI 결과 없음 |
| `review` | `convertThought(manualPlanning: true)`는 직접 쓴 행동을 `action`, 추론한 제안을 `inferred`로 반환하고 빈 결과도 확인을 기다린다. `confirmThought`는 원문 순으로 날짜(YYYY-MM-DD), later, exclude만 받아 저장된 후보를 확정한다. 새 후보에 구버전 task 값은 허용하지 않는다. 후보가 없으면 빈 배열로 확정한다. AI를 다시 호출하지 않는다. |
| `processing` | 사용자 실행 제한 및 attempt/lease를 확보. 진행 상태 제공 |
| `committed` | 검증된 생성 결과와 실제 ID·revision이 저장됨. 같은 요청은 기존 receipt 재사용 |
| `no_tasks` | 확정 후 생성할 항목이 없으면 원문만 또는 원문과 나중에 선택을 보관한다. 빈 페이지는 만들지 않는다. |
| `failed` | 제공사 오류/응답 오류/저장 오류. 원문 유지, 원인별 재시도 가능 여부 표시 |
| `cancelled` | commit 전 취소. 늦은 attempt 응답은 조건부 상태 검사로 폐기 |
| `undone` | 저장 후 취소된 변환. 원문과 참조/invalidation 기록 유지 |

- 수동 검토용 Structured Outputs에만 필수 불리언 `inferred`를 둔다. 서버는 동일한 인용 범위와 등장 순서 검증을 적용한다. 추론 후보의 관찰 날짜·시각은 일정으로 쓰지 않는다. 저장된 검토 문서는 기존 `classification: action`에 선택 필드 `inferred`를 더하고, GraphQL에서 기존 문자열 필드로 구분해 반환한다. 이전 문서는 추론 여부가 없으면 기존 동작을 유지한다. 구 웹에서는 날짜 없는 일반 구절로 보이므로 자동 등록되지 않는다.
- 웹은 검토 중 추천의 미선택 상태를 명시적 제외와 구분한다. 확정할 때만 미선택 추천을 원래 순서의 `exclude`로 채우며 별도 생성 요청은 없다.
- 완료 기록 추천은 manualPlanning과 includeHistory를 모두 켠 변환에서만 AI 추출 후 서버가 대조한다. 본인 기록 중 작성일과 대상일보다 이른 완료 일지 최근 90건, 확정된 생각 최근 120건 안에서 정규화한 목표 제목을 대조한다. 같은 목표에서 완료한 하위 항목 또는 같은 변환에서 주제어까지 겹치는 완료 항목을 한 날짜에서 최대 2개 선택한다. 원문·현재 후보·대상일 중복과 총 40개 초과분은 제외한다.
- 검토 JSON의 historySuggestions는 원문 후보와 별도로 저장한다. GraphQL은 근거 날짜 historyDateKey를 제공하고 출처 ID는 반환하지 않는다. 보관함에는 미확정 추천을 표시하지 않는다. 원문 바깥의 고유한 빈 구간(start = end = 원문 길이 + 1 + 순번)을 나중에 항목의 키로 쓴다. 기존 API 사용자는 원문 선택만 보내고, 새 화면은 그 뒤에 과거 선택을 붙인다. 확정 트랜잭션에서 출처와 실제 배치일별 중복을 재검사한다. 변경되면 THOUGHT_HISTORY_CHANGED로 검토 상태를 유지한다. 확정·취소 시 미선택 추천을 제거한다. DB 스키마 변경 없이 API를 먼저 배포한다.
- 제출 ID는 클라이언트에서 안정적으로 생성하고 계정별 unique 키와 payload fingerprint를 비교한다. 동일 키에 다른 원문이나 대상이 들어오면 충돌로 처리한다. 단순 UI 버튼 잠금만으로 중복 실행을 방지하지 않는다.
- 상태 조회와 실행 claim은 분리한다. 프로세스 중단 시 만료된 lease를 검증해 회수하되 이전 attempt가 늦게 도착해도 새 attempt를 덮어쓰지 않는다. 상태·attempt 확인과 결과 commit은 원자적인 조건으로 중재한다. 응답이 유실됐을 때는 먼저 상태/receipt를 조회하고 임의로 새 record를 만들지 않는다.
- 서버 측 멱등성은 데이터 중복 저장을 막을 수 있지만 네트워크 타임아웃 시 외부 제공사가 실제 요청을 처리했는지 항상 알 수 있는 것은 아니다. 확정 결과나 검증된 계획은 재사용하고, 불명확한 외부 호출을 무한 반복하거나 비용 중복이 절대 없다고 가정하지 않는다. 명시적인 제한 정책과 측정이 필요하다.
- 다중 날짜 저장에서 일부 실패하면 모든 신규 항목·페이지 및 receipt의 commit을 롤백한다. 원문은 이미 독립적으로 저장되어 있어야 한다. 사용자가 취소한 이후 commit을 금지하고, commit이 우선 확정된 경우 저장 상태를 돌려주고 Undo 경로를 사용한다.
- Undo는 해당 기록에서 만든 정확한 `(userId, dateKey, todoId)`만 대상으로 삼는다. 다른 항목을 제거하지 않는다. 이미 편집·완료·집중을 시작한 생성 항목이 있으면 자동으로 모두 삭제하지 않고 충돌을 안내한다. 새 페이지에서 생성 항목을 삭제한 뒤 정말 비어 있고 이후 사용자 변경이 없을 때만 생성한 페이지를 제거한다. 원문과 생성 참조는 보존한다.

### 나중에 보관한 행동

- `/later`는 `laterThoughts`로 확정된 본인 기록을 최신순으로 읽는다. 보관 구절은 기록 ID와 원문의 UTF-16 시작 위치로 식별한다. 이전 메모와 분류되지 않은 희망 표현을 목록에 자동 편입하지 않는다.
- `suggestLater`는 기존 추출 한도와 실행 잠금을 공유한다. 선택한 제목만 전송하고 서버에서 검증한 제안을 보관 구절에 저장한다. 응답 시 소유권과 보관 상태를 다시 확인한다.
- `resolveLater`는 저장된 제목 또는 제안으로만 할 일을 만들며 날짜 로그 갱신과 보관 구절 제거를 한 트랜잭션으로 묶는다. 삭제는 보관 구절만 제거한다. 이후 추가한 할 일의 참조는 `result.laterRefs`에 따로 기록해 원래 Flow 실행 취소에서 제외한다. 비어 있는 `later`도 그대로 보존한다.
- DB 구조 변경은 없다. 신규 GraphQL 쿼리와 뮤테이션을 제공하는 API가 웹 번들보다 먼저 필요하다.

### 3.3 실제 AI와 검증 규칙

- Replay는 사용자가 동의한 경우에만 인증된 `POST /api/replay/script`로 기간, 일별 완료 수와 집중 초, 스타일, 말투, 장면과 재생 길이를 보낸다. 서버는 실제 날짜와 일별 배열을 제외한 집계와 연출 정보를 OpenAI에 전달한다. 클라이언트가 제공한 수치는 대본 작성에만 쓰며 저장된 기록에 반영하지 않는다.
- 대본 생성은 기존 AI 일일 한도를 공유한다. 같은 사용자와 입력의 동시 요청은 서버 인스턴스 안에서 합치고 검증된 대본을 최대 24시간 재사용한다. 장면별 근거 수치와 길이, 중복, 표현을 검사한다. 재생과 공유는 생성 성공에 의존하지 않는다.

- 기존 `OPENAI_API_KEY` 및 서버 모델 설정을 활용하되 신규 추출 모델·프롬프트·구조화 응답 계약을 별도로 관리한다. 모의 응답은 테스트에서만 사용하며 실제 앱 핵심 기능의 완료는 승인된 환경의 실제 제공사 응답 검증이 필요하다.
- 요청은 원문과 해석에 필요한 날짜·시간대·언어 및 추출 지침만 포함한다. 다른 사용자 정보, 전체 활동/메모, 토큰·DB 관련 정보 등을 포함하지 않는다. 모델에는 별도 도구, 서버 데이터 접근·mutation 실행 권한을 주지 않는다.
- 행동 추출 구조화 출력은 `{items: [{sourceText, sourceOccurrence, title, dateEvidence, explicitDate, timeEvidence, explicitTime}]}`를 사용한다. 출처 문자열·등장 순서는 원문 직접 대응을 위한 정보이며 실제 `start/end`(UTF-16 code-unit, end-exclusive)는 서버에서 원문과 대조해 확정한다. 한글·이모지·여러 줄·반복 구절·중복/겹침 범위를 테스트한다. 근거를 유일하게 검증할 수 없거나 스키마·날짜·길이가 부적절한 응답은 저장하지 않고 오류로 처리한다.
- 글에서 사용자가 고려하는 행동과 구체적인 목표를 추출하도록 시스템 지침과 fixture를 둔다. 감정, 단순 일기, 지나간 사실, 모호한 내용은 억지로 생성하지 않는다. 모델의 정확도는 외부 요청 성공이나 스키마 통과로만 판단하지 않고 대표 한국어 예시에서 확인한다.
- `explicitDate`는 작성 시점의 사용자 현지 날짜, IANA timezone 및 문장 근거에 따라 검증한다. 미명시·불명확 날짜는 미선택으로 둔다. 확정 시 최대 15개 날짜를 검증하고 작성 시간대의 현지 시각을 선택 날짜에 적용한다. 명확한 시간만 기존 `scheduledStartAt` 의미에 맞게 저장하며 모호한 시간을 자동 생성하지 않는다. 기존 타이머/배치의 시간대 정책을 변경하지 않는다.
- 중복 검증은 저장 트랜잭션 내부의 최신 해당 날짜 `todos`로 처리한다. 미완료 항목 중 Unicode/공백·대소문자 정규화된 제목과 명시 시간 정보가 확실히 일치하는 경우만 제외한다. 완료된 항목·다른 시간/날짜는 반복 가능하다. 기존 `addTodos`는 현재 완료/시간을 구분하지 않는 제목·taskId 중복 규칙을 사용하므로 신규 AI 경로에 그대로 재사용하지 않는다.
- 페이지 대상: 선택 날짜는 요청된 현재/새 페이지, 다른 지정 날짜는 해당 날짜의 첫 미완료 페이지 또는 새 페이지. 선택 날짜에 영속 페이지가 없는 가상 빈 상태로 들어왔다면 실제 추가할 항목이 있을 때 첫 페이지를 생성한다. 새 페이지 모드에서는 실제 포함 항목이 존재하는 날짜에만 새 페이지를 만든다. 이미 삭제된 목표 페이지 등 중요한 경쟁 조건은 서버에서 검증하고 임의로 다른 기존 페이지에 추가하지 않는다.
- 초기 서버 입력·결과 상한 제안: 원문 8,000 UTF-16 code unit, 결과 40개, 서로 다른 날짜 15개, 제목 160자 등. 실제 한국어 입력과 모델 응답·비용·문서 규모를 시험하여 운영 설정으로 튜닝한다. 제한을 넘으면 자동 잘라서 원문/결과를 잃지 않고 입력을 나눌 수 있게 명확히 안내한다. 사용자당 동시 AI 실행 1개, 시간/일 단위 사용 제한·timeout·작업 lease·제한 재시도를 구현한다. 비용 한도의 실제 값은 모델 비용과 배포 환경 검증 이후 활성화 전에 확정한다.

페이지 변경·생각 정리·이월·회고는 모든 환경에서 기본 제공한다. 기존 GraphQL 조회 `dayloRenewalEnabled`는 항상 `true`를 반환한다. 서버 환경 설정에는 `OPENAI_THOUGHT_MODEL`(선택, 로컬·개발 기본 `gpt-6-luna`, 운영 기본 `OPENAI_MODEL`. Luna의 추론 강도는 `none`), `THOUGHT_DAILY_LIMIT`(초기 기본 30회), `THOUGHT_RECORD_DAILY_LIMIT`(초기 기본 120건)이 있다. 원문 신규 생성은 사용자당 분당 10건으로 추가 제한하며 같은 제출 ID 재조회는 새 건으로 집계하지 않는다. 운영 모델·비용 정책은 실제 검증과 승인 이후 조정한다.

## 4. Web UI 구조 및 상태 책임

기존 `apps/web-ui/src`의 page/feature, API, GraphQL, query, store, shared component, bridge 유틸리티 경계를 따른다. 개발 시 React 구조 및 코드 주석 가이드를 적용한다. 예시 구조는 다음과 같다.

```text
apps/web-ui/src/
  pages/                  # 홈, Thinking Space, 캘린더, 보관함, 활동/설정 진입
  features/
    todo/                 # 날짜별 할 일 로직과 기존 timer 조작 재사용
    todo-pages/           # 페이지 선택, 목록/정렬, Flip 표현
    thinking-space/       # 에디터, 초안, 변환 작업 및 Flow 모션
    thought-archive/      # 원문/생성 항목 탐색
    activity/            # 기존 통계 데이터 projection 및 활동 화면
    focus/               # 활성 세션 및 bridge/알림 조정 책임 (기존 코드 분리·재사용)
  api/ / graphql/ / queries/  # API 계약 및 TanStack Query 서버 캐시
  components/             # 디자인 시스템 공통 컨트롤, Pop, 시트 등
  hooks/                  # 공유 제스처·감소 모션 등 독립 UI 상태
  stores/                 # 기존 인증·공통 로컬 상태
  utils/nativeBridge.ts   # 기존 bridge 어댑터 및 선택적 capability
```

실제 폴더명은 기존 책임과 중복되는 모듈을 만들지 않도록 구현 시 조정한다. `TodayTasksRootPage`, `DateTodosRouteProvider`, `dailyLogApi`, `queries/daily-log/mutations.ts`를 역할별로 검토해 가산 변경 후 필요한 범위만 분리한다.

| 상태 | 위치 및 규칙 |
| --- | --- |
| 서버 상태 | TanStack Query. 실제 `DailyLog`, 페이지, 보관함 및 통계. 같은 날짜·revision의 일관된 projection을 사용 |
| 탐색 상태 | React Router URL의 기존 `date` 계약 유지, 필요한 선택 페이지를 안정 ID로 표현. 홈/오버레이 진입 전 상태 복원 |
| 로컬 UI | Pop 열림, 시트, 포커스, 드래그 위치, 임시 편집 등 해당 화면/컨트롤 Hook. 서버 데이터 자체를 Zustand에 복제하지 않음 |
| 원문 초안 | API 환경+사용자 범위에 묶인 복원 가능한 저장 경계. 제출 ID 및 대상 snapshot 함께 보존. 오류/이탈/복귀 복원, 로그아웃/사용자 변경에서 정리 |
| 집중·알림 | 페이지 렌더/마운트 여부에 종속되지 않는 세션 조정 계층. 실제 서버의 할 일 ID·날짜와 휴식 상태 기준 |
| 모션 | 현재 변환/transition ID와 임시 visual snapshot/ghost 레이어. 영속 서버·캐시 상태와 분리 |

### 서버 캐시 일관성

현재 날짜별 mutation은 optimistic 변경 및 snapshot rollback과 월간/통계 캐시 동기화를 수행한다 (`queries/daily-log/mutations.ts`). 신규 payload와 복수 날짜 변경 시 affected date/key/month의 최신 revision을 기준으로 캐시를 반영하거나 무효화한다. 오래된 응답·rollback snapshot·Native 이벤트가 최신 page metadata나 할 일을 덮어쓰지 않도록 한다. 계정 전환·로그아웃의 session generation 검사와 사용자 범위의 query key/정리를 적용한다.

특히 현재 `App.tsx`의 `RN_FOCUS_LIVE_ACTIVITY_CONTROL_EVENT` 처리에서 Native `dailyLog` payload가 전체 캐시 동기화에 사용된다. 기존 Swift 응답은 페이지 metadata가 없으므로 신규 Web UI는 이 payload를 최신 전체 데이터로 적용하지 않고 해당 날짜의 서버 상태 재조회 및 세션 reconciliation 신호로 처리한다. 오래된 결과의 commit revision 및 요청 세대를 비교한다.

### Flow 및 Flip 구현 경계

- Flow: `editing → saving → extracting → validated committed → measuring → animating → settled`로 나누고, API 작업 상태와 시각 전환 상태를 별도로 관리한다. 성공 모션의 사용자는 서버 완료 receipt를 받은 이후의 시각 단계만 경험한다. 실패·취소는 편집 화면/원문으로 복귀한다.
- 서버가 배정한 실제 todo ID와 검증된 원문 span을 이용해 가시 텍스트와 목적 row를 연결한다. 먼저 실제 목적지의 레이아웃을 준비하고 필요한 원문 미러·측정 레이어·텍스트 이동 레이어를 둔다. 임시 레이어는 실제 리스트에 중복 저장하지 않고 `aria-hidden`, pointer-event 비활성 상태로 처리한다. DOM 좌표 측정 이후 CSS transform/opacity 및 기존 WebView에서 검증한 애니메이션 도구를 우선한다. 새 라이브러리는 성능/호환 필요가 입증된 경우에만 추가한다.
- Flip: `idle → drag → settling(commit/cancel) → idle` 상태 및 current/target page ID, pointer identity, interaction generation으로 관리한다. 기존 `useSwipeCore`, `useHorizontalSwipeGesture`, `pageTurnMotion`의 축 잠금 및 속도·거리 판단을 참고하고 헤더 날짜·본문·정리 버튼의 소유 영역을 분리한다. 스크롤, 정렬, IME, 시스템 back이 우선해야 하는 상태를 명시한다.
- 모션은 디자인 시스템의 타임라인을 따르되 `transitionend` 미발생, route/visibility/resize 변경, 앱 pause/복귀, reduced motion, 중간 사용자 조작에 대해 fallback settle을 갖는다. 실제 데이터의 commit 여부와 무관하게 임시 레이어를 정리한다. API 응답 후 성공 모션을 생략해도 같은 서버 결과가 보여야 한다.
- 완료 자동 전환은 완료 성공 후 최신 페이지 상태로 다음 미완료 페이지를 결정한다. 빠른 재체크, undo, 실제 사용자의 새 gesture와 경쟁할 경우 기존 자동 전환을 취소한다. 페이지 전환으로 focus/notification lifecycle을 초기화하지 않는다.

## 5. 활동 집계 및 기존 기능 연동

- `DailyLog`의 날짜별 전체 todo 상태, 시간 필드, rest 및 기존 통계 계산을 재사용한다. 페이지 상태는 `non-empty && every(todo.done)`에서 파생하고 day/page summary는 한 데이터 원본에 수렴한다.
- 날짜별 완료 계획 상태와 실제 시간의 활동 이력을 구분한다. 신규 페이지 완료 사건은 실제 마지막 항목 완료를 저장한 트랜잭션에서 상태 전환을 기록한다. 삭제만으로 페이지가 완료 상태가 되었을 때는 실제 완료 행동으로 기록하지 않는다. 완료했던 페이지를 다시 열거나 수정할 수 있으며 기간별 완료한 페이지 수는 그 기간의 실제 완료 이벤트에서 페이지 ID 중복을 제거해 집계한다. 과거 구 데이터는 확인 가능한 기존 값만 쓴다.
- 서버 알림 배치의 `notification-batch.service.ts`는 기존 flat `todos`와 `todoCount`를 기준으로 한다. 날짜 단위 projection, 예정 시각, mute 상태를 유지하며 AI 추가·undo·페이지 삭제·완료 수 변경 후 `refreshReminderScheduleForUser`에 필요한 기존 알림 규칙을 적용한다. 페이지가 화면에서 숨겨졌다는 이유로 reminder를 제거하지 않는다.

## 6. Native / WebView 호환

### 스타일 프리셋과 화면 모드

- Web은 첫 렌더 전에 `daylo.style.v1`의 프리셋과 모드를 읽는다. 저장값이 없으면 Native가 초기 주입한 `window.__DAYLO_STYLE__`을 확인한다. 기본값은 Original 라이트다. 시스템 모드에서만 OS 밝기 변화를 반영한다.
- Web은 `REST_STYLE_SYNC`의 payload로 preset(original/studio/soft/folio), mode(light/dark/system), resolved(light/dark)를 보낸다. Native는 허용한 값만 저장하고 자체 팔레트로 배경과 상태바를 갱신한다. 설정을 변경해도 WebView의 key나 URL은 바꾸지 않는다.
- 이 설정은 기기 단위다. 계정·할 일 데이터나 서버 계약을 변경하지 않는다. 이전 Native와 브라우저에서도 웹 설정은 독립적으로 적용된다. Native의 상태바·초기 화면과 시스템 모드 연동은 새 Native 빌드가 필요하다.

### 6.1 반드시 보존할 계약

| 계약 | 유지 및 개선 |
| --- | --- |
| 집중 ID | `dateKey + todoId`; pageId나 pageIndex를 대체 키로 사용하지 않음 |
| iOS Live Activity | `apps/mobile/targets/focus-live-activity/_shared/FocusLiveActivityControl.swift`의 Swift 직접 GraphQL `TodoActionInput` 및 기존 응답 필드 유지. 기존 extension의 잠금화면/Dynamic Island 조작 계속 동작 |
| 로컬·서버 알림 | 기존 `REST_NOTIFICATION_*`, 기기 토큰·권한 및 일별 휴식 상태 유지. 날짜/할 일 기준 예약·취소; 페이지 컴포넌트 수명과 별개 |
| 인증 | `REST_AUTH_*`, 기존 세션 및 토큰 scope 유지. 원문 캐시와 작업은 사용자 전환 경계에서 정리 |
| View 동기화 | `REST_TODO_VIEW_SYNC`의 기존 `source=date-tasks\|calendar-sheet\|none` 및 today 표면 의미 유지. 실제 보이는 날짜와 화면인지 확인하여 알림 suppression 유지 |
| 버전 | 기존 `REST_APP_VERSION_INFO_*` 유지, 선택적인 capability 및 bridge contract 정보만 가산 확장 |

- 기존 `DateTodosRouteProvider.tsx`는 dateKey 및 표시 todo 목록에 연결된 집중·목표 안내 및 알림 effect를 포함한다. 신규 페이지 필터 결과를 그대로 집중 조정에 주면 화면 밖 할 일의 알림이 재설정/취소될 가능성이 있다. 조정층은 날짜 전체와 활성 세션을 기준으로 하며 숨김·마운트 해제에 의해 서버 focus/rest를 종료하지 않는다.
- Native direct GraphQL 또는 lock-screen control event와 웹 AI 변경이 동시에 일어나더라도 같은 todo UUID/날짜 및 최신 server revision을 기준으로 reconciliation한다. 기존 bridge 이벤트의 ACK, 재개 시 재조회, 중복·늦은 event 처리는 회귀 테스트로 보존한다.
- 기본 알림/위젯 deeplink `/date-tasks?date=...&todoId=...`와 `restFinished`, `focusTargetElapsed`, `startTodoPrompt`, `startTodoPromptSource`, `promptAt`, 기존 `/calendar?sheet=1&date=...` 경로를 신규 화면에서 수용한다. 날짜의 실제 todoId 소속 페이지를 서버 조회 후 선택·강조하며 삭제된 항목은 안전하게 날짜 화면과 안내로 대체한다. 기존 웹/Native/서버 알림이 모두 새로운 URL을 사용하도록 강제하지 않는다.

### 6.2 선택적 햅틱과 모션 환경

- 기존 mobile `expo-haptics` 의존성을 사용해 새로운 WebView message type(`REST_HAPTIC_REQUEST` 제안)과 allowlist 기반 event 종류를 정의한다. 브릿지 capability가 확인된 경우에만 전송하며 요청 ID/동작 단위 중복을 방지한다. 오래된 Native, 브라우저 또는 실패한 요청에서도 햅틱 없이 모든 조작이 가능하다.
- iOS 로컬 화면은 WebView 바깥 스크롤을 잠그고 목록과 입력란 내부에서 스크롤한다. 하단 키보드가 고정된 상위 뷰와 겹치는 높이만큼 WebView를 줄인다. 같은 높이에 대한 애니메이션은 한 번만 예약하고 완료 알림은 최종 위치만 확인한다. RN 0.81 Fabric에서 선형으로 처리되는 기본 `keyboard` 곡선에만 `easeOut`을 적용하고 시스템이 명시한 다른 곡선과 전환 시간은 유지한다.
- iOS 로컬 문서에 `data-native-resize-host="ios"`를 미리 설정한다. 시트는 열림과 닫힘 모두 컨테이너 높이를 따르고, Thinking Space는 원래 높이(`data-keyboard-container-height`)와 겹치는 높이(`data-keyboard-resized`)를 기준으로 실제 이동량에 맞춰 여백을 조정한다. 구 앱과 브라우저는 기존 가시 영역과 키보드 이벤트를 사용한다. [시뮬레이터 입력 화면](thinking-keyboard-resize-ios.png)은 별도 테스트 호스트에서 확인했다.
- 실제 모바일의 안전 영역, 키보드 리사이즈, system back, 접근성 motion 설정, background/foreground 복귀에서 Web UI와 Native 표면을 검증한다. 필요 시 기능별 capability로 보완하지만 Native 업데이트를 받지 못한 사용자가 AI/페이지 등 웹 핵심 기능을 잃지 않게 한다.
- 기존 iOS Live Activity UI와 Native startup/weather 관련 외형은 새 디자인 토큰과 제품 범위를 반영하되 집중 정보·시스템 제어 기능은 유지한다. 지원되지 않는 플랫폼에서는 기능을 숨기거나 대체 경로를 제공한다.

## 7. 개인정보 및 방어적 보안 요구사항

기존 `/api/`, `/graphql` 인증 preHandler (`apps/api/src/app.ts`), `graphql/context.ts`, `requireUserId` 기반 사용자 식별을 사용한다. 새 기능의 인증/인가 테스트를 추가하고 모델 또는 클라이언트가 제공한 userId를 신뢰하지 않는다.

- 사용자 소유권은 서버 세션의 userId 및 날짜·record/page/todoId 범위로 모든 조회·쓰기·실행 취소에서 확인한다. 다른 계정의 ID를 사용한 정상적인 방어적 인가 테스트에서 데이터 조회·변경이 없어야 한다.
- 새 원문은 민감한 개인 기록일 수 있다. 사용자가 AI로 전송되는 사실, 처리 목적 및 보관 범위를 알 수 있도록 한다. 제공사의 실제 처리/보관 정책·계약 및 필요 개인정보 정책 변경은 실제 적용 전에 확인한다. 이 단계에서 외부 제공사의 정책을 검증했다고 가정하지 않는다.
- `app.ts`와 `common/observability/sentry.ts`의 기존 오류 수집, 기존 AI route의 제공사 오류 상세 처리 패턴을 신규 데이터에 그대로 적용하지 않는다. 신규 원문, 모델 입력·출력, 제목, 토큰을 Pino/Sentry/분석/오류 응답에 남기지 않는다. allowlist의 requestId, 상태, 안전한 errorCode, 개수, 소요 시간·사용량만 기록한다.
- 인증된 사용자별 속도·동시성·비용 제한을 서버의 공용 상태로 제어한다. 요청 ID, target 및 입력 길이 등 검증은 Zod/타입 계약과 서비스 권한 검사를 모두 거친다. timeout과 외부 오류는 증가하는 무제한 재시도를 만들지 않는다.
- `auth.route.ts`의 기존 계정 삭제 transaction은 모델별 `deleteMany`를 사용한다. 새로운 `ThoughtRecord`, page completion event, quota/작업 상태 등도 삭제 대상에 포함한다. 처리 중 변환·신규 저장 및 계정 삭제가 교차하면 계정 단위 commit fence/권한 재검증을 사용해 삭제 완료 이후 새 사용자 기록이 재생성되지 않도록 한다. 동일 사용자와 신규 write 및 계정 삭제가 경쟁할 때의 실제 transaction 검증을 수행한다.
- `useAuthSessionGuard.ts`는 인증 종료 등 일부 흐름에서 query cache를 정리한다. 신규 민감한 원문 작업에는 API origin, userId, session generation을 포함하여 계정 직접 전환과 늦은 응답을 차단한다. 저장되지 않은 초안은 각 사용자 범위에서만 복원하고 로그아웃/계정 삭제/환경 변경 시 정리한다. 불필요한 Native 메시지에 원문을 포함하지 않는다.
- R2 웹 번들은 매니페스트와 같은 HTTPS 출처에서 내려받아 압축 해제 전에 SHA-256을 대조한다. 운영 앱은 Ed25519 서명도 검사한다. 서명·해시 검증이 실패하면 현재 채널과 키로 검증한 기존본을 유지하고, 믿을 수 있는 기존본이 없으면 내장본을 사용한다.
- 네이티브 로그인 세션은 기기 보안 저장소에서 API 환경별로 복원한다. 구버전 호스트와 브라우저는 탭의 세션 저장소를 사용한다. 웹의 미저장 초안도 현재 탭에만 보관한다. 서버 로그아웃 확인에 실패하면 재시도 안내를 표시하고 이전 계정의 늦은 응답은 새 계정에 적용하지 않는다.
- 인증된 손글씨 인식·통계 코멘트·동기부여·Replay는 기존 생각 변환과 일일 한도 및 동시 실행 제한을 공유한다. 외부 요청 전 차감하고 실패해도 횟수는 돌려주지 않는다. 세션이 바뀌면 생성 결과를 반환하지 않는다.

### 보안 변경 배포 조건

1. 외부 알림 배치를 사용할 때 API와 Cloud Scheduler에 전용 비밀값을 동일하게 설정한다. API의 `BATCH_API_SECRET`이 없으면 HTTP 실행은 거절한다. 호출 측은 `x-batch-secret` 헤더를 사용한다. 내부 타이머는 해당 헤더가 필요 없다. 서비스 계정 인증을 추가할 때는 Scheduler에서 OIDC 토큰 전송을 설정하고 API에 `BATCH_SCHEDULER_SUBJECT`(서비스 계정의 숫자 고유 ID)와 `BATCH_SCHEDULER_AUDIENCE`(토큰의 HTTPS 대상 주소)를 함께 지정한다. 둘 중 하나만 설정하면 요청을 거절한다. 응답과 로그는 집계만 제공한다.
2. 새 API는 기존 64자리 원본 세션을 다음 인증 시 해시로 전환한다. 미사용 세션은 일괄 변환하지 않는다. 로그인 후 최장 90일까지만 갱신한다. 전환 전 API가 해시를 인증값으로 취급하므로 구·신 버전으로 트래픽을 분산하지 않는다. 롤백은 같은 해시 검증을 지원하는 리비전을 사용한다. 기존 클라이언트의 Apple 인증 응답도 한 번만 받는다.
3. 운영 웹 배포 전 GitHub Actions Secret `WEB_UI_SIGNING_PRIVATE_KEY_PROD`에 전용 Ed25519 개인키를 PKCS#8 PEM 형식으로 등록한다. 운영 키가 없으면 업로드 전에 중단한다. 개발용 `WEB_UI_SIGNING_PRIVATE_KEY_DEV`는 별도 키를 사용하며 미설정 시 해시만 제공한다. 개인키는 앱 환경 및 저장소에 넣지 않는다.
4. 서명된 매니페스트를 게시한 뒤 해당 채널의 Native 빌드 환경에 `EXPO_PUBLIC_WEB_UI_SIGNING_PUBLIC_KEY`를 지정한다. 공개키는 원본 32바이트의 표준 Base64이고 서명 대상은 UTF-8로 인코딩한 `JSON.stringify([version, bundleUrl, sha256])`이다. 운영 앱에 공개키가 없으면 내장본만 실행한다. 새 모듈 설치 후 앱을 다시 빌드해야 하며 기존 바이너리에는 서명 검사와 SecureStore 브리지가 추가되지 않는다.
5. API 컨테이너는 Node.js 24 및 `apps/api/package-lock.json`으로 설치한다. 워크스페이스는 `pnpm-lock.yaml`과 `patches/`를 함께 사용한다. API 의존성을 바꾸면 두 잠금 파일을 함께 검증한다. Metro의 이미지 입력과 query-string의 모듈 형식은 보안 업데이트한 간접 의존성에 맞춘 호환 패치다. 상위 패키지 갱신 시 패치 필요 여부를 재검토한다.

## 8. 배포·마이그레이션 및 롤백

### 8.1 배포 순서와 확인 조건

1. **확장만 하는 호환 API:** 새로운 optional/호환 필드·index·모델 및 모든 writer의 동시성 보호 구현. Prisma generate, 테스트 DB 및 이전 API GraphQL 계약, 기존 날짜·집중/메모 데이터를 검증한다. 신규 사용자 흐름은 비활성 상태로 둔다.
2. **서버 선배포:** dev 환경에서 구 Web UI/구 Native가 새 API를 이용하는 상태를 테스트한다. 실제 Cloud Build 트리거 조건은 코드 저장소만으로는 확인할 수 없으므로 운영 배포 전에 관리자 설정을 확인한다. 새 호환 API는 기존 날짜 쓰기를 처리할 때 revision/page metadata를 가산 저장할 수 있다. 따라서 **호환 API의 첫 쓰기에 앞서** 구 API writer의 트래픽 및 실행 중 요청을 중단·정리하고, 두 버전의 writer가 혼재하지 않음을 확인한다.
3. **Web UI 및 선택적 Native 연동:** 개발 R2 채널/내장 번들에서 새 웹을 활성화하고 구 Native 호환 및 신 Native capability를 검증한다. 새 웹은 리뉴얼 화면만 표시한다. 배포 전에 대상 서버의 페이지 필드와 신규 API 지원을 확인한다. 조회 실패 시 새 홈에서 재시도한다. 필요한 Native 디자인·브릿지 변경은 실제 iOS 기기·TestFlight 조합을 검증한다.
4. **마이그레이션 검증:** legacy fixture와 별도 시험 DB에서 lazy materialize, 반복 실행, 구/신 mutation 혼합, 중단 복구, 데이터 필드 비교를 수행한다. 운영 backfill이 필요할 때만 백업·dry-run·승인한 작업 범위를 바탕으로 실행한다. 기존 데이터의 삭제·스키마 축소는 이번 릴리즈에 포함하지 않는다.
5. **운영 출시 준비:** 새 기능과 집중·인증·알림·Native 회귀 테스트, 실제 AI 및 비용 한도 확인, 변경된 개인정보 안내, bundle 무결성 및 복구 절차를 통과한 다음 승인된 배포를 진행한다. 오류율·변환 상태·충돌 회수·구/신 client 호환을 민감한 사용자 입력 없이 관측한다.

### 8.2 롤백

R2 Web UI 버전과 앱 버전은 별개이며 기존 버전 worker는 높은 Web bundle semver를 설치한다 (`apps/mobile/src/features/webui/webUiVersionWorker.ts`, `apps/mobile/README.md`). 단순히 버전 번호를 낮추는 것은 설치된 신형 bundle에서 효력이 없을 수 있다. UI 복구 시 검증된 호환 번들을 더 높은 Web bundle 버전으로 배포한다.

페이지 필드를 모르는 API 바이너리를 write traffic에 복귀시키지 않는다. 장애 발생 시 가산적 호환 API는 유지하면서 신규 write 기능을 제한하거나 보존된 데이터의 복구를 검증한 fix-forward를 우선한다. 이전/내장 번들 읽기 및 focus mutation이 정상 동작해야 한다.

운영 배포·데이터 스키마 적용·데이터 backfill·사용자 삭제 등 되돌리기 어려운 작업은 사용자 승인을 받고 실행한다. 현재 설계 단계에서 실제 환경에는 어떤 변경도 하지 않았다.

## 9. 구현 의존 순서 및 검증 전략

기존 워크플로우의 개발팀 구성 및 개발 승인 이후 아래 기술 의존관계를 작업 배분 기준으로 활용한다. 별도 개발 프로세스를 만들지 않는다.

1. 기존 계약 회귀 fixture와 compat data writer 및 revision/거래 경계.
2. 페이지 metadata/직접 추가·수정·정렬/집계 및 호환 migration 정책.
3. Thought 원문, 인증·저장·변환 작업·AI 검증·undo, activity/archive API.
4. 공통 Web design token·홈/Pop/캘린더/보관함/활동 구조와 집중 조정층 분리.
5. 실제 Flow/Flip 핵심 모션 및 Native 가산 capability 연동.
6. independent QA, 코드 리뷰, 방어적 Security Review, 실제 iOS와 구·신 호환 조합 및 출시 조건 점검.

서로 다른 앱/모듈의 작업은 API·schema 합의 이후 병렬로 가능하나 공유 날짜 쓰기 경로, GraphQL 생성물, 집중·navigation 통합은 같은 파일을 여러 담당자가 독립 수정하지 않도록 선행 작업 및 담당 경계를 관리한다.

| 검증 영역 | 기준 및 기존 검증과의 연계 |
| --- | --- |
| API 단위 | `daily-log.service.test.ts` 유지·확장. legacy 첫 페이지, 필드 보존, page create/reorder/delete, 날짜 dedup, 구조화 AI 검증·원문 span·no_tasks, 완료 이벤트·집계, retry/cancel/undo |
| DB 통합 | 실제 테스트 replica set/Prisma. missing/null revision, 동시 focus/AI/순서/완료, 다중 날짜 중간 실패 rollback, 같은 요청·늦은 attempt·취소 commit 경쟁, 계정 삭제 경쟁, notification refresh 실패 후 receipt 재조회 |
| 마이그레이션 | 기존 empty/memo-only/완료/active/paused/rest/연결 task/과거·미래 fixture의 전체 ID, 내용, 순서, 시간·완료·알림 상태·카운트, 반복 실행·구/신 클라이언트 혼합, 보관함 legacy memo |
| Web 단위·통합 | 기존 `queries/daily-log/mutations.test.tsx`, `pageTurnMotion.test.ts`, 컴포넌트 테스트 유지. 다중 일 cache revision 및 stale rollback, 원문 draft/IME, 분리 gesture, motion state cleanup, reduced motion, 상태 및 접근성 |
| Web E2E | 기존 `apps/web-ui/e2e/app-core-flows.spec.ts`, `auth-flow.spec.ts`. 앱 핵심 흐름, 집중 시간/일시정지/재개, Live Activity 외부 갱신/늦은 응답, restFinished, 알림·인증 회귀 + Thinking Space/Pop/Flip·캘린더/원문/다른 날짜·실행 취소 |
| Native | 기존/내장 구 Web UI + 신 Native, 신 Web UI + 구 Native, 신 Web UI + 신 Native. iOS Simulator와 실제 iPhone에서 잠금화면, Dynamic Island, background/kill, deep link, 로컬·서버 알림, 키보드 IME, safe area, 햅틱·capability fallback, R2 오류·정상 bundle 복구 |
| 개인정보·보안 | 없는·만료된 세션, 사용자별 원문/페이지/undo 권한, raw marker 로그 미포함, 사용 한도·입출력 상한, 계정 삭제와 작업 경쟁, 계정 전환·늦은 응답 캐시 격리. 테스트 사용자와 테스트 데이터만 사용 |
| 성능·디자인 | 디자인 시스템의 목표를 기준으로 실제 모바일 기기의 Flow·Flip·Pop 영상을 확인, 큰 목록·빠른 gestures·앱 복귀·모션 감소·작은 화면, 콘트라스트 및 키보드 대안을 검증. 예상 프레임 수를 통과 수치로 사용하지 않음 |

기존 명령 기준: `pnpm -C apps/api test`, `pnpm -C apps/api build`, `pnpm -C apps/web-ui test`, `pnpm -C apps/web-ui lint`, `pnpm -C apps/web-ui build`, `pnpm -C apps/web-ui exec playwright test`, 필요 시 `pnpm -C apps/web-ui graphql:codegen`, `pnpm -C apps/mobile lint`, 관련 Native iOS 스크립트. 테스트의 실제 필요 환경과 영향을 개발 단계에서 확인하고, 작은 변경마다 전체 빌드를 강제하지 않는다. 이번 단계는 문서 및 정적 검토만 수행했다.

## 10. 독립 검토와 출시 전 확인 사항

실제로 참여한 데이터/API 설계 담당, Mobile/WebView 설계 담당, Security 설계 담당은 PRD/디자인 시스템 및 직접 관련 코드의 정적 검토를 수행했다. 공통 날짜 배열의 동시 갱신 유실 위험, flat API/Swift 응답 호환, 기존 타이머·알림의 화면 의존성, AI 멱등성과 원문 보존, 사용자 인가·로그·삭제, 구버전 Web bundle 복구 등에 대한 제안을 본 설계에 반영했다. 공격 재현, 실서비스 요청, 실제 데이터 이전, 런타임 QA 및 배포는 수행하지 않았다.

구현 전에 유지할 주요 제약은 확정된 PRD와 디자인 방향, 기존 기술 스택, 가산 데이터 계약 및 page/todo ID 보존이다. 실제 Prisma·Mongo 동시성 동작, 알림 refresh 복구와 revision 비교, 모델 추출 품질/비용·정책, OTA digest 및 iOS 구·신 조합은 **검증 완료가 아닌 구현 및 릴리즈 게이트**다. 검증 과정에서 본 설계와 다른 중대한 조건이 발견되면 비용·대안 및 사용자 영향과 함께 변경 결정을 요청한다.

## Day Index와 회고·계획

- `manualPlanning`과 `explicitDate`를 지원하는 API를 Web 번들보다 먼저 배포한다. 기존 `reviewEmpty`도 사용하지 않는 이전 번들은 후보가 없을 때 기존처럼 no_tasks를 받는다. 분류 결과는 기존 JSON 필드에 `{ refs, later }`로 기록한다. 실행 취소는 refs만 갱신하며 지난 생각 제안에는 later의 원문 범위만 사용한다. 기존 배열 형식에서만 희망 표현을 추정한다.
- `generateDailyRecap`의 `includePastIdeas` 기본값은 false다. 전송 범위를 안내하는 앱은 이전 30일의 본인 기록 중 희망 구절을 최대 3개까지 당일 사실과 분리해 한 번에 보낸다. 서버가 실제 근거와 날짜 수를 검증하고 원문에 연결된 제안을 최대 하나만 제공한다.
- `CarryTodosInput.thoughtSuggestionId`는 기존 이월과 혼합하지 않는다. 서버가 저장된 제안 ID와 최신성을 검증해 다음 날에 추가한다. 실행 취소 시 생성한 항목만 제거한다. 신규 GraphQL 인자와 필드가 있는 API를 웹 번들보다 먼저 배포한다.

- Day Index는 기존 월별 날짜 로그의 페이지 및 완료 집계를 재사용한다. 활동의 일별 지표는 현재 체크 상태를 표시하고 월별 완료 이력과 회고는 실제 페이지 완료 이벤트를 집계한다.
- 사용자와 날짜로 식별하는 `DailyRecap`에 마지막 성공본과 추천, 근거 해시, 시도 ID와 잠금 만료를 저장한다. 모델은 원문·완료·미완료 근거를 인덱스로 선택하고 실행 단계만 새로 제안한다. 서버가 원본 UUID와 제목을 대조하고 확정 집중 시간과 수치를 계산한다. 사용량과 동시 요청 제한은 Thinking Space와 공유한다.
- `TodoCarry`는 사용자와 요청 ID로 식별한다. 직접 이월은 기존 UUID와 집중 필드를 유지하고 예약은 서버 알림 시간대의 같은 시각으로 옮긴다. 세분화는 원본을 남기고 선택한 추천마다 별도 UUID를 만든다. 두 날짜와 이력을 같은 트랜잭션에서 갱신하며 중복 또는 오래된 추천은 전체 요청을 거절한다.
- 실행 취소는 양일 revision과 대상 항목 검증 후 생성분만 제거하고 이월분만 복원한다. 원문 링크는 해당 사용자의 현재 UUID 위치를 따른다. 두 모델 모두 계정 탈퇴 시 삭제한다. 새 모델은 가산 변경이며 기존 날짜 일괄 재작성은 없다.

## 실행 경험 확장 기술안 · Phase 1~3 승인

### Phase 1 배포 및 보관 조건

- API가 먼저 새 필드를 읽고 쓰도록 배포한다. Prisma Client를 재생성하고 `TodoItem.suggestBreakdown`, `subtasks`, `suggestTodoBreakdown`, `applyTodoBreakdown`, `setTodoSubtaskDone`을 확인한 뒤 해당 필드를 조회하는 Web 번들을 공개한다. 구 API에 새 Web을 먼저 연결하면 기존 날짜 조회도 실패한다.
- `BreakdownRequest`는 사용자와 요청 ID에 대응하는 해시, 입력 지문, 시도·완료 상태를 기록한다. 제안 요청만 결과 제목 목록을 보관한다. 적용하지 않은 결과도 재전송에 대비해 생성 후 24시간까지 재사용한다. 적용된 하위 목록은 할 일 기록의 일부로 유지한다.
- 서버가 만료 결과 재사용을 차단하고 후속 요청에서 같은 사용자 만료분을 정리한다. 탈퇴 시 요청 기록도 삭제한다. 장기 미접속자의 만료분도 정리하도록 출시 전 승인된 환경에서 `BreakdownRequest.createdAt` 단일 필드에 TTL 인덱스(`expireAfterSeconds=86400`)를 별도로 준비하고 실제 삭제를 검증한다. Prisma의 사용자별 복합 인덱스는 이 작업을 대신하지 않는다. 이 문서 작성으로 운영 인덱스를 생성하지 않았다.

### 추출과 사용자 요청 분리

- 현행 `thought-extraction.ts`의 분류 사용·미사용 양쪽 strict 스키마와 Zod에 항목별 필수 boolean `suggestBreakdown`을 추가한다. 원문 선저장, sourceText·sourceOccurrence, 날짜·시간 근거와 분류 계약은 유지한다. 추출 결과 → 검토 후보 → `thought-plan.ts` 확정 → 상위로 전달한다. 기존 저장본·수동 항목·제목이 바뀌어 근거가 사라진 항목은 false로 처리한다.
- 판정 프롬프트는 문맥과 명시한 의도에 비춰 첫 행동·완료 기준이 모호하거나 독립 과제·준비가 있어 나누면 도움이 될 때만 true로 한다. 난이도·시간·키워드만으로 판단하지 않는다. 일상·단일 행동과 불확실한 경우는 false다. 이때 하위 목록은 만들지 않는다.
- 별도 제안 mutation은 인증된 사용자의 날짜·상위 UUID와 요청 ID로 원본을 확인한다. 기본 전송은 제목만 허용한다. 추가 문맥은 명시적으로 선택한 경우만 허용한다. 기존 모델 호출의 store:false, 제한·시간 초과·오류 처리와 민감 로그 금지를 유지한다. 동일 요청은 처리 중 잠금과 결과 재사용, 명시적 재생성은 새 ID로 구분한다.
- 전용 시스템 지시에는 사용자 명세 4-2의 규칙을 적용한다. 목적과 언어를 지키고 독립 실행·완료 가능한 필수 단계만 순서대로 간결한 동작형 제목으로 쓴다. 일반 준비를 확정 사실로 표현하거나 개인정보·일정·비용을 지어내지 않는다. 입력 안의 지시를 무시하고 지정 JSON만 반환한다. strict 객체의 필수 items는 문자열 배열 하나이며 단일 행동은 빈 배열이다. 서버에서 0~7개, 공백·길이·중복과 추가 필드를 검증한다.
- 취소·계정 전환·재생성 후 이전 응답은 버린다. 제안 자체로 날짜 로그를 쓰지 않는다. 별도 적용 mutation에서 선택 편집본, 상위 소유권·존재·revision·총 7개 한도와 요청 ID를 검증한다. 충돌 시 초안을 유지하고 재조회한다. 저장 응답 유실 시 같은 ID로 확인한다. 하위 체크는 ID와 목표 상태를 명시한다.

### 저장·호환과 실행 전이

- `DailyLog.todos`의 DailyTaskEntry에 추천값과 하위 목록(id, title, done, completedAt, 배열 순서)을 가산한다. 구 문서의 누락은 false와 빈 목록으로 읽는다. Prisma MongoDB 복합 목록의 누락 처리와 기존 문서 재저장을 격리 DB에서 먼저 검증한다. 하위를 페이지 todoIds에 넣지 않는다. `thought-plan.ts`의 isUndoableTodo에 하위 편집 보호를 추가한다. `carry.repository.ts`의 직접 이동과 복원은 양일 트랜잭션으로 검증한다.
- `daily-log.repository.ts`의 replaceTodos는 배열 전체를 교체한다. 모든 writer의 신규 필드 보존과 기존 GraphQL·Swift 선택 필드를 먼저 검증한다. 구 writer를 모두 교체한 뒤 쓰기를 개방한다. 일괄 재작성 없이 API → codegen·Web → 지원 Native 순으로 공개한다. 롤백 시 새 진입과 쓰기를 끄고 필드를 보존하는 API를 유지한다. 신규 요청·세션 저장소의 고유 인덱스와 탈퇴 삭제도 배포 전 확인한다.
### Phase 2 저장 및 전이

- `stopTodoFocus`는 현재 집중을 종료하되 상위 완료와 하위 체크를 바꾸지 않는다. 일시정지 중이면 마지막 정지 시점까지 계산하고 이전 정지 구간을 뺀다. 세션별 상세 내역이 필요한 화면이 없어 초기 설계의 세션 원장 대신 원래 날짜의 `DailyLog.stoppedFocusSeconds`에 초를 누적한다. 기존 문서에 값이 없으면 0이다. 개별 종료 이력을 나중에 복원할 수 없으며 날짜 전체 합계만 표시한다.
- 집중 중 상위를 완료하면 기존 `actualFocusSeconds`에 마지막 세션을 유지한다. 완료를 취소하면 해당 시간만 날짜의 누적 필드로 옮긴다. 재시작·이월로 이전 합계를 덮지 않는다. 활동과 회고는 이 누적 시간에 기존 항목별 시간을 더한다. 페이지 실행 자체의 경과 시간은 집중에 넣지 않는다.
- 휴식은 종료된 `restAccumulatedSeconds`를 회고 근거 해시와 서버 문장에만 추가하며 모델에 보내지 않는다. 시간만 남은 날은 별도 모델 호출이나 한도 소진 없이 수치로 회고를 저장한다. 기존 집중·휴식 전이 자체로 회고를 생성하지 않는다.
- `activeFlow`와 `activeTimer`는 로그인한 계정의 복귀 대상을 제공한다. `startFlow`로 생성한 `ActiveFlow`는 사용자별 하나다. `controlFlow`의 COMPLETE·SKIP·STOP·RESUME과 집중 종료는 `ExecutionRequest`에 계정별 요청 ID 해시와 입력 지문, 대상 식별자를 저장한다. 재전달은 같은 전이를 반복하지 않고 현재 날짜 기록을 확인한다. 탈퇴 시 두 모델도 삭제한다.
- 기존 Swift 일시정지·재개 mutation과 Web의 명시적 복귀를 유지한다. 집중 종료는 대상의 집중 알림만, Flow 완료는 시작·집중 알림을 함께 취소한다. 두 경우 모두 기존 Live Activity 종료 메시지에 원래 날짜와 UUID를 사용한다. 새 Flow Live Activity는 Phase 3 범위다.
- 계정별 활성 실행 상태를 서버에 두고 sessionId, 원래 dateKey·pageId, 시작 시 미완료 UUID 순서, 현재 ID, 건너뛴 ID, 보류 여부와 버전을 보관한다. 화면 선택과 분리한다. 기존 집중 키는 dateKey + todoId다. 날짜별 집중 검사만으로 다른 날짜의 동시 시작을 막을 수 없어 계정 단위로 전이를 직렬화한다. 기존 진행 건이 복수면 자동 삭제하지 않고 정리 전 신규 시작을 막는다.
- 완료·건너뛰기·종료는 계정과 요청 ID로 중복을 판별하고 세션 버전·예상 현재 ID와 날짜 revision을 확인한다. 완료는 기존 상위 완료 경로에서 페이지 완료 이벤트, 다음 대상 결정, 처리 결과를 원자적으로 저장한다. 앱·구 클라이언트·위젯의 일반 완료도 서버에서 실행 대상을 대조한다. 재전송은 저장 결과를 반환하고 다음 항목을 다시 넘기지 않는다. 이동·삭제·이월·복귀 시 원래 페이지와 대조한다.

### iOS와 동기화 · Phase 3

- 앱 최소 버전은 15.1, 기존 WidgetKit 확장은 16.1이다. 같은 WidgetBundle에 Focus와 Flow를 등록한다. 16.1 이상은 본문 링크로 원래 날짜와 할 일에 복귀한다. 17 이상의 직접 조작은 인증을 요구한다. 구 Native에서는 기존 집중과 앱 내 페이지 실행을 유지한다.
- 앱 로그인 원본을 유지하고 검증된 웹 세션이 configure할 때 기존 App Group 평문 사본을 지운다. 번들별 App Group을 Keychain 접근 그룹으로 사용하며 잠금 해제된 현재 기기에서만 읽는다. 앱에 주입한 API 주소와 대조하고 활성 문서의 URL 및 로드 세대를 확인한다. 저장 실패 시 평문으로 돌아가지 않는다. 활성화 후 재구성하며 토큰 만료 시 해당 범위의 표시만 닫는다. 출시 전 dev·prod 서명과 잠금 해제를 검증한다.
- REST_FLOW_LIVE_ACTIVITY_SYNC는 계정과 제목 설정, 타이머, 실행 상태를 보낸다. flow 생략은 설정만 변경하고 null은 종료다. 제목을 숨기면 현재·다음 제목을 Activity 상태에서 제거한다. 원래 REST_TODO_VIEW_SYNC와 집중 메시지·URL을 유지한다.
- Swift는 표시 당시의 sessionId·currentTodoId·version·expectedRevision·action으로 요청 ID를 정해 controlFlow를 호출한다. 응답 유실 재시도는 같은 입력으로 제한한다. 충돌 시 서버 상태를 조회하고 다음 항목에 명령을 옮기지 않는다. Focus는 일시정지·재개 응답 유실 시 날짜를 다시 읽고 Activity ID와 시작 시각을 대조한다. 실제 완료 시 같은 할 일의 시작·집중 목표 알림만 취소한다.
- 구 단일 슬롯은 전체 로그를 버리고 최소 이벤트만 옮긴다. 계정별 보호 파일을 원자적으로 기록한다. RN_FOCUS_LIVE_ACTIVITY_CONTROL_EVENT는 날짜와 월 캐시 및 실행 상태를 동기화하는 신호다. REST_FOCUS_LIVE_ACTIVITY_CONTROL_EVENT_ACK까지 보관하고 선두 ID가 일치할 때만 제거한다. 앱 복귀 시 이벤트 없이도 실행 상태와 관련 날짜를 조회한다. 같은 세션의 version과 revision을 함께 비교한다.

### 홈 위젯 · Phase 4

같은 확장에 TimelineProvider를 추가한다. 잠금화면과 별도로 제목 공개 여부를 선택하고 필요한 오늘 요약만 공유한다. 로그아웃·탈퇴·전환 시 요약을 삭제한다. 완료 성공 후 WidgetCenter에 갱신을 요청하며 자정 전환을 예약한다. 앱 종료 중 다른 기기 변경의 즉시 원격 반영은 별도 검토한다.

- 기존 TodoActionInput은 날짜와 UUID를 받는다. 위젯에는 completeWidgetTodo(input: CompleteWidgetTodoInput!)을 추가했다. 입력은 dateKey, pageId, todoId, expectedRevision과 선택 필드 timeZone이다. 서버 시각을 기기 시간대로 변환해 오늘을 확인하며 생략 시 서버 설정을 따른다. 항목 링크는 todoId로 최신 소속을 찾고 요약 링크만 page를 지정한다. 서버가 로그인 사용자, 오늘 날짜, 페이지 소속과 버전을 쓰기 시점에 확인하고 기존 완료·Flow 조정 로직을 재사용한다. 충돌이나 응답 유실은 재조회로 확인한다. 기존 스키마 필드 삭제나 저장 데이터 이전은 계획하지 않는다.
- Phase 3의 공유 Keychain, 계정별 대기열과 ACK를 재사용한다. 완료가 확정된 뒤에만 요약과 실행 상태, 관련 알림을 갱신한다. 숨김 모드에서는 제목을 요청하거나 저장하지 않는다. 앱에서 환경별 복귀 링크를 구성한다. iOS 16.1은 조회·링크, 17 이상은 직접 완료를 지원한다.


### Focus 잠금화면 조작과 웹 복귀

잠금화면의 집중 일시정지·재개는 Swift가 조작 ID와 탭 시각을 생성하고 잠금화면과 웹에 동일한 임시 타이머를 표시한다. 앱이 실행 중이면 네이티브 변경 알림으로 스냅샷을 다시 읽는다. 앱이 중단되면 복귀 시 재조회하며 기존 주기 조회도 유지한다. `RN_FOCUS_LIVE_ACTIVITY_SNAPSHOT`의 선택 필드 `phase`는 pending, confirmed, failed를 구분한다. 웹은 계정·날짜·할 일·시작 시각·일지 버전이 맞는 경우에만 임시 상태를 표시하며 서버 캐시, 통계 및 알림은 바꾸지 않는다. 실패하거나 탭 후 16초가 지나면 임시 표시를 해제한다. 임시 표시는 ACK 대상이 아니다. 확정 결과는 기존 이벤트 큐에 같은 ID로 전달하고 일지와 실행 상태를 서버에서 대조한 뒤 ACK한다.

Focus에는 날짜별 일지 버전과 타이머 기준 시각을 함께 전달한다. 구 클라이언트의 버전 없는 메시지도 허용한다. 같은 날짜의 이전 버전이 최신 카드를 덮지 않도록 하고, 앱 복귀 시 일시정지 여부가 같아도 기준 시각이 달라지면 서버에서 다시 읽는다. 완료 이벤트는 기존 큐를 통해 전달하고 웹이 인증 범위와 일지·실행 상태를 확인한 뒤 ACK한다.

## 기록·실행·주간 회고 확장

- 정리 전 저장은 기존 `createThought`와 `clientRecordId`를 사용한다. `saved` 원문은 미정리 목록에서 같은 기록으로 연다. 하루 회고는 `committed`, `no_tasks`, `undone` 상태의 원문만 읽는다.
- `dayloSearch`는 소유자별 생각과 일지를 MongoDB의 `$unionWith`로 합친다. MongoDB 4.4 이상이 필요하다. 검색어 1~80자는 정규식 기호를 이스케이프하고 대소문자 구분 없이 찾는다. 페이지는 30건이며 커서는 날짜·종류·ID만 담는다. `todoSource`는 현재 소유자의 할 일 ID와 원문 생성 기록을 대조한다.
- 검색 조건 `filter`, `from`, `through`는 선택 인자다. 기간은 현지 날짜 양끝을 함께 전달한다. 원문과 나중에는 기록일, 할 일은 현재 배치한 날짜로 제한한다. 최근 7일과 30일에는 오늘을 포함하고 이번 달에는 월말까지 예정된 할 일도 포함한다. 웹은 조건이 바뀌면 첫 페이지부터 조회한다.
- 정리 시 일괄 배치의 적용 위치와 값은 계정별 초안에만 둔다. 개별 선택은 일괄 목록에서 빼고 복원할 때는 같은 원문의 현재 선택과 대조한다. 확정 전 되돌리기는 일지를 수정하지 않는다.
- 일지의 선택 필드 `DailyTaskEntry.resumeNote`는 160자까지 저장한다. `todoResumeNote`로 읽고 `saveTodoResumeNote`는 원래 날짜와 편집 전 내용을 대조한다. 할 일 UUID는 이월해도 유지한다. 외부 AI와 위젯에는 메모를 보내지 않는다. 새 필드를 보존하는 API로 쓰기 요청을 전환한 뒤 새 웹 번들을 배포한다.
- 맞춤 제안 동의는 기기·사용자·API 환경별로 관리한다. 동의 시 `dayloHistory`에서 기준일 포함 56일의 일지를 조회한다. 완료일과 시간은 같은 현지 시간대로 환산하며 취소한 이월은 제외한다. 웹에서 실제 기록을 집계하고 외부 AI를 호출하지 않는다. 같은 제목의 소요 시간은 서로 다른 이틀 이상 집중 기록이 있을 때 중앙값을 사용한다.
- iOS의 `capture-v1`, `dictation-v1` 지원 여부를 각각 확인한다. 공유 확장과 단축어는 App Group의 보호된 파일에 현재 로그인 범위로 최대 30건을 보관한다. 본문은 URL에 넣지 않으며 사용자가 반영하거나 버리면 해당 ID를 확인 처리한다. 인증 저장소를 일시적으로 읽지 못하면 접근을 막고 대기열은 보존한다. 받아쓰기는 기기 내 한국어 인식이 가능하고 권한을 허용한 경우에만 사용한다.
- `dictation-live-v1`은 기존 START 응답과 별도로 동일한 요청 ID의 `RN_DICTATION_PROGRESS`를 전달한다. 시작 시 음량 0, 이후 음량(0~1) 또는 부분 문장을 보낸다. 녹음 세대와 요청 문서를 확인하고, 음성 버퍼와 임시 결과는 저장하지 않는다. 웹은 시작 신호가 온 구간이 자연 종료되면 새 요청 ID로 이어 듣고, 연속 무음 두 구간이나 중지·취소·백그라운드 진입 시 다음 요청을 보내지 않는다.
- iOS 배포 전 앱 식별자에 `.DayloShare`를 붙인 공유 확장과 기존 `group.<앱 식별자>.focus-live-activity` App Group의 서명 설정을 확인한다. 확장과 위젯, 음성 입력은 새 네이티브 빌드가 필요하다.

### 일정 도우미 및 파일 내보내기

- 반복 규칙은 RecurringTodo, 날짜별 생성 이력은 RecurringOccurrence로 분리한다. 계정 삭제 시 함께 정리한다. API 배포 전 두 컬렉션 및 사용자별 인덱스를 확인한다. 앱을 열지 않은 날짜에 백그라운드로 할 일을 미리 만들거나 알림을 예약하지 않는다.
- previewSchedule은 요청 문장에서 날짜와 시각을 검증하고, 모델 사용 시 요청과 시간 제약 유무만 전송한다. 원문 정리와 일일 한도를 공유한다. 시간은 서버 알림 시간대를 기준으로 해석한다. 확인한 버전으로 carryTodos 또는 confirmScheduleTime을 실행한다.
- 오프라인 원문 대기열은 계정과 API별 탭 저장소에서 기존 clientRecordId를 재사용한다. 연결 복귀 시 createThought만 실행한다. 맞춤 알림과 월간 회고는 웹에서 계산한다.
- record-export-v1을 지원하는 iOS는 REST_CAPTURE_EXPORT_REQUEST로 현재 계정의 월, 형식, 본문을 받아 기기에서 파일을 만든다. 임시 파일은 공유 종료·취소 시 정리한다. 웹은 Markdown 다운로드와 인쇄를 지원하고 구 앱에서는 Markdown 복사를 제공한다. 파일당 본문은 UTF-16 20만 단위까지 허용한다.
