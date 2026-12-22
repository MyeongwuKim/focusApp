# Daylo 리뉴얼 작업 추적

Phase 2 사용자 승인 완료. 기준: PRD, DESIGN_SYSTEM, ARCHITECTURE, AGENTS.md. 기술 의존성에 따른 업무 배분 및 실제 검증 상태를 기록한다. 운영 데이터 변경·배포는 별도 승인 대상이다.

| ID | 담당 | 목적·완료 기준 | 선행 작업 | 상태 |
| --- | --- | --- | --- | --- |
| B1 | Backend | DailyLog 가산 모델, legacy UUID/필드·동시성 보호, AC-10 | 승인된 기술 설계 | 구현·격리 DB 검증 완료 |
| B2 | Backend | 페이지 API·직접 추가/편집/정렬·완료 이벤트, AC-01/06/09 | B1 | 구현·API 검증 완료 |
| B3 | Tech Lead/Backend | 원본·실제 AI 구조화 추출·다중 날짜 원자 저장·멱등/취소/undo·보관함, AC-03~05/08 | B1 API 계약 | 구현·모의/격리 DB·승인된 실제 AI 예시 검증 완료 |
| W1 | Frontend | Home/Pop/Flip·캘린더·일일/페이지 진행, 직접 작성·집중 제어, AC-01/02/06/07 | B1/B2 API 계약 | 구현·브라우저 검증 완료 |
| W2 | Frontend | 활동 기록·설정, 구 Native/알림·서버 캐시 호환, AC-09/11 | B1/B2 API 계약 | 구현·브라우저 회귀 완료 |
| W3 | Frontend | Thinking Space·Flow의 실제 행 연결·생각 보관함, AC-03/04/05/08/12 | B3, W1 화면 계약 | 구현·브라우저 E2E 완료 |
| N1 | Mobile | 선택적 햅틱, 기존 Swift/bridge 계약·Native 시각 방향, AC-11/12 | 기존 Native | 구현·번들 동기화·타입/Swift/bridge 검사 완료, 기기 회귀 미검증 |
| V1 | QA | AC 및 공개 인터페이스, 테스트 환경·기기에서 회귀 검증 | 해당 구현 | 독립 Chromium 26 및 추가 모달·캘린더/제스처 검증 통과, 실제 iOS 기기 미검증 |
| V2 | Reviewer | 실제 diff 및 회귀 위험 검토 | 해당 구현 | 독립 API/Native 및 Web 리뷰·주요 지적 수정 및 재검증 완료 |
| V3 | Security | 입력·인증·개인정보·동시성·계정 삭제의 방어적 검토 | B1/B3/W3 | 독립 재검토 통과(구현 범위), 출시 게이트 유지 |

현 세션에서는 custom agent type 선택 도구가 없으므로 실제 서브에이전트에게 지정 역할 파일 지침과 수행 범위를 전달했다. 동일 파일의 동시 수정을 피하고, 필요한 role만 순차 또는 병렬 호출한다. 검증은 명세의 public API/service, UI 사용자 흐름, Native bridge 계약을 기준으로 한다.

## 수행한 검증과 출시 게이트

- API: Prisma Client 생성, TypeScript build, 최종 Vitest 77개 통과. 별도 localhost 전용 replica set 통합 10개 통과(일반 Vitest에서는 해당 env가 없어 skip). 기존 flat API/legacy migration/동시성·계정 및 생성 한도까지 검증. 실제 provider 합성 예시 6개 실행 항목과 날짜/원문 구간 검증 통과.
- Web: production build, 최종 Vitest 73개 통과(최종 리뷰의 취소·화면 이탈 경합 회귀 추가 포함), 전체 lint 0 errors/52 warnings 및 마지막 변경 관련 lint 통과. QA 독립 전체 Chromium E2E 26개 통과(Thinking 6, renewal 4, auth 3, core 13), 달력 정착 추가 확인 및 메인 추가 DOM 터치/버튼 스와이프 E2E 2개 통과. 390×844, 1440×900, 320×700 화면에서 신규 UI 로컬 글꼴 실제 로드 및 외부 요청·미처리 GraphQL·JS 오류 없음 확인. 스크린샷: `output/daylo-renewal-qa/final-font/`.
- Native: `node --import tsx --test ../mobile/tests/hapticBridgeHandlers.test.mjs ../mobile/tests/versionBridgeHandlers.test.mjs`(apps/api cwd) 5개 통과, Mobile TypeScript 검사, iPhoneOS SDK 기반 Live Activity widget·공유 코드·React Native module Swift 타입 검사. 관련 lint 0 errors/1 warning. `pnpm web:sync-mobile`로 19개 파일의 최신 내장 번들 생성. 실제 앱 설치·iPhone 잠금화면/Dynamic Island·실제 알림 발송/탭 검증은 미실시.
- 운영 출시 전: 테스트 DB와 별개인 운영 replica set·신규 index/스키마 적용 및 백업, 구 API writer drain 및 구·신 클라이언트 조합, 제공사 개인정보/보관 정책 및 비용 한도, R2 digest·마지막 정상 번들 복구, 실제 iOS 사용성 및 Live Activity 회귀를 확인하고 승인 후 배포한다. 운영 DB, 기존 사용자 데이터 및 운영 배포는 건드리지 않았다.

## 기술 사례

[트러블슈팅 기록](TROUBLESHOOTING.md): 기존 날짜 배열 동시 변경, 실제 AI 원문 위치 검증 오류, Native·Web의 늦은 응답 캐시 불일치.

## 홈 디자인 후속 리뷰

- 디자인 담당자가 제공 시안과 기존 화면을 비교한 후 홈·Flip·Pop·날짜 시트를 조정했다. iPhone 12 Pro Max 시뮬레이터의 격리된 WKWebView에서 실제 웹 빌드와 합성 데이터로 3회 검토했다. 앞장의 진행 막대 침범, 다음 번호 잘림, 미확인 수치, 종이 배경이 남은 메뉴를 수정했다.
- 최종 캡처 10종과 390px 브라우저 전후 비교는 로컬 `output/daylo-renewal-qa/home-comparison.html`에 보관했다. Chromium 관련 21건, 웹 단위 테스트 73건, 변경 범위 lint와 웹 빌드를 통과했다. 실제 Daylo 개발 앱은 재실행해 내장 웹 번들을 대조했다. 시뮬레이터 캡처에서는 메뉴를 열 때 WebView 위의 안전 영역이 원래 배경색으로 남는다. 실기기·운영 API·Live Activity 검증은 이 디자인 검토에 포함하지 않았다.

## 실행 경험 확장 계획 · Phase 1~3 로컬 검증

기존 리뉴얼 Phase 2 이력과 구분한다. P0 제품, UX0 디자인, A0 아키텍처, S0 보안의 정적 검토를 반영한 초안이다. 상위 직접 완료와 기존 디자인을 유지하는 1~3단계를 구현하고 로컬 검증했다. 4~5단계는 미착수다. [EX 기준](PRD.md) · [동선](DESIGN_SYSTEM.md) · [기술 영향](ARCHITECTURE.md)

| 단계 | 담당과 선행 조건 | 구현 순서 및 통과 기준 |
| --- | --- | --- |
| 1 · EX-01~03 | Backend → Frontend, 상위 완료 정책 및 UX 승인 후 | 저장 호환·이월·취소 보호 → 추출 추천 → 사용자 요청·편집 적용 → 하위 체크. 기존 날짜·시간·원문 계약, 요청 유실·취소·역순 응답·빈 결과·재생성·중복 적용, 부모 집계·페이지 자동 전환, 양일 복원과 구 writer 보존 확인 |
| 2 · EX-04~05 | Backend + Frontend, 1의 집계 확정 후 | 집중 종료·세션 기록과 서버 전이 → 페이지 메뉴와 복귀. 날짜·페이지 변경, 자정, 전부 건너뛰기, 외부 완료·삭제, 집중·휴식 전환과 재시작, 같은 요청 동시 도착, 타이머·알림 회귀 확인 |
| 3 · EX-04~06 | Mobile + Backend + Frontend, 2의 전이 API 후 | 인증 저장소·ACK 보관 보강 → 기존 집중과 페이지 실행 Live Activity·Dynamic Island. 백그라운드·종료·재시작, 연속 조작, 응답 유실, ACK 전 종료·재전달, 낮은 revision, 계정 전환과 구 Native 조합 확인 |
| 4 · EX-06 | Mobile + Frontend, 3의 동기화 검증 후 | 작은·중간 위젯 → 날짜·페이지 링크와 직접 완료. 잠금·제목 비공개·오프라인·자정·삭제된 대상, 앱과 위젯 동시 체크, Live Activity와 복귀 후 결과 대조 |
| 5 · EX-02~06 | Backend + Frontend + Mobile, 1~4 연동 후 | 기존 활동·회고·다음 날 추천 통합 검증. 완료·재개·이월과 취소 전후 일/월/페이지, 확정 집중·휴식·기존 기록 대조. 체크·실행·복귀에 따른 추가 AI 호출 0건 확인 |

- 1단계 판정 회귀 자료는 사용자 예시 11개를 사용한다. 밥 먹기·잠자기·빨래하기·엄마에게 전화하기·책 30페이지 읽기·로그인 버튼 수정하기는 false, 포트폴리오 만들기·이직 준비하기·여행 준비하기·집 전체 대청소하기·앱 리뉴얼하기는 true다. 모의 계약 테스트와 승인된 실제 모델 판정을 구분한다.
- 단계마다 관련 API/Web 단위·통합, 타입·lint, 영향 E2E와 독립 QA·코드 리뷰를 진행한다. API·AI·인증·공유 저장소 변경은 보안 검토 후 중요 지적을 수정·재검증한다. 실제 동시성·롤백은 지정 테스트 replica set에서만 판정한다.
- 기기 검증은 앱·확장 빌드, iOS 버전과 Web 번들 조합별로 기록한다. 15.1 앱 대체 경로, 16.1 표시·링크, 17 이상 직접 조작을 구분한다. 시뮬레이터·브라우저 결과로 실기기 통과를 대신하지 않는다. 운영 DB 변경·배포와 유료 AI 실호출은 별도 승인 범위다.

### Phase 1 구현 및 확인 범위

- Backend와 Frontend가 기존 추출 추천, 제목 단독 제안, 검토·추가, 하위 체크를 구현했다. QA가 취소 후 늦은 응답과 상위 완료·재개를 독립 검증했다. 리뷰에서 확인한 저장 응답 유실·대기 제한·포커스 복귀와 보안 검토의 제목 길이·제안 만료를 반영하고 재검토했다.
- 관련 API 테스트 124건, 로컬 격리 MongoDB의 세분화·생각 저장 통합 25건, Web 단위 테스트 116건을 통과했다. Prisma 생성, GraphQL 코드 생성, API·Web 빌드 성공. Web lint는 오류 없이 경고 36건, Web 빌드에는 청크 크기 경고가 있다.
- Playwright Chromium에서 테스트 데이터로 작은 화면 320×640, 390×844, 데스크톱 1440×900과 다크 프리셋을 확인했다. 개발 서버 재탐색 중 두 시나리오에서 각각 시간 초과가 있었고 최종 관련 10건을 한 번에 재실행해 모두 통과했다.
- 유료 모델의 실제 추천 품질과 iOS 실기기 WebView는 미검증이다. API 선배포와 만료 인덱스 검증 등 [출시 전 조건](ARCHITECTURE.md)을 확인하기 전 운영 배포하지 않는다.
- 격리 DB 전체 병렬 실행에서 회고 통합 테스트 한 건에 MongoDB 잠금 시간 초과가 발생했다. 파일 간 병렬 실행만 끈 `pnpm -C apps/api test --no-file-parallelism`으로 재검증해 28개 파일 278건을 모두 통과했다. 병렬 실행의 잠금 원인은 확정하지 않았다.

### Phase 2 구현 및 확인 범위

- EX-04~05에 따라 기존 페이지 번호 메뉴에서 실행·복귀·종료하고 현재 행에서 건너뛴다. 개별 집중 종료 후 원래 페이지 실행은 사용자가 재개한다. 종료한 집중 시간은 시작일의 일별 누계로 보존한다.
- 독립 QA에서 전날 집중·일시정지와 다른 페이지 복귀를 확인했다. 코드 리뷰에서 발견한 자정 이후 종료 메뉴 누락과 회고 재사용 오류를 수정하고 재검증했다. 보안 검토에서 차단 사항은 없었다.
- 격리 MongoDB replica set에서 파일 병렬 실행을 끈 API 테스트 289건, Web 단위 123건, Chromium 관련 E2E 19건 통과. Prisma·GraphQL 생성과 API·Web 빌드 성공. Web lint 경고 36건과 빌드 청크 크기 경고가 남았다.
- 320·390·1440px와 다크 프리셋을 확인했다. 기존 Live Activity 복귀는 모의 메시지로 확인했다. iOS 시뮬레이터·실기기, 실제 알림과 유료 AI는 미검증이다. 운영 배포 전 API와 인덱스를 먼저 준비한다.

### Phase 3 구현 및 확인 범위

- EX-04~06a에 따라 Flow와 Focus의 공개 설정, 원래 날짜로 복귀, 서버 직접 조작과 ACK 보관을 연동했다. 사용자 요청에 따라 첫 실행 선택과 설정 변경을 추가했다. 앱 로그인은 유지하고 환경별 공유 Keychain에 확장용 사본만 둔다.
- 독립 QA에서 실행 버전과 날짜 revision이 낮은 응답을 재현해 수정했다. 독립 코드 리뷰에서 집중 응답 유실, 잘못된 타이머 복원, 완료 후 알림 잔존과 ACK 정체를 지적해 보완했다. 보안 검토의 이전 계정 표시, 인증 만료, 문서 검증 및 공개 설정 실패 대응까지 재검토했다.
- Web 단위 136건, Chromium 모의 E2E 14건, Mobile Node 테스트 27건을 통과했다. TypeScript와 Web 빌드 성공. Web lint 경고 36건, Mobile lint 경고 1건과 Web 청크 크기 경고가 있다. Node의 TS 모듈 해석과 data URL 모의 저장소가 달라 브리지 등 20건은 tsx, 웹 번들 워커 7건은 기본 Node로 분리 실행했다.
- Xcode 26.1에서 서명과 JS 번들 생성을 생략한 시뮬레이터용 Debug 앱·확장 빌드를 확인했다. iPhone 16 Pro iOS 18.6 시뮬레이터의 임시 테스트 앱에서 SwiftUI 구성요소와 시스템 축소 Island를 확인했다. Swift 하니스로 ACK 재시작·중복·순서, 제목 제거·복귀 링크, 대상 알림 필터를 확인했다.
- 실제 서명·기기별 Keychain, 잠금 해제, 강제 종료 중 Intent와 통신 단절, 실제 알림, 시스템 잠금화면·확장 Island·StandBy 및 OS 전환 효과는 미검증이다. 운영 배포 전 기기에서 확인한다.
- 시안 보완 후 Designer가 [SwiftUI 전후 비교](DESIGN_SYSTEM.md)에서 진행률, 원형 완료, 시간 중심 배치 및 공개 범위를 확인했다. Reviewer가 직접 조작과 복귀 계약을 재검토했다. iPhoneOS SDK로 앱 모듈과 확장을 타입 검사하고, 시뮬레이터용 앱과 확장을 다시 빌드했다.
- 최종 디테일 검증에서 Live Activity의 완료 구간도 각각 분리했다. 독립 리뷰로 기존 조작과 개인정보 계약을 확인했다. QA가 Swift 계산 23,464개와 제목 공개 조건 12개, 라이트·다크별 SwiftUI 미리보기 6종씩을 확인했다. 기존 미리보기는 일시정지와 제목 숨김을 동시에 지정해 조건별 비교가 어려웠다. 공개 여부와 타이머 상태를 분리해 같은 조건에서 [전후를 비교했다](DESIGN_SYSTEM.md). 관련 Web 단위 19건, Mobile 브리지 등 8건, Chromium E2E 9건과 Xcode 시뮬레이터용 빌드가 통과했다. Mobile lint 경고 1건이 남았다.
- 후속 XCUITest에서 실제 알림센터 카드와 시스템 Dynamic Island 축소·확장을 확인했다. 확장 영역의 버튼 잘림은 [헤더 분리 후 재검증](TROUBLESHOOTING.md)했다. 잠금 자체, 충전 중 StandBy, 실기기 인증과 실제 상태 전환 애니메이션은 미검증이다.

### Phase 4 홈 위젯 · 구현 및 검증

Designer와 Architect 검토 후 iPhone 16 Pro 시뮬레이터에서 [SwiftUI 시안](daylo-widget-study.png)을 확인했다. 사용자가 작은 위젯의 큰 완료 수와 중간 위젯 체크리스트를 승인했다. 조건부 완료 API, 별도 공개 설정, 공유 요약과 App Intent를 구현했다. API를 먼저 배포해야 한다.

- iPhone 16 Pro · iOS 18.6 시뮬레이터에 실제 WidgetKit 확장 소스와 테스트 호스트를 설치했다. 로컬 모의 GraphQL로 [체크 전](home-widget/before.png) → [체크 후](home-widget/after.png) → [Daylo 웹 화면 재조회](home-widget/app.png)에서 3/5와 다음 행 보충을 확인했다. [작은 위젯](home-widget/small.png), [숨김](home-widget/hidden.png), [빈 날](home-widget/empty.png), [전체 완료](home-widget/complete.png)도 확인했다.
- 독립 리뷰·QA·보안 검토 후 시간대, 이동한 행의 링크, 실패 후 캐시 차단을 보완했다. 격리 API 테스트와 브라우저 ACK 재전달 검증은 별도로 수행했다. 정식 호스트와 실제 API를 연결한 실기기 흐름, 잠금·종료·자정 전환 및 OS 갱신 지연은 출시 전 확인한다.

### Phase 5 활동 기록과 하루 회고 통합 검증

- 격리 MongoDB와 모의 AI로 하위 체크 후 회고 재사용, Flow 완료 재전달, 집중과 휴식, 위젯 완료를 연결했다. 상위 2건 완료와 페이지 완료 1회, 확정 집중 30초와 휴식 10초를 확인했다. 직접 이월 시 하위 순서·시각 보존과 회고 추천 추가·취소는 기존 통합 테스트를 재사용했다.
- 열린 활동 상세에서 일지 버전별로 저장된 회고를 재조회하도록 수정했다. 모의 GraphQL과 브리지 기반 Chromium에서 위젯·Flow 완료와 이벤트 없는 복귀, 이월·추천 취소 등 7건이 통과했다. 자동 AI 생성은 없었다. 실제 외부 AI 호출과 실기기 연동은 검증 범위에서 제외했다.
- 동시 완료 시 쓰기 충돌 재시도 간격을 조정했다. 수정 후 격리 API 299건, 웹 단위 140건, API·웹 빌드와 독립 QA, 코드·보안 검토를 통과했다. [회고 표시와 동시 완료 검증 기록](TROUBLESHOOTING.md)을 참고한다.

### 개인화 추천 Phase 1 · Thinking Space

- 사용자가 승인한 정리 후 추천을 구현했다. 기록 추천과 작성 의도 추론은 별도 영역으로 구분한다. 페이지 메뉴의 오늘의 추천, 반복 패턴 분석, 피드백 학습은 이번 범위에서 제외한다.
- 독립 코드·보안 검토와 QA 후 날짜별 중복 검사, 검토 취소 시 추천 삭제, 계정 삭제 시 설정 정리를 반영했다. 격리 MongoDB와 모의 추출, 모의 GraphQL을 사용한 Chromium에서 검증했다. 실제 OpenAI 및 실기기 검증과 배포는 수행하지 않았다.
