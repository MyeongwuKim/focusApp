# Daylo 프로젝트 작업 지침

공통 개발 절차와 승인·검증 기준은 전역 지침과 `project-workflow.md`를 따른다. 이 문서에는 Daylo의 모듈 경계와 프로젝트별 규칙을 둔다.

## 기준 문서

- `docs/PRD.md`: 제품 방향, 범위, 동작 정책, 기능별 완료 기준(AC-01~AC-12), 현재 워크플로우 단계. 제품 변경·신규 기능 검토 시 먼저 확인한다.
- `docs/DESIGN_SYSTEM.md`: Flow Minimalism, Electric Iris, 화면 정보 구조, Pop·Flow·Flip, 공통 UI·접근성. 화면/상호작용 개발과 디자인 검토 시 확인한다.
- `docs/ARCHITECTURE.md`: 기존 데이터 보존, GraphQL/API·AI·동시성, WebView/Native, 배포·검증. 상태·API·스키마·Native·배포 변경 시 확인한다.
- `docs/IMPLEMENTATION_PLAN.md`: 선행 작업, 구현 진행 상황, 남은 검증과 출시 조건을 확인할 때 참조한다.
- `docs/TROUBLESHOOTING.md`: 유사 증상의 재현 조건과 검증 이력을 찾는다. 실제로 해결·검증한 기술적 문제에 한해 기존 사례를 보완하거나 새로 기록한다.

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

## 담당자와 수정 범위

`.codex/agents/`의 역할별 권한을 따른다. 공유 스키마, 코드 생성, 날짜별 쓰기, 내비게이션·브리지는 영역마다 담당자를 한 명씩 정한다.

| 담당자(설정 name) | 책임 | 수정 권한 |
| --- | --- | --- |
| `daylo_product` | PRD, 제품 범위, 완료 기준 | 읽기 전용 |
| `daylo_designer` | UX·UI, 디자인 시스템, 제스처·모션 및 접근성 설계·검토 | 읽기 전용 |
| `daylo_architect` | 모듈 계약·데이터 흐름·호환성 설계 | 읽기 전용 |
| `daylo_frontend` | 승인된 화면·모션 구현, 상태·GraphQL client와 프론트엔드 테스트 | 할당된 `apps/web-ui/` |
| `daylo_backend` | API, AI, 데이터·동시성·마이그레이션 코드 | 할당된 `apps/api/` |
| `daylo_mobile` | Native/iOS, WebView bridge·Live Activity·알림 | 할당된 `apps/mobile/` |
| `daylo_devops` | 배포·호환·빌드·회복 절차와 자동화 | 할당된 `.github/workflows/`, `scripts/`, 명시된 설정 |
| `daylo_qa` | 실제 사용자 흐름·예외 상황 재현과 수정 후 재검증 | 할당된 테스트만, 앱 로직 수정 금지 |
| `daylo_reviewer` | 실제 diff의 구조·품질·잠재 오류·회귀 검토 | 읽기 전용 |
| `daylo_security` | 인증·인가·개인정보·AI·데이터·인프라의 방어적 보안 검토 | 읽기 전용 |

## 프로젝트 Skills

변경 영역에 해당하는 `.agents/skills/<이름>/SKILL.md`를 읽는다.

| 변경 대상 | 프로젝트 Skill |
| --- | --- |
| WebView 메시지·Live Activity·AppIntent | `daylo-native-bridge` |
| 집중·휴식 전이와 시간 집계 | `daylo-focus-timer` |
| 원문 저장·AI 추출·할 일 변환 | `daylo-thinking-space` |
| 날짜 기록·페이지 상태·미완료 이월 | `daylo-daily-pages` |
| 디자인 시스템·Pop·Flow·Flip·키보드 회귀 | `daylo-ui-regression` |

## 빌드와 검증

| 영역 | 명령 (범위에 맞게 사용) |
| --- | --- |
| API | `pnpm -C apps/api test`, `pnpm -C apps/api build` |
| Prisma | 스키마 변경 시 `pnpm -C apps/api prisma:generate`, 지정된 테스트 DB에서 integration. `prisma:push`는 실제 대상 환경·승인 확인 후에만 실행 |
| Web UI | `pnpm -C apps/web-ui test`, `pnpm -C apps/web-ui lint`, `pnpm -C apps/web-ui build` |
| GraphQL | 계약 변경 시 `pnpm -C apps/web-ui graphql:codegen` (검증된 개발 API/스키마) |
| 핵심 흐름 | `pnpm -C apps/web-ui e2e`에 영향 spec을 지정한다. 테스트 계정과 환경을 확인한다. |
| Native | `pnpm -C apps/mobile lint`, 필요한 경우 `pnpm native:prepare:web`, `pnpm native:ios:local` 등 기존 `package.json` 스크립트로 시뮬레이터/실기기 확인 |

- `apps/mobile/src/features/webui/embeddedWebUiBundle.ts`는 Git에서 제외한 생성물이다. 새로 받은 저장소에서 Metro 단독 실행이나 모바일 타입 검사 전에는 루트에서 `pnpm native:prepare:web`으로 생성한다. 웹 변경은 원본에 반영하고 생성물은 커밋하지 않는다.
- 모바일 lint, 시뮬레이터, 실기기 검증 결과를 구분한다. 데이터 이전은 격리된 테스트 DB에서 기존 ID·필드·집계와 구버전 호환, 동시성, 롤백을 검증한다.
- 운영 DB·실사용자 데이터, 유료 AI 호출, R2·Cloud Run 배포는 대상 환경과 승인 범위를 확인한다. 로그와 캡처에 토큰·AI 원문·개인정보를 남기지 않는다.
