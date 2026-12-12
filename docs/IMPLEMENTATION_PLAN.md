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
- 운영 출시 전: 테스트 DB와 별개인 운영 replica set·신규 index/스키마 적용 및 백업, 구 API writer drain 및 구·신 클라이언트 조합, 제공사 개인정보/보관 정책 및 비용 한도, R2 digest·마지막 정상 번들 복구, 실제 iOS 사용성 및 Live Activity 회귀를 확인하고 승인 후 플래그·배포 활성화. `DAYLO_RENEWAL_ENABLED`는 운영 기본 비활성이다. 운영 DB, 기존 사용자 데이터 및 운영 배포는 건드리지 않았다.

## 기술 사례

[트러블슈팅 기록](TROUBLESHOOTING.md): 기존 날짜 배열 동시 변경, 실제 AI 원문 위치 검증 오류, Native·Web의 늦은 응답 캐시 불일치.

## 홈 디자인 후속 리뷰

- 디자인 담당자가 제공 시안과 기존 화면을 비교한 후 홈·Flip·Pop·날짜 시트를 조정했다. iPhone 12 Pro Max 시뮬레이터의 격리된 WKWebView에서 실제 웹 빌드와 합성 데이터로 3회 검토했다. 앞장의 진행 막대 침범, 다음 번호 잘림, 미확인 수치, 종이 배경이 남은 메뉴를 수정했다.
- 최종 캡처 10종과 390px 브라우저 전후 비교는 로컬 `output/daylo-renewal-qa/home-comparison.html`에 보관했다. Chromium 관련 21건, 웹 단위 테스트 73건, 변경 범위 lint와 웹 빌드를 통과했다. 실제 Daylo 개발 앱은 재실행해 내장 웹 번들을 대조했다. 시뮬레이터 캡처에서는 메뉴를 열 때 WebView 위의 안전 영역이 원래 배경색으로 남는다. 실기기·운영 API·Live Activity 검증은 이 디자인 검토에 포함하지 않았다.
