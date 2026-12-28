# Daylo QA

저장소 루트에서 Node 24, pnpm 10.20.0과 기존 lockfile을 사용한다. 처음에는 `pnpm install --frozen-lockfile`, `pnpm -C apps/web-ui e2e:install`을 실행한다. API에는 mongod와 mongosh 또는 Docker가 필요하다. 로컬 전체 검사는 swiftc가 설치된 macOS에서 실행한다.

| 명령 | 확인하는 범위 |
| --- | --- |
| `pnpm qa:quick` | 작업 트리의 staged·unstaged·신규 파일 기준으로 관련 모듈 검사. 변경이 없으면 HEAD 커밋 사용 |
| `QA_BASE=origin/develop pnpm qa:quick` | 브랜치 분기점부터의 변경도 포함 |
| `pnpm qa:quick web native` | 모듈 직접 지정. api, web, native, swift, scripts, browser 중 하나 이상 |
| `pnpm qa:all` | 서명·평가 fixture, Prisma, API Vitest와 통합 DB, API 빌드, Web Vitest·lint·빌드, Native 타입·lint·Node·Swift, Chromium |
| `pnpm qa:ui` | Playwright UI에서 테스트 선택, 실행, 단계별 DOM 확인. 자동 판정에서 제외 |
| `pnpm qa:report` | 최근 quick 또는 all의 요약과 검색 가능한 HTML 경로. 특정 결과는 뒤에 quick 또는 all 지정 |
| `pnpm qa:report all --browser` | Playwright 상세 보고서에서 실패 항목 선택 후 Trace, 영상, 스크린샷 확인 |

빠른 검사는 Web features와 API modules의 변경 폴더에 Vitest 파일이 있으면 해당 폴더를 선택한다. 공통 코드 변경이나 해당 폴더 내 테스트 부재 시 앱 전체로 넓힌다. Native는 Node 테스트를 묶어 실행한다. E2E 파일 변경 시 변경된 spec을 실행하며 공유 설정 변경 시 여러 모듈을 확인한다. 관련 경로가 없으면 Web과 스크립트 검사를 실행한다. 화면 변경 시 `pnpm qa:quick web browser`로 브라우저까지 확인한다.

## 실행과 판정

- API는 빈 임시 replica set에만 Prisma 스키마를 적용한다. Docker 사용 시 `DAYLO_QA_MONGO=docker pnpm qa:quick api`로 실행한다. 기존 DB 주소와 AI 키를 대체하고 AI 평가 fixture만 검사한다. 웹 테스트 서버는 .env와 API 프록시를 사용하지 않는다.
- 자동 Chromium은 4175, UI는 4176 포트를 쓴다. 기존 개발 서버를 재사용하지 않는다. 같은 시점에 자동 검사는 하나만 실행한다. 강제 종료 후 .qa/*.lock이 남으면 파일의 PID와 하위 프로세스가 종료됐는지 확인한다.
- 빌드 시 dist가 재생성된다. Native 동기화 중 기존 web-dist와 embeddedWebUiBundle.ts는 .qa/bundle-PID에 임시 보관하고 타입 검사 종료 시 복원한다. 강제 종료 시 saved-0과 saved-1을 순서대로 확인한다. 동기화 중 앱 빌드를 병행하지 않는다.
- .qa/latest와 .qa/quick의 index.html에서 기능명 검색 후 오류 원문과 실행 로그를 확인한다. 도구가 제공하는 경우 기대값과 실제값을 표시한다. browser/에 Playwright 보고서, evidence/에 실패 증거가 있다. 이전 결과에는 실행 시각을 붙인다. 로컬 보관분은 필요할 때 정리한다.
- 실패·미실행·취소·재시도 후 성공한 불안정한 브라우저 테스트는 통과로 판정하지 않는다. UI 세션과 실기기 로그인, 권한, 알림, Live Activity, 앱 서명, 실제 AI 품질은 별도 확인한다.

## GitHub 적용

develop과 master 대상 PR 생성·추가 커밋·재오픈에서 Linux 회귀 검사를 실행한다. 두 브랜치의 필수 상태 검사는 `PR regression gate`로 지정한다. Linux 검사가 실패하거나 취소되면 게이트도 실패한다. GitHub Actions 요약과 7일 보관 artifact를 확인한다.

Linux 작업 6개가 병렬로 실행된다. API와 스크립트 검사는 격리 MongoDB를 사용하고, Web 빌드와 Native 검사는 번들 생성 순서를 유지한다. 나머지 4개 작업은 Playwright 전체 목록을 4분할해 각각 워커 2개로 실행한다. 한 작업이 실패해도 다른 작업의 검사는 계속한다.

게이트는 6개 작업의 상태와 필수 로그를 확인한다. Actions에서 `daylo-qa-실행번호-시도번호`를 내려받아 압축을 풀고 최상위 `index.html`에서 기능명을 검색한다. Chromium별 상세 보고서와 증거는 `part-browser-N/`에 있다. 실패한 작업만 재실행하면 해당 작업 결과만 교체한다. 로컬에서 개별 작업을 재현하려면 `node scripts/qa/run.mjs ci browser-1`처럼 실행한다. 가능한 범위는 api, web-native, browser-1부터 browser-4까지다.

Native 파일과 관련 빌드·배포 설정이 바뀐 PR에서는 `Native Swift verification`이 별도로 실행된다. 이 작업과 Discord 알림은 일반 PR의 필수 상태 검사에서 제외한다. Swift 결과는 별도로 확인하고 필요하면 Actions에서 수동 실행한다. 로컬에서는 `pnpm qa:quick swift` 또는 Swift가 포함된 `pnpm qa:all`을 사용한다.

개발·운영 R2 최소 버전 정책 배포는 같은 커밋의 Swift 검사가 성공해야 시작한다. 러너 배정 실패나 취소 시 업로드를 중단한다. 로컬 iOS dev·prod 아카이브 스크립트와 `ios:prod:expo` 자동 제출 명령도 먼저 Swift 검사를 실행하므로 macOS와 swiftc가 필요하다. Xcode에서 직접 Archive하거나 EAS CLI를 직접 실행하면 이 스크립트를 거치지 않으므로 동일한 소스에서 사전에 검사를 실행한다.

동일 저장소의 PR 생성 알림과 QA 결과는 `DISCORD_PR_WEBHOOK_URL`로 전송한다. 생성 알림은 opened 첫 실행에만 보낸다. QA 결과는 병렬 작업과 게이트가 끝난 뒤 실행 시도별로 한 번 보내며, 취소된 워크플로는 제외한다. 두 검사 모두 성공해야 통과로 표시한다. 알림 작업은 PR 코드를 체크아웃하지 않으며 전송 실패가 QA 판정을 바꾸지 않는다. 배포 알림은 기존 `DISCORD_WEBHOOK_URL`을 유지한다.

develop 기준 설정이다. master에는 테스트 구성과 스크립트가 달라 전체 파일을 그대로 이식하지 않는다. 각 대상 브랜치에서 별도 작업 브랜치를 만들고 QA 변경만 선별 적용해 해당 브랜치 테스트 목록과 결과를 대조한다. 루트 package.json이나 apps/web-ui/** 변경을 develop 또는 master에 push하면 각각 개발·운영 R2 웹 배포 조건에 해당한다. 각 Native 배포 워크플로 자체의 변경도 해당 환경의 R2 최소 버전 정책 배포를 실행한다. 배포 승인 전에는 반영하지 않는다.
