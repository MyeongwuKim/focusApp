# 트러블슈팅

## 날짜별 할 일·AI 변환·집중 상태의 동시 갱신 보호

- **문제 정의:** 페이지 기반 할 일과 AI의 여러 날짜 저장을 추가하더라도 기존 할 일 UUID, 원문, 집중 상태, 통계를 유실하지 않아야 한다는 사용자 요구사항.
- **기존 구조 및 위험:** `apps/api/src/modules/daily-log/daily-log.repository.ts`의 기존 `replaceTodos`는 읽어 온 날짜의 전체 `todos` 배열을 다시 저장했다. AI 추가와 집중/완료 등 다른 작업이 동일 날짜에서 교차할 때 오래된 배열이 최신 변경을 덮을 수 있는 구조적 위험을 정적 분석에서 확인했다. 운영 데이터 유실 사례가 실제 발생한 것으로 확인한 것은 아니다.
- **해결:** 기존 flat `DailyLog.todos`를 단일 원천으로 유지하고 페이지 metadata와 revision을 가산했다. 조건부 날짜 revision 갱신, 충돌 시 최신 상태 재계산, 사용자·세션 write fence, AI 원문 선저장과 짧은 다중 날짜 transaction을 사용했다. 공급자 호출은 transaction 밖에서 수행하고, 요청/attempt 영수증과 실제 할 일 ID를 commit과 연결한다.
- **선택 이유:** 별도 페이지별 todos 이중 저장이나 전체 데이터 재작성은 동일 상태의 두 원천 및 기존 Swift 집중 API·알림·통계 호환 비용을 만든다. 날짜 단위 원본을 유지하면서 모든 쓰기에 공통 버전 경계를 적용하는 편이 기존 사용자 자료를 보존하기 쉽다.
- **검증:** AI 담당과 Backend 담당이 테스트용 MongoDB replica set을 독립 임시 저장 경로 및 localhost 포트로 구성했다. `daily-log.repository.integration.test.ts`와 `thought.repository.integration.test.ts`의 초기 7개 및 보안 지적 반영 후 확장한 10개 테스트가 통과했다(기존 missing/null revision, 실제 경합 및 stale CAS, 다중 날짜 롤백, 완료 사건 중복 방지, thought 멱등성/취소, 구 GraphQL flat add/start, 종료·삭제된 계정의 늦은 저장 거부, 원문 생성 한도와 재조회). API TypeScript build와 모의 AI 응답·서비스 단위 테스트도 수행했다. 실제 운영 DB·외부 AI 호출·운영 데이터 마이그레이션은 실행하지 않았다.
- **역할:** 사용자는 데이터 보존·기존 Native 계약 유지 및 제품/설계 방향을 제시·승인했고, AI 에이전트가 저장 구조 분석·구현 및 위 테스트를 수행했다. 운영 활성화 전 실제 서버 구성과 구·신 클라이언트 회귀 검증이 추가로 필요하다.

## 실제 AI 추출 응답의 원문 구간 매핑 오류

사용자가 고쳐 말한 문장에서 변환 오류를 보고했다. AI가 모의 응답으로 확인한 결과, 붙여 쓴 한글 구절에 모델이 공백을 넣으면 정확한 문자열 검색이 실패했다. 반복 구절의 순번을 잘못 반환하면 정정 전 행동이 강조될 수도 있었다. 실제 요청의 응답은 확인하지 않았다.

`apps/api/src/modules/thought/thought-extraction.ts`에서 기존 단어 경계를 보존하고 위치가 유일한 경우에만 공백 차이를 보정한다. 정정 후보는 원문 위치로 보여주고 확인 전에는 날짜 로그에 쓰지 않는다. 추출 단위 테스트와 격리 MongoDB에서 동시 확인·취소·소유권을 검증했고, 모의 브라우저 테스트에서 정정 뒤의 두 구절만 강조되는 것을 확인했다.

분류 기능 검토 중 같은 행동과 일정이 할 일과 나중에로 함께 반환되면 중복 제거 과정에서 앞선 분류만 남아 확인을 건너뛰는 문제를 모의 응답으로 재현했다. 같은 추출기에서 분류가 충돌할 때 첫 원문 위치를 유지한 불확실 후보 하나로 합쳐 입력 순서에 관계없이 확인을 거친다. 분류 순서 관련 회귀 테스트 6개 중 수정 전 4개가 실패했고 수정 후 모두 통과했다.

- **발생 조건:** 승인된 실제 OpenAI 연동 검증에서 합성 예시 `집에 가서 밥 먹고 빨래하고 책 읽다가 자야겠다.`를 전송했을 때 `INVALID_EXTRACTION`이 발생했다. 실제 사용자 기록이나 운영 DB는 사용하지 않았다.
- **확인한 원인:** 후속 승인된 합성 예시의 구조화 응답을 확인했더니 모델이 개별 문구의 동일 문자열 등장 순서(`sourceOccurrence`)를 목록 순번 1, 2, 3으로 잘못 반환했다. 두 동작을 하나의 할 일 제목으로 병합한 응답도 관찰했다. 유일한 원문 문구에 대해 2번째 등장 위치를 찾도록 한 서버 검증이 정상적인 구절을 거부했다.
- **해결 및 선택 이유:** `apps/api/src/modules/thought/thought-extraction.ts`에서 원문에 정확히 한 번만 있는 문구는 서버가 직접 위치를 확정하고, 반복 문구와 겹치는 범위는 기존 검증을 유지했다. 독립적인 행동을 각각 분리하는 구체적인 한국어 예시를 제공사 지침에 보강했다. 명시 날짜/시간은 별도 근거와 서버 해석을 검증해 확인할 수 없는 확정 날짜를 현재 날짜로 조용히 저장하지 않게 했다.
- **검증:** 실제 응답의 잘못된 occurrence 형태를 `thought-extraction.test.ts` 회귀 케이스로 추가했다. 승인받은 후속 합성 문장 1회에서 `밥 먹기`, `빨래하기`, `책 읽기`, `잠자기`와 내일 오후 3시 장 보기, 다음 달 5일 은행 가기 6개 결과가 모두 검증되었으며 감정 기록은 생성하지 않았다. 원문 대조 구간, 현지 날짜 및 UTC 예약 시각도 확인했다. 이 검증은 해당 예시에서의 실제 결과이며 모든 자유 입력의 정확도를 보장하지 않는다.
- **역할:** 사용자는 요구사항과 실연동 테스트를 승인했고 AI 에이전트가 응답 진단·프롬프트 및 검증 보완·재검증을 수행했다.
- 후속 검증에서 AI가 약 복용을 과거 완료와 미래 계획에 반복한 합성 일기로 잘못된 위치와 날짜가 연결되는 문제를 확인했다. 같은 문구의 등장 횟수에는 추출하지 않은 구절도 포함하도록 지침을 보강했다. 서버는 구절의 겹침을 검사한 뒤 같은 일정의 완전 중복만 제외한다. 숫자 사이의 마침표는 날짜의 일부로 보고, 이전 문장의 날짜를 잘못 받은 경우에는 구절이 유일하고 현 문장에 별도 일정 단서가 없는 경우에 한해 선택 날짜로 복구한다. [실제 두 모델 비교와 검증 한계](../apps/api/scripts/thought-eval/results.md)를 기록했다.


## Native 집중 이벤트 및 늦은 서버 응답으로 인한 Web 캐시 불일치 방지

- **문제와 원인:** 기존 Native Swift의 집중 제어 응답에는 신규 페이지 metadata와 소유 사용자 정보가 없다. `App.tsx`가 전체 payload를 직접 적용하면 이전 응답/다른 인증 범위의 데이터로 최신 페이지·할 일·집중 상태가 덮일 수 있다는 위험을 독립 보안 및 코드 리뷰에서 확인했다. TanStack Query에서 더 낮은 revision의 조회가 mutation 이후 도착하는 경로도 존재했다.
- **해결:** `App.tsx`는 Native 이벤트를 현재 인증 범위의 날짜 조회 신호로만 사용하고 서버 재조회 성공 후 ACK한다. `queries/daily-log/revision.ts`, `queryClient.ts`, `mutations.ts`에서 낮은 revision·이전 인증 generation의 응답 및 rollback을 차단한다. `FocusLiveActivityControl.swift`, `FocusLiveActivityModule.swift`, `FocusActivityAttributes.swift`는 Native 이벤트와 신규 Activity를 인증 범위에 연결하고 비동기 시작·갱신·종료 시 현재 scope 재검증과 오래된 신규 Activity의 닫기를 수행한다. 구 Activity의 ownerScope는 optional으로 두고 다음 서버 상태 동기화 시 새 Activity로 교체할 수 있다. 서버 UUID·날짜 기준의 기존 Swift mutation 계약과 실제 집중 기록은 유지한다.
- **검증:** Frontend 담당이 늦은 read revision 회귀 및 계정 scope 단위 테스트와 구 Live Activity 브라우저 회귀 테스트 2개를 통과했다. 메인은 변경된 Swift 공유 파일과 module을 iPhoneOS SDK에서 타입 검사했다. 실제 iOS 잠금화면/실기기 재현으로 검증한 것은 아니다.
- Phase 3 독립 QA가 건너뛰기 뒤 날짜 revision은 7로 같지만 실행 버전 3보다 낮은 2가 도착하는 상황과, 실행 버전은 같지만 날짜 revision이 6인 상황을 재현했다. 조회가 끝난 뒤에만 비교하면 이미 이전 항목이 캐시에 기록된다. `apps/web-ui/src/features/daylo/dayloExecutionQuery.ts`에서 캐시 저장 전에 같은 인증 세대·실행 ID의 두 버전을 검사하고 `queries/reconcileLiveActivity.ts`는 복귀 시 비교가 끝난 캐시로 기존 타이머만 갱신한다. 모의 API에서 `reconcileLiveActivity.test.ts` 10건이 통과했다. Swift 영속 큐는 읽은 뒤에도 ACK가 일치할 때까지 보존하며, 선두가 바뀌면 RN 메모리 슬롯을 비워 재조회한다.

## 내장 번들을 갱신해도 종이 메모장 홈이 표시되는 경우

- 사용자가 iOS 시뮬레이터에서 기존 홈을 보고했다. AI 에이전트가 확인한 활성 번들에는 신규 화면도 들어 있었다. 기존 `apps/web-ui/src/api/dailyLogApi.ts`는 화면 플래그 조회 실패와 비활성 응답을 모두 false로 처리했고 `App.tsx`는 이때 기존 홈을 선택했다. 당시 시뮬레이터의 실제 응답은 확인하지 못했다.
- 사용자의 신규 화면 단일화 요청에 따라 웹의 플래그 조회와 이전 화면 선택을 제거했다. 서버의 기능 허용 정책은 유지하며 할 일 조회 실패 시 새 홈에서 재시도한다.
- QA가 `apps/web-ui/e2e/daylo-renewal.spec.ts`에서 false 응답으로 기존 화면을 재현했다. 변경 후 Chromium에서 플래그 요청 0건, 조회 오류 후 재시도와 Pop 동작을 확인했다. 시뮬레이터 재시작 후 활성 번들의 10개 자산과 WebView용으로 변환된 HTML이 최신 빌드와 일치했다.

## 운영 빌드 이후 iOS 로컬 실행에서 개발 앱을 찾지 못함

- 사용자가 `pnpm native:ios:local`에서 운영 앱 ID로 발생한 개발 빌드 오류를 보고했다. AI 에이전트가 설치된 Expo의 `AppleAppIdResolver`로 비교한 결과 개발 설정은 `.t`를 반환했지만 실제 실행은 Xcode 프로젝트에 남은 운영 ID를 우선했다. 시뮬레이터에는 테스트 앱이 이미 설치돼 있었다.
- 루트 `package.json`에서 웹 번들 준비 후 Metro 시작 전에 기존 `native:sync:dev --yes`를 iOS·base 환경으로 실행한다. 프로젝트명 변경에 따른 Pods 재생성 중 Xcodeproj 1.27에서 objectVersion 71을 처리하지 못해 `apps/mobile/scripts/sync-ios-project-name.js`에서 기존 70과 함께 지원 형식 77로 변환했다.
- 명령 순서와 형식 71 회귀 테스트에서 수정 전 실패를 확인했다. 수정 후 환경·프로젝트 동기화 관련 테스트 14개 통과. 실제 로컬 실행에서 CocoaPods 완료, Expo의 테스트 ID 선택, iPhone 12 Pro Max 시뮬레이터 실행과 내장 웹 파일 갱신을 확인했다. 앱을 재설치하지 않았다.

## 홈에서 직접 입력을 저장하는 동안 후속 입력 보호

- AI 코드 리뷰에서 `apps/web-ui/src/features/daylo/DayloHomeContent.tsx`의 저장 응답이 입력을 비우는 동안 같은 필드를 계속 수정할 수 있음을 발견했다. QA가 Chromium에서 `AddTodoToPage` 응답을 보류해 입력이 열린 상태를 재현했다. 실제 사용자 데이터 유실 사례를 확인한 것은 아니다.
- 저장 대기 중에는 포커스를 유지하도록 입력을 읽기 전용으로 두고 취소·Escape와 다른 할 일 편집을 막았다. 실패하면 작성 중인 값을 유지한다.
- `apps/web-ui/e2e/daylo-renewal.spec.ts`에서 응답 보류 중 입력·취소 제한, Escape 이후 값 보존과 성공 응답 후 추가된 행을 확인했다.

## 401 응답과 로그인 화면 전환

사용자는 만료된 세션에서 401이 반복되고 홈이 유지된다고 보고했다. AI가 테스트한 결과, 화면에서 만료 이벤트를 구독하기 전에는 토큰이 남았고, 전역 1.2초 알림 제한으로 연속된 다른 세션의 만료 통지가 생략될 수 있었다. 사용자 기기에서 어느 조건이 발생했는지는 확인하지 못했다.

`apps/web-ui/src/api/backendConnectivity.ts`에서 현재 세션과 일치하는 인증 요청의 401을 처리할 때 즉시 인증 상태를 지운다. 로그인 세대가 바뀌면 이전 응답은 무시되므로 시간 제한을 제거했다. `apps/web-ui/src/hooks/useAuthSessionGuard.ts`는 상태에 따라 로그인으로 이동하고 만료 이벤트는 안내에만 쓴다.

`src/api/authSession.test.ts`에서 구독 전 만료와 연속 세션 테스트가 수정 전 실패하고 수정 후 통과했다. `e2e/auth-flow.spec.ts` 4건 통과. 격리된 iOS 시뮬레이터 WKWebView에서 일반적인 저장 토큰의 모의 401은 변경 전후 모두 토큰 삭제와 로그인 화면 표시를 확인했다.

### 로컬 iOS 재실행 후 홈에 남은 경우

사용자가 재실행 후에도 홈이 열린다고 보고해 AI가 실제 시뮬레이터에서 요청 종류와 상태 코드만 대조했다. 로컬 주소가 적용되지 않은 실행에서 `Me`는 200, `DailyLogByDate`는 400이었다. 이때 인증 만료가 확인된 것은 아니다. 할 일 조회의 400 원인은 미확인이다. 별도 브라우저 테스트에서 세션 확인 전에도 할 일 조회와 알림 설정 변경이 시작되는 현상을 재현했다.

- `apps/mobile/package.json`, `app.config.ts`, `src/features/webview/nativeWebViewNavigation.ts`에서 시뮬레이터용 실행 여부를 Expo 설정으로 명시하고 iOS 로컬 개발 시에만 Mac의 127.0.0.1:4000으로 연결한다. 실기기의 LAN 주소는 유지한다.
- `apps/web-ui/src/hooks/useAuthSessionGuard.ts`와 `App.tsx`는 현재 로그인 세대의 Me 확인 후 홈과 알림 동기화를 시작한다. 연결 실패 시 재시도와 다시 로그인을 제공한다.
- 환경 설정 테스트 6건, 인증·홈·Thinking Space 브라우저 테스트 22건이 통과했다. 실제 Daylo 개발 앱에서 서버 범위 변경 후 Apple·카카오·네이버 로그인 버튼이 표시됐다. 실계정 로그인은 수행하지 않았다.

## Thinking Space 재진입 시 초안과 현재 페이지 불일치

사용자가 요청한 홈 위 입력 시트를 검토하면서 AI 리뷰어가 계정 단위 초안의 대상 페이지가 남는 경우를 발견했다. 브라우저에서 01에 글을 쓰고 제출 전 닫은 뒤 02에서 다시 열어 정리하면 02에 새 행이 나타나지 않았다. `apps/web-ui/src/features/thinking-space/useThinkingDraft.ts`가 복원할 때 이전 페이지 ID를 그대로 사용했다.

전송 전 초안은 내용과 기록 시점을 보존하고 다시 연 날짜·페이지를 적용한다. 전송을 시도한 초안은 중복 요청 방지를 위해 기존 요청 ID와 대상을 유지하며 `ThinkingSpace.tsx`에서 이를 안내한다. `apps/web-ui/e2e/daylo-thinking.spec.ts`의 두 페이지 회귀 테스트가 수정 전 실패하고 수정 후 통과했다. 모의 GraphQL 요청의 대상 ID와 실제 렌더된 행을 비교했다.

## 묶음 드래그의 표시 위치와 정렬 위치 분리

- 사용자가 요청한 페이지 간 묶음 이동을 구현하면서 AI가 Chromium 터치 테스트로 두 문제를 재현했다. 드래그 묶음이 하단 페이지 번호를 가렸고, 묶음을 위로 띄우면 첫 행을 마지막 행으로 끌어도 끝에서 두 번째에 놓이는 경우가 있었다.
- 기존 정렬은 드래그 요소의 중심을 기준으로 가장 가까운 행을 골랐다. 오버레이를 띄운 거리만큼 표시 위치와 터치 위치가 달라졌다. `apps/web-ui/src/features/daylo/DayloTaskOrder.tsx`에서 포인터의 실제 Y 좌표가 포함된 행을 우선하고 키보드 등 좌표가 없을 때만 기존 중심 비교를 사용했다. `useTaskMove.ts`에서도 첫 손가락으로만 목적지를 결정하고 다른 손가락은 선택에 사용한다.
- `apps/web-ui/e2e/daylo-renewal.spec.ts`에서 같은 페이지의 처음→끝 정렬과 키보드 취소·실패 복구를 각각 3회 통과했다. 두 손가락 추가 선택과 페이지 번호 드롭은 모의 API로 확인했다. iOS 실기기 터치 감도는 검증하지 않았다.

## Flip 중 페이지 번호 밑줄이 숫자 위로 이동

- 사용자가 페이지 전환 중에만 밑줄이 튄다고 보고했다. AI가 iPhone 16 Pro 시뮬레이터의 동일한 페이지를 놓기 직전과 정착 후 비교해 기존 빌드에서 23pt 수직 이동을 재현했다.
- 미리보기 번호에만 적용되는 transform 때문에 절대 배치된 밑줄의 위치 기준이 헤더에서 번호로 바뀌었다. `apps/web-ui/src/features/daylo/daylo.css`에서 번호를 항상 상대 위치의 박스로 만들고 헤더 안쪽 높이에 맞췄다. 전환 모션은 유지했다.
- `apps/web-ui/e2e/daylo-renewal.spec.ts`에서 390×844와 320×640의 전환 중·완료 후 밑줄 캡처가 일치했다. 수정한 iOS 시뮬레이터 빌드에서는 두 시점 모두 밑줄이 829 물리 픽셀에서 시작했다.

## 다른 달로 이월한 뒤 이전 월 통계가 남을 수 있는 문제

- 사용자가 요청한 날짜 간 이월을 검토하면서 AI 리뷰 담당이 비활성 월 캐시의 갱신 누락 가능성을 확인했다. 운영에서 발생한 장애를 확인한 것은 아니다.
- 월 통계는 다시 열 때 자동 조회하지 않는다. TanStack Query의 기본 무효화는 활성 조회만 다시 실행하므로 이전에 열었던 대상 월과 날짜 통계가 남을 수 있다.
- `apps/web-ui/src/queries/thought/queries.ts`에서 변경된 양일의 기존 월·일 통계 캐시도 재조회한다. 전체 월을 지우지 않고 관련 날짜만 갱신한다. `useActivityDetail.test.tsx`에서 12월 31일에서 1월 1일로 이월한 뒤 취소할 때 비활성 1월 캐시가 두 번 모두 갱신됨을 확인했다.

## 설정 화면의 기기 알림 권한과 계정 선택 분리

사용자는 기존 설정값 보존을 요청했다. AI 코드 리뷰에서 알림 조회 후 기기 권한이 거부된 경우 계정 스위치까지 꺼지고 자동 저장될 위험을 확인했다. 변경 직후 화면을 떠나면 300ms 지연 저장이 취소될 수도 있었다. 운영 데이터 변경은 확인되지 않았다.

AI가 `apps/web-ui/src/features/settings/components/SettingsNotificationsView.tsx`에서 권한 상태를 별도로 표시하고 사용자가 조작한 필드만 순서대로 저장하도록 수정했다. 대기 중 계정이 바뀌면 이전 요청을 보내지 않는다. `e2e/app-core-flows.spec.ts`에서 모의 권한 거부 후 포커스 복귀, 간격 변경 직후 뒤로 가기, 설정 저장 후 새로고침을 Playwright로 검증했다. 두 테스트가 통과했으며 실기기 푸시 수신은 확인하지 않았다.

## iOS 시작 아이콘 위치와 다운로드 표시

사용자는 정적 실행 화면에서 아이콘이 움직이지 않고 실제 전송량만 보이도록 요청했다. AI가 기존 생성 프로젝트를 확인한 결과 Expo 설정과 별도로 구형 전체 화면 `SplashScreenLegacy` 스토리보드가 남아 있었고, React Native는 실행 단계에 22·46·78·100%를 할당했다.

- `apps/mobile/scripts/sync-brand-assets.js`가 DEV·PROD 프로젝트 이름 동기화 후 같은 벡터에서 만든 1x·2x·3x 에셋과 중앙 제약을 적용한다. `app/index.tsx`는 WebView의 안전 영역 바깥에 실행 오버레이를 두고 이미지 로드 후 정적 화면을 해제한다.
- `apps/mobile/src/features/webui/webUiVersionWorker.ts`의 ZIP 요청은 기존 제한 시간을 지키며 XHR 전송량을 전달한다. `launchPresentation.ts`는 전체 크기가 불명확하면 퍼센트를 만들지 않는다. ZIP 구조 확인은 암호학적 서명 검증을 의미하지 않는다.
- QA가 iPhone 16 Pro 시뮬레이터의 격리 앱에서 스토리보드와 RN의 심볼 영역이 모두 540×540px, 좌상단 (333, 1041)인 것을 확인했다. 로컬 서버의 380,321바이트 ZIP에서 전체 길이 제공 여부에 따른 표시, 손상 파일과 접속 실패 시 기존 파일 유지, 재호출 후 설치 및 WebView 로드를 확인했다. 운영 서버·실기기 검증은 포함하지 않았다.

## 세션이 없는 기존 계정에서 동시 로그인 시 세션 두 개가 남는 문제

Google·Apple 로그인으로 전환하는 과정에서 AI 보안 리뷰가 기존 세션 교체 로직의 경쟁 조건을 발견했다. 별도 MongoDB 복제본에서 같은 계정에 서로 다른 인증 요청을 동시에 보내자 두 요청 모두 삭제할 세션을 찾지 못하고 각각 새 세션을 만들었다. 프로필도 바뀌지 않으면 두 트랜잭션이 같은 문서에 쓰지 않아 충돌이 발생하지 않았다.

`apps/api/src/modules/auth/auth.route.ts`에서 기존 사용자 문서의 `thoughtWriteFence`를 로그인 트랜잭션마다 갱신해 동시 쓰기 충돌이 드러나게 했다. Prisma가 쓰기 충돌로 롤백한 경우에만 계정과 세션 저장을 최대 두 번 재시도한다. Google nonce 검증과 소비는 이 범위 밖에서 한 번만 수행한다.

AI가 같은 조건으로 재검증해 세션 한 개만 남는 것을 확인했다. 임시 MongoDB를 사용한 인증 테스트 8건을 통과했다. 실제 공급자 계정은 사용하지 않았다.

## Metro를 로컬로 바꾼 뒤에도 Google 로그인이 DEV API로 연결됨

사용자가 로컬 실행 후에도 로그인 실패를 보고했다. AI가 확인한 결과, 새 Metro의 매니페스트에는 localIosSimulator가 켜져 있었지만 먼저 실행된 iOS 개발 앱의 Expo 설정에서는 꺼져 있었다. 앱의 resolveHybridApiOrigin()은 DEV 주소를 반환했고 해당 서버의 GET /auth/google/challenge는 404였다. 로컬 API만 직접 확인하면 이 차이를 놓친다.

앱 데이터는 유지하고 Expo 개발 클라이언트에서 로컬 Metro URL을 다시 열어 설정을 갱신했다. iPhone 12 Pro Max 시뮬레이터에서 apps/mobile/src/features/webview/nativeWebViewNavigation.ts의 반환값이 http://127.0.0.1:4000으로 바뀌었다. apps/mobile/src/features/auth/googleLogin.ts에서 실제 로컬 준비 요청 후 인증 창 호출 단계에 도달했다. 창 호출은 취소 응답으로 대체했으며 계정 인증과 세션 발급은 검증하지 않았다.

## 나중에에서 옮긴 항목과 원래 Flow의 실행 취소 범위

개발 중 한 원문에서 할 일을 생성하고 다른 구절을 나중에 보관한 뒤, 그 구절도 날짜에 배치했다. 이때 최초 변환을 다시 조회하면 두 건을 생성했다고 표시하지만 실행 취소는 처음 한 건에만 적용됐다. 같은 날짜에 원래 제목과 AI 제안으로 각각 이동을 요청하면 서로 다른 선택을 동일 요청으로 처리하는 문제도 있었다.

`apps/api/src/modules/thought/thought.repository.ts`에서 변환 복구와 원문 조회를 구분했다. 이후 이동한 항목은 원문 조회에만 합산한다. `later-plan.ts`는 날짜와 AI 제안 선택 여부가 모두 같은 경우만 이전 성공 결과를 반환한다. 격리 MongoDB에서 두 문제를 재현한 후 수정했고, 동일 요청 재전송과 서로 다른 선택, 원문 조회, 최초 변환 취소 후 이동 항목 유지 테스트가 통과했다.

## 활동 기록에서 원문을 열고 돌아올 때 월과 스크롤 복원

사용자가 요청한 상세 복귀 동작을 검토하던 중, 코드 리뷰에서 원문까지 열면 월 목록의 로컬 상태가 사라질 수 있음을 확인했다. `apps/web-ui/src/hooks/useOverlayRouteNavigation.ts`는 최근 두 화면만 렌더링하므로 상세에서 바로 돌아올 때와 달리 원문을 거치면 월 목록이 다시 마운트된다.

에이전트는 기존 스택 크기를 유지하고 `apps/web-ui/src/features/daylo/DayloActivityPage.tsx`와 `ActivityMonth.tsx`에서 상세 경로의 날짜와 히스토리 항목의 스크롤 값을 이용해 목록을 복원했다. 수정 전 기기 재현은 하지 않았다. 수정 후 `e2e/daylo-renewal.spec.ts`의 Month Log 테스트에서 지난달 마지막 행으로 스크롤한 뒤 상세와 원문을 거쳐 돌아왔을 때 월과 스크롤 값이 유지됨을 Chromium에서 확인했다.

## Thinking Space의 iOS 키보드와 정리 버튼

- 사용자가 개발 앱에서 키보드가 정리 버튼을 가린다고 보고했다. AI가 Playwright에서 웹 가시 높이가 그대로인 경우를 모의하자 390×844 화면에서 키보드 시작점은 484px인데 버튼 하단은 826px에 남았다. 실제 기기에서 가시 높이가 갱신되지 않았는지는 미확인이다.
- `apps/mobile/src/features/bridge/useWebViewKeyboardInset.ts`에서 iOS 키보드와 WebView 하단이 겹치는 높이를 전달한다. `apps/web-ui/src/features/thinking-space/ThinkingSheet.tsx`는 웹과 네이티브가 보고한 가시 높이 중 작은 값을 적용해 같은 높이를 두 번 빼지 않는다.
- AI가 모의 키보드로 웹 단독, 네이티브 단독, 두 신호 동시 도착과 닫힘을 확인했다. Playwright 2건 통과. 실제 기기 한글 입력과 회전은 별도 확인이 필요하다.
- TestFlight에서 짧은 입력 중에도 버튼이 가려진다는 사용자 캡처를 바탕으로 402×812 웹 영역에서 459px 아래를 가리고 가시 높이가 602px로 일부만 줄어드는 조건을 모의했다. 기존 버튼 하단은 592px이었다. 해당 기기의 실제 높이 이벤트 값은 확인하지 못했다.
- `apps/web-ui/src/hooks/useSheetViewport.ts`에서 터치 휴대폰의 생각 입력란에 포커스가 유지되면 입력 전 화면 높이로 가시 영역의 상한을 정한다. 더 작은 실측 영역을 우선하고 하단을 두 번 빼지 않는다. 작은 화면에서는 입력란 최소 높이와 안내 간격을 줄였다. 키보드를 쓰지 않는 터치 기기에서도 입력 중 여백이 생길 수 있다.
- Chromium에서 높이 미수신·부분 수신·작은 화면·중복 신호·닫힘 5건 통과. [iOS 18.6 시뮬레이터 테스트 호스트](thinking-keyboard-ios.png)에서 한글 키보드로 여행가기를 입력하고 정리하기를 한 번 눌러 모의 저장 실패와 초안 유지를 확인했다. TestFlight 실기기 재검증은 남아 있다.

## 하위 체크리스트 적용 응답을 잃은 뒤 저장 여부 확인

- 사용자는 중복 요청을 방지하고 실패 후 다시 시도할 수 있도록 요청했다. 독립 코드 리뷰에서 적용과 자동 재시도의 응답이 모두 유실되면 날짜 재조회가 오히려 재확인을 막을 수 있음을 발견했다. 운영 장애로 확인한 사례는 아니다.
- 서버가 이미 저장한 행을 새 제안과 비교하면 중복으로 판단한다. 재조회한 revision으로 요청을 새로 만들면 이전 쓰기의 성공 여부도 확인할 수 없다.
- Web 담당이 `apps/web-ui/src/features/daylo/useBreakdownDraft.ts`에서 응답이 불확실할 때 편집을 잠그고 원래 요청 ID와 revision으로 ‘저장 확인’을 실행하도록 했다. `apps/api/src/modules/breakdown/breakdown.service.ts`는 동일 요청의 성공 기록을 날짜 충돌 검사보다 먼저 확인하고 최신 날짜를 반환한다.
- `BreakdownSheet.test.tsx`에서 504 두 번과 저장된 행·변경된 revision의 재조회를 모의했다. 세 번째 요청이 첫 요청과 같고 성공 처리가 한 번 실행되는 것을 확인했다. 실기기 통신 단절은 재현하지 않았다.

## 페이지 실행 저장 직후 재조회 실패

개발 에이전트가 실행 시작·종료 저장 성공 후 후속 조회만 503으로 응답하도록 재현했다. 재조회에 의존하면 저장 전 화면이 남을 수 있었다. Web의 `apps/web-ui/src/features/daylo/useDayloExecution.ts`에서 이전 조회를 취소하고 계정과 버전을 확인해 저장 응답을 먼저 반영한다. 종료 대상과 일치하는 타이머만 해제한다. 같은 경로의 `useDayloExecution.test.tsx`에서 시작·종료 후 조회 실패 사례가 통과했다.

## 시간만 남은 날의 회고가 저장 직후 변경됨으로 표시됨

개발 에이전트가 격리 DB에서 과거 생각을 포함해 시간 요약을 저장하고 다시 조회해 재현했다. 빈 추천을 항상 배열로 저장해 조회 시 과거 생각 포함 여부가 달라지고 같은 기록의 해시가 달라졌다. `apps/api/src/modules/recap/recap.service.ts`에서 포함 여부에 따라 기존 객체·배열 형식을 구분했다. `recap.integration.test.ts`에서 추가 AI 호출 없이 같은 회고가 재사용됨을 확인했고 API 전체 289건이 통과했다.

## Flow의 확장 Dynamic Island에서 원형 버튼 하단이 잘리는 현상

미리보기 앱에서 카드가 모두 보였지만 독립된 시스템 영역에는 높이 제한이 있었다. 개발 에이전트가 iPhone 16 Pro iOS 18.6 시뮬레이터에서 XCUITest로 앱을 홈으로 보내고 Dynamic Island를 길게 눌러 [잘림](live-activity/detail/clipped.png)을 확인했다. 페이지 아이콘과 수치부터 세 버튼까지 전부 하단 영역을 사용하고 있었다.

`apps/mobile/targets/focus-live-activity/FocusLiveActivityWidget.swift`에서 아이콘과 진행 수를 카메라 양옆의 leading·trailing 영역으로 옮겼다. 버튼의 순서와 크기, 제목 공개 조건은 유지했다. 재빌드한 확장을 같은 조건에서 열어 [세 버튼 전체가 표시되는 결과](live-activity/detail/system-flow-expanded-preview.png)를 확인했다. 실제 iPhone에서는 미검증이다.

### 홈 위젯 조회 실패 후 이전 체크가 다시 나타나는 문제

공개 설정 변경이나 복귀 시 TanStack Query는 재조회 중에도 이전 성공 데이터를 유지한다. 독립 QA와 보안 검토에서 이 캐시와 Native의 실패 시 저장본 반환이 겹치면 확인되지 않은 항목이 다시 표시될 수 있음을 확인했다.

- Web의 `features/daylo/useHomeWidget.ts`는 재조회 중·실패·중단 시 설정만 보내고 성공 후 같은 일지도 다시 보낸다. Mobile의 `_shared/FocusLiveActivityControl.swift`는 실패 시 기존 버전을 보존해 늦은 응답을 거부하고 표시와 체크를 차단한다. 같은 버전의 Web 데이터가 오면 WidgetKit 재조회를 요청한다.
- 웹 회귀 테스트와 임시 Swift 저장소에서 각각 캐시 전달과 실패 후 차단을 검증했다. 실제 기기에서 OS가 이미 그린 화면을 교체하는 시점은 미검증이다.

### 활동 상세에서 완료 수만 바뀌고 회고 변경 안내가 누락됨

위젯 또는 Flow 완료를 활동 상세 화면에서 받았을 때 완료 수와 집중 시간은 바뀌었지만 저장된 회고는 이전 상태로 남았다. 개발 에이전트가 모의 브리지로 두 경로를 재현했다. 기존 조회 키는 계정과 날짜만 구분해 같은 화면에서 일지 버전이 바뀌어도 회고를 다시 읽지 않았다.

`apps/web-ui/src/features/daylo/ActivityDay.tsx`에서 받은 일지 버전을 `useActivityDetail.ts`의 저장 회고 조회 키에 포함했다. AI 재생성은 사용자의 명시적 요청으로 유지한다. `daylo-renewal.spec.ts`에서 중복 위젯·Flow 이벤트와 별도 완료 이벤트 없는 복귀까지 변경 안내와 다시 생성 버튼을 확인했다. 세 경우 모두 자동 생성 요청은 없었다.

### 동일한 Flow 완료 요청이 겹칠 때 간헐적인 충돌 응답

격리 MongoDB에서 `execution.integration.test.ts`의 동시 완료 테스트가 한 차례 CONFLICT로 실패했다. 재실행에서는 통과했다. 선행 쓰기가 끝나기 전에 재시도 횟수를 소진할 수 있지만 실패 당시 원인을 확정하지는 못했다.

`apps/api/src/modules/execution/execution.service.ts`에서 기존에 재시도하던 쓰기 충돌에 한해 트랜잭션 밖에서 10·20·40ms 기다리도록 했다. 횟수, 인증, 일지 버전 및 요청 식별자 검사는 유지했다. 변경 후 별도 격리 DB 두 곳에서 전체 API 테스트가 각각 299건 통과했다.
