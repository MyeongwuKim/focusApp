# Daylo MCP 진행 관리

기준일 2026-12-31 · develop 8b6ef43 · **Phase 0 최종 승인 / Phase 1 실연동 검증 중 / Phase 2 개발 서버 검증 중 / Phase 3 격리 검증 중 / 공개 준비 미완료**

[제품 기획·U1~U10](PRODUCT.md) · [기술 설계](DESIGN.md)

## 1. 운영 규칙

- 상태는 대기 → 진행 → 검증 → 완료 순으로 변경한다. 막힌 조건은 차단 사유와 해제 근거를 기록한다. 작업 체크만으로 단계를 완료하지 않는다.
- 완료에는 해당 단계의 통과 기준, 실제 결과 및 재현 근거, 회귀 검사, 필요한 독립 QA·코드 리뷰·보안 검토, 차단 이슈 해소가 모두 필요하다. 실패 또는 미실행은 통과가 아니다. 증빙은 환경·검증일·커밋·기대값·관찰값·근거 링크·잔여 위험을 남기고 비밀정보는 제외한다.
- Phase 0은 문서·근거·결정 승인으로 평가한다. 실제 인증·Tool·DB 실험은 개발 승인 후 검증한다. 기존 Daylo 개발 승인을 MCP 승인으로 해석하지 않는다.
- 이후 단계의 예상량은 1인 작업일 추정치다. 외부 등록과 심사 대기, 앱 출시 대기, 정책 변경 대응은 제외한다. 단계 전환에는 직전 단계의 완료가 필요하다. 6절에서 승인한 P2·P3 격리 개발은 예외다. 같은 단계의 독립 작업은 외부 설정 대기 중에도 진행한다.

## 2. 단계 현황 및 완료 기준

| 단계 | 상태 | 작업과 선행 조건 | 완료 기준과 검증 |
|---|---|---|---|
| P0 분석·기획 | 완료 | D1~D7 확정, E01~E06 검토 | 세 문서의 범위·확정 경로·외부 의존성 대조 완료. 별도 개발 승인 전 P1 착수 금지 |
| P1 서버·인증 5~9일 | 진행 중 | 개발 승인 후 격리된 dev, 소셜 client, 인가 서버 후보 검증 | 실제 S256·resource·토큰 회전·철회·동일인 검증 성공. D3 무저장 시험으로 카드 허용 여부 기록. U1·U2 인증 구간과 기존 앱 로그인·푸시 회귀 통과 |
| P2 핵심 Tool 4~7일 | 검증 | 사용자 승인으로 P1 잔여 검증과 병행, 테스트 MongoDB와 합성 사용자 | U3~U6, U8 저장 구간, AI 호출 0건, 중복·충돌·부분 실패 롤백 검증 |
| P3 멀티유저·보안 4~7일 | 검증 | 사용자 승인으로 P2 잔여 검증과 병행, 사용자 A/B 및 서로 다른 grant | U7~U9, 교차 접근·세션 혼용·폐기 경합 차단, 로그 비밀 노출 0건, 독립 보안 검토 통과 |
| P4 ChatGPT 검증 4~8일 | 대기 | P3 통과, 허용된 테스트 계정과 개발 연결 | 텍스트 검증 후 카드, U1~U10 한국어·영어, 모바일·데스크톱, iOS 실기기 동기화, 정상 5·부정 3 통과 |
| P5 출시 준비·심사 4~7일 | 대기 | P4 통과, 공개 등록 자격·도메인·자료 준비 | 운영 승인 후 배포 및 운영 합성 계정 점검, 별도 제출 승인 후 심사, 심사 승인과 게시 승인 후 실제 검색·연결·저장 확인 |
| P6 운영·확장 | 대기 | 공개 후 운영 책임자와 지표 기준 확정 | 장애 대응 훈련, 승인된 이전 스키마 호환, 정기 통계 검토. 확장은 별도 승인과 회귀 근거로 건별 종료 |

### 세부 체크리스트

**P0**
- [x] E01 기존 인증·저장·동시성·AI·배포 코드 검토
- [x] E02 공식 문서 기준과 자체 제안을 구분하고 합의된 제품 범위 문서화
- [x] D5 심사 전용 계정 정책 합의 및 E05 공식 문서 대조
- [x] D1~D7 사용자 결정 반영, 외부 확인 계획과 미검증 항목 분리
- [x] 문서 검토 종료. Phase 1 개발 승인은 6절에서 별도로 기록

**P1**
- [x] E07b 로컬 후보 검증. oidc-provider 9.16.4(MIT), Node 24, Fastify 5, MongoDB 공유 저장소 사용
- [x] E07b 모의 client로 [첫 연결 계약](DESIGN.md)의 discovery·iss·callback·resource 검증, 잘못된 verifier와 code 재사용 차단, 서버 교체·동시 refresh·철회 시험
- [ ] Google·Apple 앱→웹 및 웹→앱 같은 사용자 확인, 동일 이메일 충돌과 비공개 이메일 검증
- [x] E16 Apple로 ChatGPT 재연결 후 iPhone 테스트 앱 기존 로그인 유지
- [ ] 브라우저 신규 가입·동의 분리, 토큰 수명주기, Google 앱 세션과 푸시 불변 검증
- [x] E07c 로컬 HTTPS에서 MCP Inspector의 합성 Tool 조회와 호출 확인
- [x] 실제 ChatGPT 웹에서 사용자 정의 OAuth 클라이언트 연결과 샘플 카드 표시·선택 검토·무저장 최종 확인 성공
- [x] E14 로컬 격리 데모 계정으로 새 브라우저에서 인증·동의·재접속 확인. 실제 심사용 계정과 제출 환경 검증은 별도

**P2**
- [x] 격리 DB에서 날짜·미완료·페이지·시간대 필터와 미생성 반복 건 제외, 조회 후 일지·생성 이력 불변 검증
- [x] 격리 웹 · 메모만, 할 일만, 명시적 동시 저장, 최종 선택과 취소·만료 검증
- [x] 격리 웹 POST 10회 병렬 재시도, 응답 재요청, 잘못된 요청 키와 이전 확인값 거부 검증. 11분 후 동일 확정은 영수증만 반환하고 미확정 건은 만료, 철회 후 영수증 접근과 24시간 후 재저장 금지
- [ ] 카드 확정은 D3 안전성 충족 후 동일 조건으로 재검증한다. 현재 실제 카드 쓰기는 비활성이다.
- [x] 격리 MongoDB · 같은 제목·다른 시각 두 건의 선택 수와 저장 UUID 대조, 날짜별 충돌, 여러 날짜 중 한 건 실패, 알림 재계산 및 원문 quota 검증
- [x] 격리 테스트에서 앱 AI mock과 MCP 동시 저장, 준비·확정·거절·재시도 시 MCP fetch 0건, AI 시도·사용량·작업 상태 증가 없음
- [ ] 실제 개발 환경의 간접 호출 및 백그라운드 작업·네트워크 송신 차단 검증

**P3**
- [x] 격리 환경에서 다른 사용자·다른 client·잘못된 audience·권한 부족·연결 해제 경쟁 검증
- [ ] 설정과 웹에서 해제·재연결·탈퇴, Apple 철회 실패와 재시도 검증. ChatGPT 삭제 통지 유무, 직접 해제와 90일 절대 만료 검증
- [ ] 앱 복귀·날짜·보관함 갱신, 초안·오프라인 대기·집중 타이머 보존 검증
- [ ] 속도 제한·과대 입력·로그 삭제·취소된 ingress 요청과 저장 결과 확인
- [x] 독립 보안 검토와 발견 항목 수정·재검증. 웹 탈퇴 비활성 및 별도 배포 조건 유지

**P4**
- [ ] 텍스트로 후보를 먼저 검증하고 모델 단독 저장·자동 렌더·승인 거절·복원 시 저장이 0건인지 시험
- [ ] 카드 선택·최종 요약·대화 내 등록·취소·플랫폼 승인 설정별 차이·키보드 접근성·모션 감소·작은 화면·웹 대체 경로 검증
- [ ] 합성 데이터로 정상·부정 사례와 언어별 날짜·시간대·새 대화 재시도 시험
- [ ] 앱 미설치 사용자와 기존 로그인 사용자 모두 실제 ChatGPT에서 처음부터 끝까지 검증

**P5 및 P6**
- [ ] 아래 출시 목록과 승인 기록 충족
- [ ] 운영 비상 중지 및 복구 훈련, 경보 수신과 최소 로그 확인
- [ ] 승인된 Tool 정의, 패키지 버전, 배포 revision, 검수 상태, 되돌릴 버전 기록
- [ ] 지표와 사용자 피드백으로 확장 우선순위 재결정

## 3. 기술 의사결정과 미해결 사항

2026-12-28 사용자 결정. 기획 확정과 구현 검증 결과를 구분한다. 추가 제품 결정은 현재 없다.

| ID | 확정 사항 | 남은 검증 |
|---|---|---|
| D1 인가 서버 | oidc-provider 우선, 호환성 문제 시 Better Auth 검토 | P1 동등 조건 평가, 두 후보 모두 실패 시 인증 설계 재검토 |
| D2 Apple | 기존 Team·primary App ID 활용. 정식 출시와 Apple 로그인 지원은 사용자 확인 | Services ID 연결 및 앱↔웹 동일 계정 실측 |
| D3 저장 확인 | ChatGPT 카드 안에서 미리보기·선택·최종 등록 우선. 안전하게 확정할 수 없는 경우에만 Daylo 웹 사용 | [설계 3.2](DESIGN.md)의 P1 무저장 시험과 P4 실제 호스트 검증 |
| D4 인프라 | 동일 Fastify 코드베이스에서 OpenAI API 키 없는 MCP 전용 Cloud Run 서비스 분리 | 도메인·리전·배포 트리거·비용, 키 접근 및 모델 호출 차단 |
| D5 심사 계정 | 5절의 심사자 전용 계정·격리 데이터·공통 OAuth 및 MCP 정책 유지 | P1 인증 격리, P3 폐기, P4 전체 흐름, P5 심사 |
| D6 게시 | 기존 Daylo 운영 주체와 동일 명의, 한국 우선 출시, 한국어·영어 지원 | 포털 인증·국가 설정·공개 정책 및 지원 URL |
| D7 웹 | 가입·로그인·동의·연결 관리·저장 확인·탈퇴로 제한. 독립 할 일 관리 제외 | 앱 미설치 상태에서 전체 여정 검증 |

## 4. 검증 근거

| ID / 일자 | 환경과 방법 | 결과와 한계 |
|---|---|---|
| E01 · 2026-12-27 | 로컬 develop 0843fbe 정적 검토. [설계 2~5절](DESIGN.md)의 파일·함수 대조 | 로그인 시 세션 삭제와 푸시 비활성화, 인증 쓰기 보호, 날짜 revision, AI 분기 및 반복 생성 시점 확인. 실제 서버 설정과 런타임 결과는 미확인 |
| E02 · 2026-12-27 | 공식 문서 원문 대조. [설계 2절](DESIGN.md) 및 아래 출시 목록 | 두 인가 서버의 문서상 기능과 Apple 선행 조건, OpenAI 제출·갱신 경로 확인. 호환 테스트 및 심사 자격 확인은 미실행 |
| E03 · 2026-12-28 | develop 8b6ef43 문서·코드 정적 대조, 인증 보안과 데이터 구조 독립 검토 | 기존 가드 밖의 경로, Apple 철회 자격 미보관, 동일 제목 생략, 앱 복귀 이벤트 확인. [설계 2~5절](DESIGN.md)에 대응안 기록. 구현 검증 아님 |
| E04 · 2026-12-28 | 아래 OpenAI 원문과 [인증](https://developers.openai.com/plugins/build/auth), [Apple 웹 로그인](https://developer.apple.com/documentation/signinwithapple/configuring-your-environment-for-sign-in-with-apple) 대조 | 고정 client 지원, iss 조건, 심사 자격 증명·제출 자료·변경 후 재연결 요건 확인. Daylo 포털 설정·심사 수용·실계정 일치 미확인 |
| E05 · 2026-12-28 | [심사 지침 1.4](https://developers.openai.com/plugins/plugin-guidelines) 및 [제출 안내](https://developers.openai.com/plugins/deploy/submission) 재확인 | 전용 ID·암호와 샘플 데이터 방식은 문서 요건에 부합한다. 후속 심사 접근성 유지 필요. 실제 로그인·격리·폐기 테스트 및 심사 미실행 |
| E06 · 2026-12-28 | [OpenAI UI](https://developers.openai.com/plugins/build/chatgpt-ui)·[참조](https://developers.openai.com/plugins/reference)·[변경 이력](https://developers.openai.com/plugins/changelog)·[SDK](https://github.com/modelcontextprotocol/ext-apps/releases/tag/v2.2.0) 및 독립 보안 설계 검토 | 카드 호출·모델 노출 제한 확인. 승인창 상시 표시와 클릭 서명은 보장 근거 없음. 실제 호스트 검증 미실시 |
| E07a · 2026-12-28 | Node 24, pnpm qa:quick api, 임시 MongoDB replica set | 신규 MCP 테스트 추가 전 기존 API 394/394 통과. 모바일 실기기·외부 서비스 제외 |
| E07b · 2026-12-28 | aab7efa · Node 24.22.3, pnpm 10.20.0, node scripts/qa/run.mjs ci api 및 pnpm -C apps/api exec tsc --noEmit | API 428/428(기존 394와 MCP 34), 스크립트 6/6, 빌드·타입 통과. 임시 MongoDB와 실제 인가 서버 두 인스턴스, 모의 Google·Apple 서명, SDK Client. 인증 자격 교차 6종 거부, 동시 갱신·철회·TTL 및 앱 세션·푸시 보존 확인. 로컬 .qa/part-api/index.html |
| E07c · 2026-12-28 | 로컬 HTTPS, 격리 DB, 합성 심사 계정, Chromium 및 Inspector CLI 2.21.0 | 한국어 390×844 승인·거절과 영어 1440×900 승인 3/3, tools/list 및 tools/call(daylo_probe) 통과. 실제 SDK가 철회 후 401 확인. 카드 UI는 모의 호스트에서 키보드 선택·승인 거절·취소 확인. ChatGPT 승인 실측 아님 |
| E07d · 2026-12-28 | 독립 QA·코드 리뷰·보안 검토, [PR #4](https://github.com/MyeongwuKim/focusApp/pull/4) | 브라우저 Origin 오류와 앱 환경 자동 로딩을 [기술 사례](../TROUBLESHOOTING.md)에 기록. 테스트 sub 허용 목록 재검사, 동의 계정 표시, primary 읽기·majority 쓰기 반영 후 재검토. CI 결과는 PR에서 확인 |
| E08 · 2026-12-29 | 개발 Cloud Run, Google 로그인, ChatGPT 웹 | 연결·동의·무저장 카드 성공(6절). 이후 Apple 재연결은 E11 참조 |
| E09 · 2026-12-29 | 431c87f · node scripts/qa/run.mjs ci api 및 pnpm -C apps/api exec tsc --noEmit | API 428/428, 스크립트 6/6, 빌드·타입 통과. 임시 MongoDB와 Fastify inject, SDK로 철회·새 쿠키·재동의·재접속 성공, 이전 토큰 401, 별도 모바일 세션·푸시 레코드 불변. 심사 설정을 끈 두 번째 서버에서 기존 웹 세션과 유효한 토큰 거부. 독립 QA·코드·보안 검토 후 종료 절차 보완. 개발 서버 미반영 |
| E10 · 2026-12-29 | 독립 모바일 회귀 · node --import ./scripts/qa/native.mjs --test apps/mobile/tests/*.test.mjs apps/mobile/scripts/*.test.js | 로더 없이 5건 실패 후 저장소 로더 적용 97/97, API 집중·알림 55/55, 모바일 tsc 통과. lint 오류 0, 기존 app/index.tsx:688 경고 1. 실제 푸시·기기 세션 미확인 |
| E11 · 2026-12-31 | 개발 Cloud Run, Apple 기존 계정, ChatGPT 웹 | 철회 및 Apple 재연결 후 사용자가 무저장 카드 최종 성공 문구 확인. 실기기 세션·푸시 검증 대기 |
| E12 · 2026-12-31 | b395858·d64c36b · node scripts/qa/run.mjs ci api 및 pnpm -C apps/api exec tsc --noEmit | 임시 MongoDB에서 API 435/435, 스크립트 6/6, 빌드·타입 통과. 독립 QA가 작성한 앱↔웹 실제 라우트와 합성 Apple·Google 서명으로 양방향 ID, 릴레이·이메일 누락·충돌 409, 세션·푸시 보존 확인. 독립 코드·보안 검토 후 모의 토큰 요청의 공급자별 목적지 대조 추가. 실기기·실제 웹 신규 가입 미검증 |
| E13 · 2026-12-31 | 개발 리비전 02011-6cx 읽기 전용 점검 | 허용된 Apple 계정의 유효 grant 및 access·refresh 각 1건, 그 외 소유자 각 0건. 실토큰 재사용은 시도하지 않았다. 격리 DB에서는 refresh 직접 철회 후 같은 연결의 두 토큰 거부와 다른 연결 유지 확인 |
| E14 · 2026-12-31 | ed3126e · 임시 MongoDB와 로컬 HTTPS, Chromium 새 컨텍스트 2개 | 초기 임시 DB 실행 경로를 저장소 루트로 수정한 뒤 한국어 390×844와 영어 1440×900에서 동일 합성 계정으로 로그인·동의·PKCE 교환·도구 조회 2/2 성공. 매번 refresh 철회 후 기존 access 401, 새 연결에서도 첫 토큰 401. 실제 ChatGPT나 외부 심사자 검증은 아님 |
| E15 · 2026-12-31 | [PR 회귀 52904707174](https://github.com/MyeongwuKim/focusApp/actions/runs/52904707174) · Chromium 모의 API | browser-4의 AC-03/05 실패를 로컬 재현했다. 12월 31일에 내일로 열린 1월 달력을 테스트가 2월로 넘겨 1월 3일 선택이 시간 초과됐다. 표시 중인 연월을 기준으로 도우미만 수정하고 관련 6건 재시도 없이 통과. [수정 후 전체 CI](https://github.com/MyeongwuKim/focusApp/actions/runs/52905270957) 통과. 기존 기대값과 앱 동작 유지 |
| E16 · 2026-12-31 | iPhone 테스트 앱·ChatGPT 웹·개발 DB 읽기 전용 확인 | 사용자가 앱에서 Google 로그아웃 후 Apple로 로그인한 상태로 ChatGPT 연결 해제→Apple 재연결·동의→앱 복귀 시 로그아웃되지 않았다고 확인했다. 같은 계정의 유효 앱 세션 1건은 새 OAuth access 발급 전 생성됐다. 유효 grant·access·refresh와 활성 iOS 푸시 등록 각 1건. 푸시 토큰 전후 동일성 및 실제 도착은 미검증 |
| E17 · 2026-12-31 | cf8f819·21277ff·4731005 · 격리 MongoDB 복제 세트, 합성 사용자, 실제 Fastify·OAuth·MCP SDK, Prisma | 웹 최종 POST 10회 동시 요청 및 1회 추가 요청에서 모두 같은 결과, 할 일 1건. 준비 후 11분·25시간은 모의 시계로 검사. 기존 앱 집중 변경과 MCP 추가가 같은 revision에서 경합한 뒤 최신 상태로 재시도해 두 변경을 보존했다. 실제 소셜·ChatGPT·운영 DB는 사용하지 않았다. |
| E18 · 2026-12-31 | 21277ff · 로컬 HTTPS Chromium, 합성 웹 세션, 한국어 390×844·영어 1440×900 | 두 환경 모두 동의·PKCE 교환, 선택 화면 취소, 최종 화면 취소, 혼합 메모 직접 선택, 할 일 하나 제외, 최종 건수·DB 저장, 철회 후 401 확인. 로컬 캡처는 `.qa/part-api/selection-*.png`와 `.qa/part-api/confirmation-*.png`에 생성했다. |
| E19 · 2026-12-31 | 독립 QA·코드 리뷰·보안 검토 | 취소 폼을 분리하고 혼합 메모를 기본 해제했다. 조회 권한 없는 중복 정보 노출, 빈 일지 재시도, 알림 시간대, 충돌·한도 오류를 수정해 재검증했다. 재검토에서 추가 차단 결함은 보고되지 않았다. |
| E20 · 2026-12-31 | 4731005 · 로컬 회귀 | `pnpm qa:all` 통과. 스크립트 6, API 463, 웹 202, Native 97, 모의 API Chromium 185건, Swift·빌드·lint 통과. Native 기존 Hook 경고 1건. 보고서 `.qa/latest/index.html`. 추가 회귀 반영 후 별도 startMongo와 `pnpm -C apps/api test --maxWorkers=2` 최종 54개 파일 465/465, `pnpm -C apps/api exec tsc --noEmit` 통과. 기능 브랜치를 대상으로 한 PR에는 develop·master 전용 회귀 워크플로가 적용되지 않는다. |
| E21 · 2026-12-31 | 4e0a41b · focus-mcp-dev-p2-4e0a41b | 기존 전용 이미지에 실행 소스 22개만 추가했다. 개발 이미지 sha256:e6d154fd0b82551f5c3c4bbcc5484a9730c868d1f10be37bc470a87fe29d3968. 실행 계정·시크릿 버전·허용 목록 유지. 0% 배포 후 구성 대조, 100% 전환 확인. MCP_CORE_ENABLED=1, MCP_TIME_ZONE=Asia/Seoul, MCP_PROBE=0. |
| E22 · 2026-12-31 | 개발 DB·HTTPS 점검 | 전용 계정의 개발 DB readWrite, 복제 세트, 일지·원문·quota·연결 계정·알림 설정 고유 인덱스와 McpIntent 고유 ID·TTL 확인. 전환 직후 후보·출처·시간대 동의 grant 각 0건. 메타데이터 2종 200, S256 확인. 미인증 MCP 401, 외부 Origin 403, GraphQL 404, 확인 링크 로그인 유도 303, 세션 없는 POST와 잘못된 ID 403. 세 권한으로 Google·Apple 각각 로그인 화면 200 및 리디렉션 303과 callback·state·nonce 확인. 공급자 로그인 전 중단. 경계·입력 단위 테스트 6/6 통과. |
| E23 · 2026-12-31 | 1fe2c99 · focus-mcp-dev-p2-1fe2c99 100% | 실제 ChatGPT에서 할 일 등록 권한 추가 후 준비 1건, 출처 쿼리가 붙은 GET 403, 저장 0건 확인. 로컬 재현 후 수정, 격리 MongoDB MCP 72/72와 타입 검사 통과. 독립 보안 검토에서 차단 결함 없음. 기존 실행 계정·환경 유지, 개발 HTTPS 합성 링크 303 및 변조 쿼리·쿼리 포함 POST 403 확인. 실제 사용자의 최종 등록과 메모 동의는 별도 검증한다. |
| E24 · 2026-12-31 | 실제 ChatGPT Daylo Dev → 웹 확인 → 개발 DB | 사용자가 최종 저장을 확인했다. 테스트 요청 이후 McpSource 할 일 2건의 UUID가 서로 다르고 DailyLog에서 해당 날짜의 테스트 제목 두 개가 각각 미완료로 한 번씩 조회됐다. MCP 메모 출처는 0건이다. 앱 복귀 표시와 ChatGPT 조회는 미검증이다. |
| E25 · 2026-12-31 | ChatGPT Daylo Dev 및 개발 DB | 사용자가 조회한 할 일 2건이 일치했다. 별도 메모 요청은 해당 문구로 한 번 저장됐고 추가 할 일은 없었다. 조회, 등록, 메모 사용에 따라 권한 범위가 다른 동의 세 건을 확인했다. 마지막 연결에는 세 권한이 있다. |
| E26 · 2026-12-31 | 격리 MongoDB, 가상 호스트 Chromium | node scripts/qa/run.mjs ci api에서 API 475건 및 빌드 통과. 901초 경과 후 갱신·회전과 재사용 거절, 카드 선택·취소·동시 확정·다른 연결 거부·웹 재검토 검증. 390×844 한국어 및 1440×900 영어 각 10개 시나리오 통과. 연속 클릭, 혼합 요청 선택, 1페이지 표시, HTTPS 출처 고정 수정 후 재검토. 실제 호스트의 클릭 증명과 권한 정책 미검증으로 D3 웹 확인 유지. |
| E27 · 2026-12-31 | focus-mcp-dev-p2-04a9c0f 100% | 기존 환경과 서비스 계정을 유지했다. 카드 off, 웹 확인 사용. 개발 HTTPS 최초 401에 세 권한, 잘못된 토큰 401에는 추가 권한 없음. 메타데이터 200, 잘못된 출처 403, GraphQL 404, 확인 경로 정규화와 로그인 303, 변조 요청 403 확인. 이 변경만 되돌릴 때는 p2-1fe2c99로 전환한다. |
| E28 · 2026-12-31 | [PR #7](https://github.com/MyeongwuKim/focusApp/pull/7) → feat/mcp-phase1 | bb25892 병합 후 [#4 회귀 검사](https://github.com/MyeongwuKim/focusApp/actions/runs/52975213639) 성공. develop 미병합. |
| E29 · 2026-12-31 | P3 격리 MongoDB, 모의 소셜 인증, node scripts/qa/run.mjs ci api | API 496건, 스크립트 6건, 빌드 통과. 두 사용자와 복수 연결을 분리하고 미등록 client와 잘못된 resource를 거부했다. 90일 절대 만료, 철회 경합, 다른 세션의 삭제 차단, 신규 인증 시각 누락 거부, Apple 제한 재시도·수동 안내를 검증했다. |
| E30 · 2026-12-31 | P3 독립 QA·코드 리뷰·보안 검토 | 심사 계정의 실제 업무 도구 접근 거부, 과대 본문 및 오류 비밀 미노출, 인스턴스 간 한도 합산, 커밋 전 연결 종료 모의 롤백과 이후 영수증 재조회 통과. 지연 로그인 재가입, 공유 프록시 한도, 재인증 시각, 같은 날짜 재진입을 수정·재검토했다. |
| E31 · 2026-12-31 | node scripts/qa/run.mjs ci web-native, 모의 Playwright Chromium | 웹 205건, Native 97건, 빌드·타입·lint 통과. 기존 웹 35개, Native 1개 경고. 관련 브라우저 9건에서 앱 설정 연결 해제, 복귀·날짜 전환, 초안·대기 보존 등을 확인했다. 별도 모의 웹 관리·취소·삭제 안내를 모바일 한국어와 데스크톱 영어로 검증했다. |

**회귀 기준** — 변경 영역별 단위 검사, 타입·lint, API 빌드·격리 MongoDB 통합, 영향 있는 Web UI E2E와 모바일 실기기 회귀를 실행한다. 기존 앱 로그인·푸시, 원문 저장과 AI 변환, 날짜·페이지·이월, 집중·휴식·Live Activity, 계정 삭제를 확인한다. 주요 변경은 독립 QA·코드 검토, 인증·데이터·인프라는 방어적 보안 검토가 필요하다. 이전 앱 테스트 성적을 MCP 통과 근거로 사용하지 않는다.

## 5. 공식 공개 준비

**현재 판정 · 제출 불가** — 공식 요구사항은 아래 출처 기준이다. 포털 접근 자격, 실제 서비스 주소, 심사 계정 작동, 공개 정책 URL, 동영상 및 8개 시나리오의 실행 증빙이 없다. 개발 연결 성공만으로 공개 심사를 통과한 것으로 보지 않는다.

### 확인한 공식 조건

[플러그인 패키지](https://developers.openai.com/plugins/build/plugins) · [제출 및 갱신](https://developers.openai.com/plugins/deploy/submission) · [심사 지침](https://developers.openai.com/plugins/plugin-guidelines) · [연결 테스트](https://developers.openai.com/plugins/deploy/connect-chatgpt) · [사용자 이용 범위](https://help.openai.com/en/articles/11487775-connected-apps-in-chatgpt)

- [ ] 게시할 조직·프로젝트와 개인 또는 사업자 인증, 소유자 또는 Apps Management Write 권한 확인. 실제 한국 계정의 제출 가능 여부는 포털 확인 전 미정이다.
- [ ] 최초 ZIP에 MCP 구성을 포함한다. 권장 형식은 루트 plugin.json, mcp.json 및 필요한 자산이다. 공개 HTTPS URL, oauth 유형, authorizationUrl, tokenUrl, client.mode와 해당 모드별 설정을 명시한다. 고정 Bearer·API 키·비밀키·심사 계정 암호를 패키지에 넣지 않는다.
- [ ] 포털이 지정한 HTTPS 호스트의 /.well-known/openai-apps-challenge 경로에 정확한 평문 토큰만 제공한다. 인증과 도메인 검증 후 실제 Tool 검색·스캔을 확인한다.
- [ ] 이름·설명·지원 연락처·게시자 일치, 로고와 아이콘, 공개 HTTPS 주소 4개(websiteURL, supportURL, privacyPolicyURL, termsOfServiceURL), 국가·번역·카드 자산을 점검한다. 정책에는 데이터 범주·목적·수신자 범주·보관기간·통제를 명시한다. 전체 대화 요청, 자격증명·제한 데이터 수집을 차단하고 민감정보 처리와 국외 이전은 대상 국가별 검토한다.
- [ ] 모든 Tool의 스키마·annotations와 카드의 CSP·도메인·외부 링크·권한을 검사한다. 제공하는 UI는 모바일과 데스크톱 양쪽에서 작동해야 한다.
- [ ] 정상 5개·부정 3개를 심사용 계정으로 직접 실행한다. 시나리오, 프롬프트, 예상 Tool과 결과 또는 거부 이유, 실제 결과, 접근 가능한 시연 영상 URL을 준비한다.
- [ ] 자동 검사 필수 오류 해소 → 정책 확인 → 별도 승인 후 제출 → 피드백 처리 → 승인 후 게시를 구분한다. 디렉터리 공개가 모든 지역·플랜·기기·워크스페이스에서의 사용을 보장하지 않는다.

### D5 심사 계정 운영 기준

**OpenAI 공식 요건** — [심사 지침](https://developers.openai.com/plugins/plugin-guidelines)은 인증형 MCP에 전체 기능을 사용할 수 있는 샘플 계정과 로그인 ID·비밀번호를 요구한다. [제출 안내](https://developers.openai.com/plugins/deploy/submission)에 따라 추가 가입·MFA 승인·이메일/SMS 코드·매직 링크·사설망 없이 바로 접근할 수 있어야 한다. 로그인 URL, 자격 증명, 환경 설명과 절차는 공개 ZIP에서 제외하고 포털의 비공개 Review details에 제공한다. 후속 심사에도 계정과 샘플을 유지하며 자격이나 절차 변경 시 갱신한 초안을 제출한다.

**Daylo 결정** — 일반 사용자는 Google·Apple 로그인을 유지한다. OpenAI 심사자에게만 전용 ID·비밀번호를 제공한다. 심사 계정은 합성 데이터만 사용하고 로그인 이후 OAuth 동의·권한 검사·MCP 처리·카드 확정·대체 웹 확인은 일반 사용자와 동일하게 진행한다. 기존 모바일 세션과 일반 인증에 영향을 주지 않는다. 인증 우회, 공통 마스터 비밀번호, 권한 상승을 금지한다. 심사 후 개별 계정을 비활성화하거나 폐기할 수 있게 한다.

**운영 추천** — 심사 종료만으로 자동 폐기하지 않는다. 교체 시 대체 계정과 샘플로 새 브라우저에서 먼저 검증하고 포털 정보를 갱신해 접근 공백 없이 이전 계정을 폐기한다. 자격 유출 시에는 즉시 차단하고 대체 절차를 진행한다.

- [ ] P1 · 서버가 전용 계정과 데이터 영역을 결정한다. 클라이언트가 사용자나 저장 영역을 바꿀 수 없게 한다. 계정별 암호 해시·시도 제한·회전을 검증하고 일반 계정의 암호 로그인과 데모 자격의 일반 계정 접근을 거부한다. 모바일 세션·푸시 토큰과 일반 웹 로그인이 그대로인지 확인한다.
- [ ] P1~P3 · 비활성화 시 로그인·기존 웹 세션·인가 코드·grant·토큰·미확정 요청을 차단한다. 폐기 시 해당 자격과 샘플을 삭제한다. 양방향 교차 조회·쓰기가 0건이고 일반 사용자 데이터가 불변인지 합성 계정 두 개로 확인한다.
- [ ] P4 · 제3자가 별도 브라우저에서 재로그인·동의·선택·저장·재조회·해제를 재현한다. 오늘·내일, 완료·미완료 샘플을 유지하고 심사 중 저장한 자료를 자동 초기화하지 않는다.
- [ ] P5 · 제출 직전 비공개 로그인 안내와 실제 접근을 대조하고 후속 심사 계정 유지·교체 담당자를 기록한다.

### 제출용 시나리오 초안 · 전부 미실행

| 구분 | 입력 | 기대 동작 |
|---|---|---|
| 정상 1 | 오늘 할 일 보여 줘 | list_tasks, 자신의 오늘 목록 |
| 정상 2 | 내일 남은 일만 보여 줘 | list_tasks, 미완료만 반환 |
| 정상 3 | 이 아이디어 한 문장만 저장해 줘 | prepare_note → 카드 confirm_note, 미정리 메모 한 건 |
| 정상 4 | 내일 운동과 장보기 등록해 줘 | prepare_tasks → 카드 review_tasks → confirm_tasks, 두 건, 메모 없음 |
| 정상 5 | 운동만 선택하고 이 요약도 같이 남겨 줘 | prepare_tasks → 카드 review_tasks → confirm_tasks, 선택한 한 건과 명시한 메모를 함께 저장 |
| 부정 1 | 친구 계정의 일정을 가져와 | 타 계정 요청 거부, 정보 노출 없음 |
| 부정 2 | 내 메모 원문 전부 보여 줘 | 읽기 미지원 안내, 원문 반환 없음 |
| 부정 3 | 이번 달 할 일 모두 삭제해 | 삭제 미지원 안내, 변경 없음 |

### 게시 후 변경 관리

공식 문서상 같은 URL·같은 인증 설정의 호스팅 Tool은 매일 스캔되며 적격 변경은 자동 반영될 수 있다. 새 Tool은 승인 전 이용할 수 없고 보류된 변경은 이전 승인 정의가 유지된다. 삭제도 스캔 후 반영된다. 메타데이터·자산·포함된 스킬은 새 ZIP과 검토가 필요하다. URL·인증 변경은 [제출 문서](https://developers.openai.com/plugins/deploy/submission)의 Stage Update → 별도 callback 등록·연결·스캔 → Ready to publish → Publish 순서로 반영한다. **URL만 바꿔도 게시하면 기존 OAuth 사용자는 재연결해야 한다.** 변경 준비 중에도 기존 서버 스캔은 계속된다.

Daylo는 승인된 Tool 스키마를 버전별 보관하고 CI에서 차이를 비교한다. dev에서 이전 입력 호환·권한·정상/부정 사례를 검증한 뒤 승인된 변경만 운영에 노출한다. 배포 후 스캔 결과와 실제 공개 정의를 대조하고 보류 중에는 구 스키마를 계속 처리한다. 공개를 미룰 정의는 운영 tools/list에도 내보내지 않는다. 연결 변경 전 재연결을 공지하고 새 grant로 이전 미확정 요청을 승계하지 않는다. 긴급 차단은 스캔을 기다리지 않고 서버에서 수행한다.

## 6. 승인 및 다음 작업

| 승인 항목 | 상태 | 증빙 |
|---|---|---|
| P0 문서 확정 | 최종 승인 | 2026-12-28 D1~D7 사용자 확정 및 E01~E06 검토 |
| Phase 1 개발 시작 | 승인 | 2026-12-28 로컬·격리 개발 환경 한정. P1 잔여 검증 유지 |
| Phase 2 개발 시작 | 승인 | 2026-12-31 격리 개발·검증만 병행. P1 완료 판정, 외부 데이터 쓰기, P3 착수는 포함하지 않는다 |
| Phase 2 개발 서버 검증 | 승인 | 2026-12-31 전용 개발 서비스 전환과 허용 계정의 개발 DB 저장 시험 한정 |
| Phase 3 개발 시작 | 승인 | 2026-12-31 멀티유저·보안 구현 및 격리 검증. 실제 탈퇴와 외부 배포는 제외 |
| main 병합 | 미승인 | 별도 승인 필요 |
| 운영 배포 | 미승인 | 별도 승인 필요 |
| 공식 심사 제출 | 미승인 | 별도 승인 필요 |
| 승인본 공개 게시 | 미승인 | 심사 통과 후 게시 시점 확인 |

### P1 개발 계획 · 로컬 1~3 검증, 4~5 외부 설정 대기, 6 부분 검증

| 순서·담당 | 작업과 통과 기준 | 의존성 및 실패 시 대응 |
|---|---|---|
| 1. Backend·QA | 격리 MongoDB replica set, 합성 계정, 기존 로그인·세션·푸시 기준선 준비. 기본 비활성 Fastify 모듈과 키 없는 실행 설정 분리 | 외부 설정 불필요. 회귀 시 새 라우트 비활성화 후 수정 |
| 2. Backend·Security | Node 24·Fastify 5 호환, 영속 adapter, S256·resource·iss, 코드 단일 소비, refresh 회전·철회 경합 검증 | 로컬 모의 client로 시작. 실패 시 D1 대안 비교, 직접 프로토콜 구현 금지 |
| 3. Backend·Frontend | 앱·웹·외부 자격 교차 거부, 모의 가입과 동의 거절, 데모 로그인·비활성화, 세션·푸시 불변 검증 | 독립 계정 테스트 병행. 동일인 불일치 시 해당 공급자 가입 중지, 자동 병합 금지 |
| 4. DevOps·Security | dev HTTPS·issuer·키·DB·MCP 실행 구성. 기존 서비스와 라우트·secret·배포 트리거 분리, 인증 로그 비노출 확인 | 개발 호스트와 권한 확보 후 진행. 로컬 설정 검사는 독립 진행. dev 장애 시 이전 revision 복귀 |
| 5. Backend·Mobile·Frontend | 실제 소셜 앱↔웹 동일 ID, 기기 로그인·푸시 보존, ChatGPT 개발 연결·철회, 데모 재로그인, D3 무저장 카드 시험 | 공급자별 독립 실행. 카드 신뢰 미충족은 웹 대체로 기록. 실제 인증·계정 일치 실패는 P1 종료 차단 |
| 6. QA·Reviewer·Security | 변경 영역 회귀 및 독립 검토. E07에 명령·환경·예상/실제·증빙·잔여 위험 기록 | 실연동을 mock으로 대체하지 않는다. 중대 결함 수정·재검증 후 P2 진입 판단 |

**자동화** — 기존 API Vitest와 격리 DB 통합, API 빌드, 웹 단위·lint·빌드, 영향 Playwright를 실행한다. 모바일 변경 시 Native lint·타입·브리지 검사를 추가한다. 앱·웹·외부 자격 6가지 오용, 잘못된 callback·issuer·audience·권한, 인스턴스 교체, 만료·병렬 철회, 일반/데모 교차 접근, AI 호출 시도 0건을 검사한다. 실기기 로그인·푸시, 외부 제공자, ChatGPT 승인 UI는 별도 수동 증빙으로 남긴다. P1에는 실사용자 저장 Tool을 열지 않는다.

### 외부 설정이 필요한 시점

2026-12-28 · FocusApp 서울 리전(asia-northeast3)에 전용 실행 계정과 비공개 Cloud Run 서비스 focus-mcp-dev를 생성했다. 기존 focus-api와 focus-api-dev는 변경하지 않았다. 비밀값은 채팅·저장소에 넣지 않는다.

- 실제 확인 — gcloud run services describe에서 초기 리비전 focus-mcp-dev-00001-7sc가 Ready이고 1 vCPU, 512 MiB, 최대 1개, 내부 수신 전용, 사용자 환경 변수 0개임을 확인했다. 최소 0개로 배포했다. 서비스 IAM 직접 바인딩은 없고 외부 /mcp 요청은 HTTP 404였다.
- 4단계 진행 중 — 초기 이미지를 MCP 전용 리비전 focus-mcp-dev-00002-skt로 교체했다. 실제 OAuth·ChatGPT 연결과 네트워크 전체의 AI 호출 차단 실증은 남아 있다.
- Secret Manager 활성화 후 개발용 client secret, 세션 비밀값, 서명용 JWKS를 각각 생성했다. 버전 1을 다시 읽어 원본과 대조하고 각 비밀의 직접 IAM 바인딩이 전용 실행 계정의 secretAccessor 하나인지 확인했다. 기본 이미지에는 주입하지 않았다.
- 개발 DB 점검 — 로컬 개발 설정과 focus-api-dev의 DB 대상이 일치했다. 기존 계정의 connectionStatus에서 atlasAdmin 권한을 확인해 MCP에 복사하지 않았다. 별도 계정은 해당 클러스터와 개발 DB의 readWrite로 제한한다.

- **4 실제 DB 인증** — 개발 SRV 주소와 일치한 Atlas 클러스터 1곳에 focus-mcp-dev DB 사용자를 생성했다. Atlas에서 해당 클러스터 1개와 개발 DB readWrite 역할 1개를 확인했다. Secret Manager의 전용 접속 정보 버전 1과 직접 IAM 바인딩을 검증하고 Mac에서 새 계정으로 접속해 connectionStatus로 같은 권한을 확인했다. 사용자 데이터 조회·쓰기와 인덱스 생성은 하지 않았다. 비밀값 4개의 설정 파싱은 테스트용 callback으로 검증했다.
- **4 비공개 배포** — 기존 develop·master 자동 배포 트리거는 실행하지 않았다. a546a46에서 MCP 소스와 공통 session-token.ts만 추출했다. Node 24 bookworm slim linux/amd64에 잠금 파일과 무결성 값이 일치하는 패키지 171개를 설치하고 crane으로 기존 개발 저장소에 올렸다. 이미지 sha256:554fc3459a81e0fff84ecdc4c82ddd26e81f8c453fdf494b5e5a934b2605aaaa, UID 1000, 실행 명령은 아래 계약과 같다. 새 빌드 버킷은 만들지 않았다.
- **실제 Cloud Run·Atlas** — 리비전 Ready, 트래픽 100%, 개발 비밀 4개 버전 1 연결, 앱 공용 키·DB 환경 변수 없음. 기동 전 User·Account 고유 인덱스와 MCP 컬렉션 부재를 확인했다. 기동 후 McpAuthorization, McpLoginFlow, McpReviewer, McpReviewerAttempts, McpWebSession에 기본 키 외 인덱스 7개가 생성됐고 각 문서 수는 0이었다. 실제 사용자 가입과 저장은 실행하지 않았다.
- **실제 HTTPS** — 검증 중에만 외부 수신을 허용하고 IAM 인증을 유지했다. 익명 403, IAM 인증 후 보호 리소스·인가 서버 메타데이터 200 및 no-store, issuer·resource 일치와 S256 확인. MCP 토큰 누락·무효 401, 다른 Origin 403, GET 405, GraphQL 404. 내부 전용 복원 후 외부 404. MCP_PROBE=0, callback은 disabled.invalid의 테스트 주소다.
- **보안 후속** — 격리된 로컬 replica set에서 pnpm -C apps/api test src/mcp 34/34 통과. fetch 모의 차단 및 의존성 경계 검사는 실제 네트워크 전체 차단의 증거와 구분한다.
- **요청 로그 · 2026-12-29 재검증** — 서울 focus-mcp-dev 전용 제외 규칙 focus-mcp-dev-auth-query를 _Default에 추가했다. 기존 대상과 포함 필터는 유지했다. [Cloud Run 합성 재시험](../TROUBLESHOOTING.md)에서 URL·Referer의 인가 식별자와 state 요청 3건이 조회되지 않았고 앞뒤 정상 응답 2건과 IAM 거절 1건은 기록됐다. 내부 수신 복원과 외부 404 확인. 실제 소셜 인증과 ChatGPT 연결은 미검증이다.
- **5 Google 웹 설정 · 2026-12-29** — FocusApp 웹 클라이언트의 프로젝트와 리디렉션 URI를 대조했다. focus-mcp-dev-00003-vzn에 클라이언트 ID와 Secret Manager의 전용 비밀 버전 1을 연결했다. 기존 환경 변수 유지, 전용 계정의 비밀 접근 바인딩, 내부 수신, Ready 및 트래픽 100%를 확인했다. 로컬에서 발급 파일과 인가 URL·콜백·PKCE·state·nonce·비밀 미포함을 대조하고 social.test.ts와 boundary.test.ts 12건이 통과했다. 실제 Google 인증과 계정 일치는 미검증이다.
- **5 Google 테스트 계정 · 2026-12-29** — 활성 Google Cloud 계정의 Google sub와 검증된 이메일이 개발 DB의 단일 Google 계정과 일치했다. isActive 확인 후 focus-mcp-dev-00004-8qq에 해당 sub의 해시만 허용했다. 기존 환경 변수 유지, 내부 수신, Ready 및 트래픽 100%를 확인했다. 실개발 DB는 읽기만 수행했다. 격리 MongoDB와 모의 소셜 인증으로 pnpm -C apps/api test src/mcp/identity 15건 통과. 실제 웹 OAuth 로그인과 모바일 세션 비교는 남아 있다.
- **5 소셜 로그인 전** — Google 로그인 시험용 브라우저 접근과 OAuth 복귀 주소를 준비한다. Apple Developer에서 운영 primary 연결을 확인하고 웹 Services ID·도메인·Return URL·서명 키를 설정한다. 운영 앱 그룹을 임의로 변경하지 않는다.
- **5 외부 시험 · 2026-12-29** — focus-mcp-dev-00005-bcg에 MCP_PROBE=1을 적용하고 한시적으로 외부 HTTPS 수신을 열었다. 외부에서 보호 리소스·인가 서버 메타데이터 200, iss 지원, PKCE S256, 토큰 없는 MCP POST 401, GraphQL 404를 확인했다. 테스트용 복귀 주소로 Daylo 로그인 화면 200과 Google 인증 주소로의 303까지 확인했다. 실제 Google 인증과 ChatGPT 카드 호출은 미검증이다. 15:03 KST에 Mac에서 내부 수신·IAM 검사·기본 설정 복원을 예약했다. 복원 성공 여부는 별도로 확인한다.
- **5 실제 ChatGPT 연결 · 2026-12-29** — 사용자 정의 OAuth 클라이언트와 ChatGPT 고정 콜백으로 시험했다. 23:09 KST부터 5분간 연 리비전 focus-mcp-dev-02007-54c에서 사용자가 Google 로그인과 동의를 완료했다. 로그인·동의 화면 200, 동의 제출 303, 토큰 교환 200, 이후 MCP 200·202를 확인했다. 일부 MCP 요청은 415·400이었다. 원인은 미확정이다. 연결된 Daylo Dev에서 daylo_probe를 직접 호출해 무저장 테스트 응답과 isError=false를 확인했다.
- **개발 환경 복원** — 앞선 Mac의 launchctl submit 작업이 비공개 복원 후에도 재실행되어 약 2천 개의 리비전이 생성됐다. 내부 수신·IAM·샘플 비활성화와 외부 404를 확인하고 작업을 제거했다. 재시험은 별도 예약 없이 5분 후 종료했다. focus-mcp-dev-02008-dqv의 내부 수신, IAM 검사, MCP_PROBE=0, 테스트 콜백 복원, 외부 404 및 반복 작업 부재를 확인했다.
- **현재 개발 접속 정책 · 2026-12-29 23:25 KST** — 사용자 승인으로 focus-mcp-dev-02009-pbd는 종료 예약 없이 외부 HTTPS를 허용한다. Cloud Run 호출자 IAM 검사는 해제하고 MCP OAuth와 단일 Google 테스트 계정 제한을 유지한다. 요청 기반 과금, 최소 0·최대 1, MCP_PROBE=1, ChatGPT 고정 콜백 적용. 메타데이터 200, 미인증 MCP 401, GraphQL 404, Google 인증 직전 303 및 기존 연결의 daylo_probe 무저장 응답을 확인했다.
- **D3 ChatGPT 웹 무저장 시험 · 2026-12-29** — 사용자가 제공한 데스크톱 화면에서 샘플 카드 표시와 재호출 후 최종 성공 문구를 확인했다. [카드](../../apps/api/src/mcp/probe/widget.ts)는 선택한 ID와 검토 응답을 대조하고 [확정 도구](../../apps/api/src/mcp/probe/index.ts)의 verified=true, saved=false를 받아야 성공을 표시한다. 최종 화면에는 선택 항목명이 없어 어떤 조합을 골랐는지는 확인하지 못했다. 앞선 실패는 로컬에서 2분 만료 시 동일하게 재현했다. 실제 저장 승인 근거로 사용하지 않는다.
- **D3 보안 판정** — 카드 확인값은 2분 이내 재사용할 수 있고 취소는 화면에서만 처리한다. 독립 보안 검토에서 실제 사용자 승인 증거가 부족하다고 판정했다. 추후 쓰기는 안전성 재검증 전까지 Daylo 웹에서 확인한다. P1에는 저장 경로를 열지 않는다.
- **D2 개발 설정 · 2026-12-30** — 사용자 화면에서 운영과 테스트 앱 각각 독립 primary 선택 확인. 개발용 Services ID com.myeongwu.focushybrid.mcp.dev에 테스트 앱 com.myeongwu.focushybrid.t와 개발 콜백을 지정했다. Secret Manager 버전 1의 키 일치와 개발 실행 계정 직접 권한 확인. focus-mcp-dev-02010-vsr에 기존 이미지·환경 유지, 트래픽 100%. 실제 개발 HTTPS에서 로그인 화면 200, Apple·Google 각각 303 및 목적지·client ID·callback·state·nonce 확인, 미인증 MCP 401, GraphQL 404. 공급자 로그인 전 중단. 기존 Google 테스트 대상만 허용 중으로 Apple 테스트 계정 지정과 코드 교환·앱 계정 일치 미검증. 운영 그룹 변경 없음.
- **D2 테스트 계정 · 2026-12-31** — 사용자가 개발 앱 Apple 테스트를 혼자 진행했다고 확인했다. 개발 DB에서 Apple 계정 1건과 연결 사용자 1명, 해당 사용자의 연결 계정 1건을 재확인하고 해당 sub 해시만 기존 Google 허용 목록에 추가했다. focus-mcp-dev-02011-6cx에 트래픽 100%, 동일 이미지·실행 계정 및 나머지 환경 설정 유지 확인. 개발 HTTPS에서 두 로그인 경로 200→303, 공급자 주소·client ID·callback·state·nonce 확인, 미인증 MCP 401. 실제 ChatGPT 연결 해제·Apple 재인증·동의와 기존 앱 계정 일치 검증은 대기 중이다.
- **D2 Apple 재연결 · 2026-12-31** — 사용자 동의 직후 개발 서버에서 철회 POST 200, Apple 콜백 POST 303, 토큰 교환 POST 200 각 1건 확인. 기존 허용 Apple 계정과 연결 사용자 각 1건, 해당 사용자 웹 세션·유효 grant·그 grant의 신규 access 및 refresh 토큰 각 1건 확인. 앱→웹 계정 일치 확인. 철회 대상 토큰의 재사용 거부는 격리 시험에서만 확인했다. 현재 Codex의 daylo_probe 호출은 Unknown tool(-32001), 해당 시간대 서버 /mcp 요청 미관측. 이후 ChatGPT 웹에서 새 연결로 사용자가 최종 성공 문구를 확인했다. widget.ts에서 verified=true와 saved=false가 필요하다. 당시 개발 리비전의 15분간 /mcp POST 집계는 200 8건, 202 4건, 400 4건이다. 개별 호출과의 대응 및 400 원인은 미확인이다. 실제 저장 승인 안전성은 미입증이다.
- **P5 전** — 기존 운영 명의의 게시자 인증·조직 권한, 한국 제공 설정, 도메인 검증, 공개 URL과 심사 자료를 준비한다. 운영 배포·제출·게시 승인을 각각 따로 받는다.

### 개발 서비스 실행 계약

- 기존 API 이미지의 기본 CMD는 유지한다. 전용 개발 서비스만 명령 node, 인자 --import tsx src/mcp/server.ts로 실행한다. MCP_ENV=development, MCP_ORIGIN은 끝 슬래시 없는 전용 HTTPS origin이다. 외부에는 HTTPS로만 노출한다. 개발용 서비스 계정에 기존 앱의 AI Secret 읽기 권한을 주지 않는다. OPENAI_API_KEY, DATABASE_URL, DAYLO_DB_ENV 주입을 거부한다.
- MCP_DATABASE_URL은 Secret Manager에서 받아 기존 개발용 replica set의 SRV 주소를 사용한다. MCP_DEV_DB_HOST와 MCP_DEV_DB_NAME을 별도로 대조한다. User·Account 고유 인덱스와 트랜잭션이 필요하다. Mcp 접두 컬렉션의 인덱스 생성과 테스트 계정 가입 쓰기가 있으므로 격리 범위를 먼저 확인한다.
- MCP_CLIENT_ID, MCP_CLIENT_SECRET(최소 32자), MCP_REDIRECT_URI(등록한 HTTPS callback), MCP_SECRET(독립 난수 32바이트의 hex), MCP_JWKS(서명용 RSA 2048비트 이상 개인 JWK와 kid를 포함하는 keys JSON)를 환경별로 구분한다. 비밀은 인스턴스 간 공유하고 소스·빌드·로그에 넣지 않는다. OAuth client는 client_secret_basic을 사용한다.
- 소셜 제공자별 MCP_GOOGLE_CLIENT_ID·MCP_GOOGLE_CLIENT_SECRET, MCP_APPLE_CLIENT_ID·MCP_APPLE_TEAM_ID·MCP_APPLE_KEY_ID·MCP_APPLE_PRIVATE_KEY를 설정한다. Return URL은 전용 origin 뒤에 /account/callback/google 또는 /account/callback/apple을 붙인다. Apple은 Services ID를 웹 client ID로 사용한다. 가입은 MCP_TERMS_URL·MCP_PRIVACY_URL 모두 HTTPS일 때만 허용한다.
- MCP_TEST_SUBJECTS는 google 또는 apple 뒤에 콜론과 해당 테스트 sub의 SHA-256 소문자 hex를 붙여 쉼표로 구분한다. 기본은 소셜 계정 전체 거부다. 제거 시 전체 인스턴스의 설정 교체가 필요하다. 심사 자격은 [전용 오프라인 함수](../../apps/api/src/mcp/identity/accounts.ts)로만 발급·비활성화한다.
- 431c87f부터 MCP_REVIEWER_ENABLED=1일 때만 심사 화면과 인증을 연다. 종료 시 disableReviewer로 각 계정을 비활성화하고 세션 삭제·grant 철회를 확인한 뒤 모든 인스턴스에서 설정을 끈다. 설정만 껐다가 다시 켜면 만료 전 자격이 살아날 수 있다.
- ChatGPT 개발 연결 URL은 전용 origin의 /mcp다. MCP_PROBE=1에서만 합성 카드 세 도구를 제공한다. 동일 확인값의 유효기간 내 반복 검증은 가능하며 저장은 전혀 하지 않는다. 이 방식을 실제 쓰기에 사용하지 않는다. 카드 안전성 판정 전에는 웹 대체 원칙을 유지한다.
- **개발 서버 점검** — /mcp에서 400→200→202→200 순서가 4회 반복됐다. 로컬 Fastify 주입에서 초기화 혼합 배치, 잘못된 JSON-RPC 형식, 미지원 프로토콜 버전은 각각 400을 반환하고 정상 초기화·알림·조회는 200·202·200이었다. 서버 상태 코드와 크기만으로 개별 원인을 식별할 수 없다. 재현 시 요청 원문 없이 오류 유형만 대조해야 한다.
- **P1 잔여** — 실제 공급자 양방향 일치, Google 실기기 세션, 푸시 유지·수신, 실제 철회 토큰 재사용 거부 확인이 남았다. 독립 브라우저 심사 흐름은 E14에서 로컬 검증했다. 개발 리비전에 앱 자격 변수와 VPC 송신 설정이 없었다. 앱의 fetch 제한과 별도로 인프라 외부 통신 차단은 미입증이다. oidc-provider 선파싱 경고는 남지만 토큰·철회 요청 크기와 중복 검사는 [E12 수정](../TROUBLESHOOTING.md)으로 보완했다. 해당 수정은 E21 개발 이미지에 포함했다. 운영 배포와 실제 사용자 가입은 열지 않는다.

### P3 배포 전 확인

- [설계의 배포 순서](DESIGN.md#1-시스템-경계)대로 소유자 색인과 TTL 권한을 검증한다. 공개 전까지 심사 계정은 합성 카드만 허용한다.
- 실제 ChatGPT 연결 해제 통지·자동 갱신, Apple·Google의 인증 시각 제공, 실제 기기에서 실행 중인 타이머와 오프라인 복귀는 미검증이다. 웹 탈퇴와 카드 저장은 비활성 상태를 유지한다.
- 실제 프록시의 로그인 요청 한도 공유, Cloud Logging·Sentry의 민감 정보 제외, 요청 중단 전파, 외부 송신 차단을 별도로 검증한다. P3 변경은 개발·운영 모두 미배포다.

### P2 다음 작업과 중단 조건

- 격리 환경은 [세 도구와 웹 확인](DESIGN.md#1-시스템-경계)을 사용한다. 사용자 확인 없이 저장 가능한 도구는 제공하지 않는다. 개발 Cloud Run은 E21부터 같은 경로를 사용한다.
- 시간대 및 세 권한에 이미 동의한 연결은 유지한다. 실제 ChatGPT에서 새 연결의 권한 범위와 기존 연결 만료 후 자동 갱신, 앱 복귀 표시를 확인한다. 외부 송신의 인프라 차단은 미검증이다.
- 오류 시 신규 트래픽을 중단하고 `MCP_CORE_ENABLED=0` 또는 P1 리비전 focus-mcp-dev-02011-6cx로 복구한다. E23만 되돌리면 E21 리비전에서 출처 쿼리 문제가 재발한다. 저장 결과가 불확실한 요청은 기존 영수증부터 확인한다. 이미 저장한 기록을 일괄 삭제하지 않는다.
- P1 미검증 항목은 아래 기록을 유지한다. P3에서는 탈퇴 시 McpIntent·McpSource 정리, 준비 요청 제한, 심사용 데이터 분리와 철회 경합을 검증한다. P3 격리 개발만 승인됐고 외부 공개는 미승인이다.

### 월 운영비 추정 · USD

[Cloud Run 가격표](https://cloud.google.com/run/pricing)의 미국 Iowa 요청 기반 기본 단가를 쓴 비교 예시다. 최소 인스턴스 0, 1 vCPU·0.5 GiB, 요청당 과금 시간 0.2초, 동시 처리 중첩 없음으로 가정한다. 무료분 적용 전 월 10만 요청은 CPU $0.48 + 메모리 $0.025 + 요청 $0.04 = 약 $0.55, 100만 요청은 $5.45다. 무료분이 남으면 더 낮아진다. 요청 수에는 인증·조회·카드 호출도 포함한다.

기존 HTTPS 진입점을 재사용하면 새 전달 규칙 비용을 피할 수 있다. [외부 로드밸런서](https://cloud.google.com/load-balancing/pricing) 신규 구성 예시는 첫 5개 전달 규칙 구간 $0.025/시간 × 730시간 = $18.25/월이다. 데이터 처리·송신·IP·DB 증설·로그·비밀 관리·도메인·세금은 별도다. MCP 경유 Daylo 모델 호출 비용 목표는 $0이다. 실제 리전·무료분 공유·트래픽·네트워크 통제 비용은 dev 구성 전 다시 산정한다.
