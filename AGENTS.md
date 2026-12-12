# Daylo 프로젝트 작업 지침

이 저장소는 기존 Daylo 하이브리드 앱을 유지하며 리뉴얼하는 pnpm 모노레포다. 사용자의 요청과 상위 AGENTS.md 및 전역 지침을 우선하고, 이 파일은 프로젝트별 책임과 협업·검증 기준을 보완한다.

## 기준 문서와 진행 상태

- `docs/PRD.md`: 제품 방향, 범위, 동작 정책, 기능별 완료 기준(AC-01~AC-12), 현재 워크플로우 단계. 제품 변경·신규 기능 검토 시 먼저 확인한다.
- `docs/DESIGN_SYSTEM.md`: Flow Minimalism, Electric Iris, 화면 정보 구조, Pop·Flow·Flip, 공통 UI·접근성. 화면/상호작용 개발과 디자인 검토 시 확인한다.
- `docs/ARCHITECTURE.md`: 기존 데이터 보존, GraphQL/API·AI·동시성, WebView/Native, 배포·검증. 상태·API·스키마·Native·배포 변경 시 확인한다.
- `docs/TROUBLESHOOTING.md`: 실제로 해결·검증한 기술적 문제에 한해 기록 또는 보완한다. 동일 문제를 중복 기록하지 않는다.

신규 기능과 복합 변경은 기존 `/Users/myeongwu/.codex/guides/project-workflow.md`의 적용 단계와 기준을 따른다. 기획·설계에서 이미 합의한 사항은 반복 질문하지 않는다. 코드와 기준 문서가 다를 경우 현황을 확인하고 변경 영향과 필요 결정을 분리한다. 세 문서는 앱 구현 완료나 실제 검증 완료를 뜻하지 않는다. 프로젝트 운영 단계나 주요 의사결정은 사용자 승인 후 갱신한다.

## 저장소 및 책임 경계

| 경로 | 책임 |
| --- | --- |
| `apps/web-ui/` | React/Vite/TypeScript/Tailwind, 화면·제스처·모션·React Router, TanStack Query, 로컬 상태, GraphQL client, WebView bridge adapter |
| `apps/api/` | Fastify/Apollo GraphQL/Prisma MongoDB/Zod, 인증·인가, 데이터·알림 배치, AI, 서버 검증·동시성·기존 계약 |
| `apps/mobile/` | Expo/React Native/iOS Swift Live Activity, WebView host, Native bridge·알림·인증·번들 업데이트 |
| `.github/workflows/`, `scripts/` | 기존 R2/Native 버전 정책, 앱 동기화 및 빌드·배포 스크립트 |

- 기존 `DailyLog.todos`를 단일 원본으로 보고 할 일 UUID 및 집중·휴식·알림 필드/기존 GraphQL 계약을 유지한다. 페이지/생각 기록은 승인된 가산 구조로 확장한다.
- 서버 데이터와 임시 모션 상태를 분리한다. 변환은 서버 원본 저장 및 검증 후 실제 결과에 대응하고, 완료 시점과 animation lifecycle을 데이터 저장 조건으로 혼동하지 않는다.
- Native 직접 집중 mutation과 기존 URL/bridge 메시지를 유지한다. 화면의 현재 페이지가 집중·알림의 유일한 근거가 되지 않도록 한다. capability 없는 구 Native/browser에서도 정상 동작한다.
- 기존 데이터, user 변경, `generated_images/`, `portfolio-images/`의 무관한 자료를 보존한다. 신규 부가 기능 UI를 임의 재도입하거나 기존 데이터를 제거하지 않는다.

## 역할과 참여 조건

메인 에이전트는 Tech Lead / Orchestrator다. 요청 분류, 현재 단계·문서 확인, 업무 계획/배분, 선행 조건, 통합 및 사용자 최종 안내를 맡는다. 프로젝트의 전문 역할은 `.codex/agents/*.toml`에 정의한다.

| 담당자(설정 name) | 책임 | 수정 권한 |
| --- | --- | --- |
| `daylo_product` | PRD, 제품 범위, 완료 기준 | 읽기 전용 |
| `daylo_designer` | UI·UX·디자인·접근성 검토 | 읽기 전용 |
| `daylo_architect` | 모듈 계약·데이터 흐름·호환성 설계 | 읽기 전용 |
| `daylo_frontend` | Web UI, 모션·상태·GraphQL client | 할당된 `apps/web-ui/` |
| `daylo_backend` | API, AI, 데이터·동시성·마이그레이션 코드 | 할당된 `apps/api/` |
| `daylo_mobile` | Native/iOS, WebView bridge·Live Activity·알림 | 할당된 `apps/mobile/` |
| `daylo_devops` | 배포·호환·빌드·회복 절차와 자동화 | 할당된 `.github/workflows/`, `scripts/`, 명시된 설정 |
| `daylo_qa` | 완료 기준 검증·회귀 및 재현 | 할당된 테스트만, 앱 로직 수정 금지 |
| `daylo_reviewer` | 실제 diff의 코드 품질·정확성·회귀 리뷰 | 읽기 전용 |
| `daylo_security` | 인증·인가·개인정보·AI·데이터·인프라의 방어적 보안 검토 | 읽기 전용 |

역할 권한은 작업 지침이다. 실제 tool/sandbox 권한을 확대하거나 변경하지 않는다. 서브에이전트의 역할 설정을 지원하는 실행 환경에서는 해당 custom agent를 실제 호출한다. 현재 실행 환경이 custom 타입 선택을 제공하지 않더라도 실제 서브에이전트에 역할 파일의 지침과 담당 작업을 전달할 수 있으며, 이 경우 native custom 타입으로 로드되었다고 주장하지 않는다. 독립 검토 자체를 호출할 수 없는 환경에서는 그 사실을 보고하고 허용되는 검증으로 대체한다.

### 복잡도 및 협업 순서

- Level 1: 단순 문구·주석·스타일·포맷 → 메인 직접 처리, 불필요한 에이전트·전체 테스트 생략.
- Level 2: 영향이 명확한 기능/버그 → 메인 또는 해당 전문 개발자 1명, 위험에 따른 리뷰.
- Level 3: 다중 모듈 기능·복합 리팩터링 → 필요한 Product/Designer/Architect 검토 → 전문 개발자 → 독립 QA와 Reviewer → 수정·재검증 → 메인 통합.
- Level 4: 데이터 마이그레이션·보안·공통 기반·중요 Native 연동 → Architect 및 관련 전문 개발자·독립 QA/Reviewer/Security 검토. 배포·복구 조건은 필요 시 DevOps와 협의한다.

각 작업은 ID, 목적, 담당 역할, 기준 문서, 선행 작업, 수정 가능 파일, 제외 범위, 입력/기대 결과, 완료 기준, 검증 명령 및 결과 전달 방식으로 구체화한다. 동일 파일/계약을 여러 개발자가 독립 수정하지 않는다. 공유 schema, GraphQL codegen, 공통 날짜 writer 및 navigation/bridge 통합은 담당을 한 명으로 지정하고 계약을 전달한다. 병렬화가 실제 이익이 있는 독립 작업만 동시에 수행하며, 현 실행 환경의 동시 실행 한도를 따른다. 정해진 역할의 필요 검토가 중복되면 통합한다.

구현 후 메인은 독립 QA/Reviewer에게 실제 변경과 완료 기준을 전달한다. 보안 영향이 있으면 Security 검토를 별도로 수행한다. 중요 지적 사항을 담당 개발자에게 수정 요청하고 영향 영역을 재검증한다. 수행하지 않은 리뷰 또는 테스트를 통과로 표시하지 않는다. 주요 문서의 제품/기술 기준을 바꿀 필요가 있으면 사용자에게 이유와 대안 확인을 받는다.

## 적용할 Skills 및 가이드

- Product: `product-ideation`, 요구사항 인터뷰 `grilling` (실제 설치본 확인).
- Designer: `impeccable` (웹/하이브리드 UI), 필요한 경우 현행 브라우저 UI 지침. 게임 앱 전용 스킬을 이름만으로 사용하지 않는다.
- Developer/QA: `tdd` (합의된 AC와 테스트 경계에 적용), 복합 오류는 `diagnosing-bugs`.
- Reviewer: `code-review`의 기준 준수/명세 일치 관점. 실제 diff/승인된 PRD 작업 명세를 사용하고 외부 이슈 등록이나 별도 프로세스를 강제하지 않는다.
- React 구조 변경: `/Users/myeongwu/.codex/guides/react-structure.md`; 기능 코드/주석 작성: `code-comments.md`; 시각적 UI 및 브라우저 확인: `browser-ui.md`. 해당 작업에 필요한 것만 읽는다.
- 스킬의 설치 경로·설명·실제 동작은 작업 시 확인한다. 설치되지 않은 스킬은 동일 목적의 일반 지침으로 대체한다. 사용자 승인 없이 새 Skill, hook, 도구·의존성 또는 전역 설정을 설치하지 않는다.

## 테스트와 완료 기준

| 영역 | 명령 (범위에 맞게 사용) |
| --- | --- |
| API | `pnpm -C apps/api test`, `pnpm -C apps/api build` |
| Prisma | 스키마 변경 시 `pnpm -C apps/api prisma:generate`, 지정된 테스트 DB에서 integration. `prisma:push`는 실제 대상 환경·승인 확인 후에만 실행 |
| Web UI | `pnpm -C apps/web-ui test`, `pnpm -C apps/web-ui lint`, `pnpm -C apps/web-ui build` |
| GraphQL | 계약 변경 시 `pnpm -C apps/web-ui graphql:codegen` (검증된 개발 API/스키마) |
| 핵심 흐름 | `pnpm -C apps/web-ui exec playwright test` (영향 spec/테스트 계정과 환경 선택) |
| Native | `pnpm -C apps/mobile lint`, 필요한 경우 `pnpm native:prepare:web`, `pnpm native:ios:local` 등 기존 `package.json` 스크립트로 시뮬레이터/실기기 확인 |

작업 시작 전 `git status --short`, 관련 코드·직접 의존·관련 테스트만 탐색한다. 최소 유효 검증부터, 주요 데이터/API·인증·브릿지 변경은 관련 단위·통합·타입/lint·E2E/기기 검증을 수행한다. 마이그레이션은 테스트 DB에서 기존 ID·모든 필드·집계·구버전 계약 보존을 비교하고 실제 동시성/롤백을 시험한다. AI 핵심 추출, 원문 보존, 취소·재시도 및 개인정보 검증을 모의 테스트와 승인된 실연동 검증으로 구분한다. 모바일 실제 Flow/Pop/Flip, 모션 감소, 키보드/스크롤/제스처 충돌, iOS Live Activity 및 알림 회귀는 구현 후 확인한다.

운영 DB·실제 사용자 데이터, 운영 API/AI 유료 호출, R2/Cloud Run 배포, 사용자 계정 삭제, 외부 전송 및 복구 곤란한 변경은 사용자 승인, 테스트 환경 및 영향 범위를 확인하기 전에 수행하지 않는다. 비밀키·토큰·AI 원문·개인정보 등 민감한 데이터를 로그·스크린샷·결과 메시지에 남기지 않는다. 보안 검토는 방어적 인가·데이터 보호·설정 및 테스트 범위에 한정하고 공격 실행 또는 exploit 제작을 하지 않는다.

### 결과 전달 형식

각 담당자는 `작업 ID / 담당 / 상태(완료·수정 필요·차단·검증 불가) / 변경 파일·핵심 내용 / 기준 문서·AC / 실제 검증 명령과 결과 / 생략한 검증 및 위험 / 다음 담당 또는 수정 요청`을 전달한다. 검토자의 지적은 중요도·파일/조건·근거·수정 기준을 포함한다. 메인은 실제 검토 결과, 반영 여부, 관련 문서 및 남은 위험을 최종 보고한다. 개발 시작 전 기획/설계 단계의 완료를 사용자와 확인하고, 실제 구현은 승인된 범위부터 진행한다.
