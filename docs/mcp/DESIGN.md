# Daylo MCP 기술 설계안

2026-12-31 · 기준 develop 8b6ef43 · Phase 1 실연동 검증 중 · Phase 2 개발 서버 검증 중

[제품 범위](PRODUCT.md) · [결정·검증·출시 관리](PROGRESS.md) · [기존 아키텍처](../ARCHITECTURE.md)

**공식**은 링크한 원문에서 확인한 요건 또는 지원 기능이다. **현행**은 저장소 기준이다. [D1~D7](PROGRESS.md)은 확정된 방향이다. 그 밖의 구체적인 경로·모델·수치·구현은 Daylo 제안이며 실제 제공자와의 호환성을 검증하기 전에는 적용 완료로 보지 않는다.

## 1. 시스템 경계

**P1 구현 범위** — [MCP 전용 서버](../../apps/api/src/mcp/server.ts)는 기존 API와 별도로 실행한다. 로컬 Prisma Client가 앱 환경 파일을 자동으로 읽는 문제를 피하기 위해 웹 인증은 MongoDB 드라이버로 기존 Prisma User·Account 계약과 고유 인덱스를 검증한다. 기존 앱의 인증·스키마는 변경하지 않았다. P1 개발 서버에서는 [합성 카드](../../apps/api/src/mcp/probe/index.ts)만 선택적으로 노출했다.

**P2 격리 구현** — 기본값은 꺼짐이다. `MCP_CORE_ENABLED=1`에서만 [세 도구](../../apps/api/src/mcp/core/tools.ts)와 [웹 확인](../../apps/api/src/mcp/core/web.ts)을 연다. 합성 심사 계정은 업무 데이터에 접근할 수 없다. `MCP_TIME_ZONE` 기본값은 Asia/Seoul이다. 동의한 시간대가 없거나 바뀐 연결에는 재동의가 필요하다. 준비 링크의 GET은 저장하지 않는다. 같은 계정의 웹 세션에서 선택 검토와 최종 등록을 각각 POST한다. 혼합 요청의 메모는 기본 미선택이며 쓰기 전용 연결에는 기존 제목과의 중복 여부를 반환하지 않는다.

P2 최초 인증 응답은 `tasks:read tasks:create notes:write`를 함께 제안한다. 클라이언트의 기본 범위와 실제 동의 범위를 별도로 확인한다. 갱신으로 권한을 추가하지 않는다.

**P3 격리 검증**

- 앱 세션은 `GET /auth/mcp/connections`와 `POST /auth/mcp/disconnect`에서만 연결을 관리한다. MCP 웹 세션은 `/account`에서 동일한 목록과 연결별 해제를 제공한다. 계정은 검증된 세션에서 가져온다. 해제한 연결의 토큰과 미리보기를 폐기하고 이미 저장한 기록은 보존한다.
- MCP 서버를 먼저 갱신한다. 이전 버전 트래픽·진행 중인 쓰기가 종료되고 유효한 McpAuthorization 소유 문서와 McpIntent의 ownerTag 및 연결별 family 색인이 보완됐는지 확인한 뒤 앱 API와 웹 번들을 순서대로 반영한다. 이전 리비전과 혼용하면 앱에서 기존 연결의 즉시 정리를 보장할 수 없다. 삭제 보호용 McpDeletionGuard의 TTL 인덱스 생성 권한도 먼저 확인한다.
- 웹 탈퇴는 `MCP_WEB_DELETE_ENABLED=0`이 기본이다. 가입과 동시 활성화하지 않는다. [OpenID Connect Core](https://openid.net/specs/openid-connect-core-1_0.html)에 따라 새 인증을 요청하고 서명된 auth_time을 확인한다. 값이 없거나 탈퇴 요청보다 이르면 중단한다. 동일 계정과 세션으로 별도 최종 확인을 해야 한다. 실제 Apple·Google 지원 여부를 검증한 뒤에만 활성화를 검토한다.
- Apple 철회용 자격은 웹 재인증 시에만 최대 5분간 암호화해 두고 최종 확인에서 소비한다. 로컬 삭제 후 외부 철회를 요청하고 일시적 실패 시 한 번 더 시도한다. 실패하면 직접 해제 안내를 제공한다. 앱 탈퇴에는 이 웹 재인증 흐름을 적용하지 않았다.
- MongoDB에서 클라이언트·사용자, 클라이언트·연결별 분 단위 카운터를 함께 적용한다. 조회 60회, 두 준비 도구 합산 15회다. 로그인 시작·최초 인증 요청·인증 실패는 각각 직접 연결 IP당 분당 300회다. 전달 헤더는 신뢰하지 않는다. Cloud Run 프록시에서 여러 사용자가 같은 한도를 공유하는지 공개 전에 검증한다.
- [Cloud Run 요청 시간 제한](https://docs.cloud.google.com/run/docs/configuring/request-timeout) 이후에도 처리가 계속될 수 있다. 웹 응답 연결 종료가 커밋 전에 감지되면 롤백한다. 결과가 불확실할 때는 같은 확인 링크에서 영수증부터 조회한다.

`MCP_CARD_MODE` 기본값은 `off`다. `dry-run`은 웹과 같은 후보를 검토·취소하므로 웹 확인에 영향을 줄 수 있으나 카드에서 할 일과 메모를 쓰지 않는다. `local`은 격리된 로컬 테스트 DB에서만 저장한다. 카드 시안은 메모 단독 요청에도 daylo_review를 거쳐 daylo_confirm 또는 daylo_cancel을 사용한다. 웹과 카드의 확인값은 호환되지 않는다. 실제 호스트에서 D3 채택 기준을 검증하기 전까지 개발 서버에서는 off를 유지한다.

ChatGPT → HTTPS Streamable HTTP → Fastify의 독립 MCP 모듈 → 인증된 사용자 명령 → MongoDB 트랜잭션. 모바일·웹의 기존 GraphQL 계약은 유지한다. MCP에서 GraphQL 임의 실행, 내부 앱 세션 발급, 직접 Prisma로 할 일 배열 덮어쓰기를 허용하지 않는다.

- 공식 [MCP TypeScript SDK](https://modelcontextprotocol.io/docs/sdk) 1.32.3을 사용한다. [전송 규격](https://modelcontextprotocol.io/specification/latest/basic/transports)과 [ChatGPT 연결 가이드](https://developers.openai.com/plugins/deploy/connect-chatgpt)를 대조해 실제 호스트와 협상되는 프로토콜과 SDK 버전을 고정한다. SDK 사용은 자체 선택이다.
- Fastify의 전용 라우트에서 요청 본문을 한 번만 파싱하고 SDK transport와 연결한다. 초기에는 요청 단위 응답과 무상태 처리를 사용한다. 인스턴스 메모리에 grant, 미리보기, 중복 처리 결과를 보관하지 않는다.
- 공통 명령과 검증은 클라이언트 중립으로 유지한다. ChatGPT 카드, 앱 전용 메타데이터, 패키지, 번역은 별도 어댑터다. Claude 등은 별도 client 등록·동의·호환 검증 전까지 허용하지 않는다.

## 2. 인증과 계정 수명주기

### 2.1 현재 코드에서 분리할 부분

| 현행 근거 | 설계 판단 |
|---|---|
| [auth.route.ts](../../apps/api/src/modules/auth/auth.route.ts) 21~58행 | 기존 로그인은 이전 Session 삭제와 푸시 토큰 비활성화를 수행한다. 사용자 조회·생성만 공통화하고 웹에서 signInWithProvider 또는 native 로그인 엔드포인트를 호출하지 않는다. |
| [native-identity.ts](../../apps/api/src/modules/auth/native-identity.ts) | 현재 Google 및 Apple 대상 검증은 네이티브용이다. 서명·issuer·만료 검증 원리는 재사용하되 웹용 audience를 독립 검증한다. 네이티브 허용 목록을 넓히지 않는다. |
| [schema.prisma](../../apps/api/prisma/schema.prisma) | Account의 provider + providerUserId가 유일하다. 하나의 Daylo User를 유지한다. 현재 모바일 경로에는 이메일이 없을 때 대체 값도 존재하므로 이메일은 소유권 증거가 아니다. |
| [write-fence.ts](../../apps/api/src/common/auth/write-fence.ts) | 앱 쓰기는 트랜잭션에서 사용자와 활성 앱 세션을 조건부 갱신한다. 앱 검사를 약화하지 않고 MCP에는 사용자와 활성 grant를 조건부 갱신하는 분기를 추가한다. |
| [auth.route.ts](../../apps/api/src/modules/auth/auth.route.ts) 탈퇴 처리 | 기존 사용자별 삭제 목록을 공통 명령으로 분리한다. 앱은 현행 활성 Session 확인을 유지하고 웹은 별도 재인증 후 실행하며 MCP에 탈퇴 Tool은 제공하지 않는다. |

[app.ts](../../apps/api/src/app.ts)의 기존 보호 범위는 /api/와 /graphql이다. 새 Fastify 플러그인은 기본 거부로 시작한다. 공개 discovery·도메인 검증, 로그인 시작·콜백 및 OAuth 프로토콜 엔드포인트마다 전용 검증을 둔다. /account의 개인 데이터는 WebSession, /mcp 업무 호출은 외부 access token, 앱 설정의 연결 관리는 기존 앱 Session으로만 허용한다. 세 자격을 교차 대입한 6가지 경우 모두 거부해야 한다.

### 2.2 OAuth 인가 서버 후보

| 후보 | 공식 문서에서 확인한 범위 | Daylo 적용 비용과 판정 |
|---|---|---|
| [panva/oidc-provider](https://github.com/panva/node-oidc-provider) · [설정 문서](https://github.com/panva/node-oidc-provider/blob/main/docs/README.md) | OpenID 인증 이력, PKCE, RFC 8707·9207, 영속 adapter | **우선 검증 확정**. Daylo 사용자 ID와 별도 인증 상호작용을 사용하기 좋다. MongoDB adapter의 일회성 소비·만료·grant 전파, 프록시와 본문 처리, 별도 로그인·동의 UI를 검증해야 한다. |
| [Better Auth OAuth Provider](https://better-auth.com/docs/plugins/oauth-provider) | S256, RFC 8707·9207·9728, 등록형 client·CIMD·DCR, 회전 refresh, 동의와 철회 | **대안**. 인증 UI와 제공 기능을 묶기 쉽다. 자체 User·Account·Session과 기존 Prisma 모델의 충돌 및 이중 계정 위험이 있다. 별도 저장 영역에서 기존 userId를 일대일 연결할 수 있어야 채택한다. |

[Dockerfile](../../apps/api/Dockerfile)은 Node 24, [package.json](../../apps/api/package.json)은 ESM·Fastify 5다. README의 이전 런타임 설명보다 실행 파일을 기준으로 한다. oidc-provider 9.16.4(MIT)의 로컬 MongoDB 호환을 검증했다. 실제 ChatGPT 연결과 대안 라이브러리는 미검증이다. 직접 토큰 프로토콜을 구현하지 않는다.

Phase 1 첫 검증은 격리된 환경에서 ① discovery → 등록형 client → S256 → resource 바인딩 ② 인스턴스 교체 후 코드 1회 소비 ③ refresh 회전·재사용 거부 ④ grant 철회 이후 접근 차단 ⑤ 기존 앱 로그인과 푸시 무변경이다. 우선 후보가 실패하면 동일 기준으로 대안을 평가하고 결정 기록을 갱신한다. 두 후보 모두 실패하면 설계를 다시 검토한다.

### 2.3 두 인증 흐름을 분리한다

1. **ChatGPT → Daylo**. ChatGPT는 OAuth client, Daylo는 인가 서버와 MCP 리소스 서버다. [OpenAI 인증](https://developers.openai.com/plugins/build/auth)과 [MCP 인가 규격](https://modelcontextprotocol.io/specification/latest/basic/authorization)에 맞춰 공개 보호 리소스 메타데이터, 인가 서버 discovery, S256, resource 식별자, 권한 오류 challenge를 제공한다. 401에는 WWW-Authenticate와 resource_metadata, 권한 부족에는 필요한 최소 scope를 알린다. Tool 인증 오류의 MCP 응답도 호스트에서 재연결이 되는지 검증한다.
2. **Daylo → Google·Apple**. Daylo 웹은 별도 소셜 로그인 client다. 로그인 요청을 짧은 브라우저 세션과 일회용 state·nonce에 묶고 서버에서 code 교환 및 ID Token 검증을 수행한다. Google에는 PKCE 적용, Apple은 지원하는 웹 응답 방식과 서명된 client secret을 사용한다. 두 OAuth 흐름의 state, callback, 토큰, client ID를 섞지 않는다. 공급자 토큰은 ChatGPT나 MCP 인증 수단으로 전달하지 않는다.
3. **권한 동의**. 검증된 Daylo 계정, 요청 client와 권한, 데이터 처리 목적을 보여 준다. 거절하면 code와 grant를 발급하지 않는다. 로그인 성공만으로 연결하지 않는다. 요청 client와 등록된 redirect URI가 정확히 일치할 때만 응답한다.
4. **코드 교환**. 인가 요청과 토큰 교환의 resource를 정규화된 공개 MCP URI 하나에 고정한다. 등록된 client·redirect·S256 verifier에 묶인 코드를 한 번만 사용한다. 운영 포털의 실제 callback과 개발 연결용 callback을 개별 등록한다. wildcard와 임의 복귀 URL은 금지한다.
5. **접근**. 요청마다 issuer, 대상 리소스, 만료, client, grant, 사용자 활성 상태, Tool scope를 검사한다. Daylo 앱 Bearer와 MCP Bearer는 서로 거부한다. Tool 입력이나 모델이 선언한 userId는 신뢰하지 않는다.

공식 제출은 provided, DCR, CIMD를 지원한다. 최초에는 고정 등록한 provided를 추천한다. 개발용 ChatGPT 연결 화면에서 동일 방식이 가능한지 실측한다. 필요하면 dev 전용 CIMD 호환성을 검토하며 운영에서 등록을 자동 개방하지 않는다. OIDC scope를 광고하면 호스트가 기본 요청할 수 있어 실제 지원하는 항목만 게시한다. Enterprise 도메인 검증용 이메일 제공은 별도 범위다.

#### 첫 연결의 검증 계약

| 구간 | 공식 동작과 Daylo 적용안 | 실패 판정 |
|---|---|---|
| 발견 | 공개 origin을 H로 두고 H/.well-known/oauth-protected-resource/mcp에 resource=H/mcp, authorization_servers=[H]를 게시한다. H/.well-known/oauth-authorization-server에 issuer=H, 실제 endpoints, S256, 지원하는 인증 방식·scope만 게시한다. | 프록시 내부 주소 노출, authorize와 token의 resource 불일치 또는 다른 환경용 토큰 수락 |
| 등록 | provided + client_secret_basic을 먼저 시험한다. 포털과 서버의 방식이 맞아야 하며 secret은 보호된 설정에만 둔다. 개발·운영·변경 심사용 callback은 각각 포털 표시값 그대로 등록한다. | 임의 URI 허용, 장기 client 자격이 토큰과 함께 만료, secret이 ZIP에 포함됨 |
| 리디렉션 | [OpenAI 인증 문서](https://developers.openai.com/plugins/build/auth)의 RFC 9207 지원 방식을 우선한다. authorization_response_iss_parameter_supported=true로 광고하면 성공·오류 리디렉션 모두 iss가 issuer와 문자 단위로 같아야 한다. 미지원 서버는 callback ID별 주소가 배정될 수 있다. | 슬래시 차이, iss 누락, 거절 후 code 발급. 공통 callback을 추정해 하드코딩하지 않는다. |
| 권한 | HTTP 인증 실패는 Bearer challenge, 인증됐으나 권한 부족은 403 insufficient_scope로 구별한다. Tool 단위 연결 유도 시 securitySchemes와 오류 결과의 `_meta["mcp/www_authenticate"]`에 필요한 challenge(error·error_description 포함)를 함께 제공한다. | 유효한 연결 복구 불가, 재로그인 반복, 철회 전 토큰 재사용 성공 |

Daylo의 초기 연결 동의에는 세 권한을 각각 설명하고 Tool마다 필요한 부분만 검사한다. 할 일과 메모를 모두 저장할 때는 두 쓰기 권한을 **동시에** 요구한다. 별도 OAuth scheme 두 개를 대안으로 선언하지 않는다. 메모 권한이 없으면 묵시적으로 빼지 않고 재동의나 메모 제외를 선택하게 한다.

### 2.4 브라우저와 토큰 정책 제안

- 웹 쿠키는 환경·호스트별 분리, Secure, HttpOnly, 짧은 유효기간을 사용한다. 일반 동의·확정 POST에는 CSRF 방어를 적용한다. Apple의 cross-site form_post에서는 Lax 쿠키만 의존하지 않는다. 일회용 state와 전용 단기 상관 쿠키, 서버 트랜잭션으로 요청을 대조하고 인증 후 세션을 교체한다. 인가·코드·확인 화면은 no-store로 처리한다.
- 인가 코드는 60초, access token은 15분, refresh는 필요 시에만 발급하고 미사용 30일 만료를 제안한다. 자동 갱신만으로 무기한 유지되지 않도록 grant는 최초 동의 후 90일 절대 만료를 제안한다. 회전해도 이 기한은 늘리지 않는다. opaque 토큰과 서버 조회를 우선 검토한다. 무작위 토큰 원문을 로그나 업무 DB에 보관하지 않는다. adapter의 민감 페이로드는 암호화한다. JWT 선택 시에도 활성 grant를 검사한다.
- refresh는 원자적으로 회전하고 재사용 감지 시 해당 family를 무효화한다. 병렬 갱신, 응답 유실, 연결 해제, 재연결을 검증한다. 인가 서버의 token·grant와 업무 쓰기의 권한 레코드를 명시적으로 매핑한다. 폐기 시 업무 grant를 먼저 닫고 인가 서버 정리가 지연되어도 접근을 거부한다.
- Daylo 설정과 웹 관리 페이지에서 해제하는 즉시 해당 연결의 grant, 토큰, 미완료 요청을 폐기한다. 앱 로그아웃·소셜 로그인·다른 연결에는 영향을 주지 않는다. ChatGPT 측 연결 삭제가 서버에 항상 통지된다고 가정하지 않는다. 실제 revocation 호출 여부, 미통지 시 Daylo 직접 철회 안내와 만료 정책을 검증한다.

### 2.5 소셜 계정 일치와 가입

**Google** — [Google OIDC](https://developers.google.com/identity/openid-connect/openid-connect)에 따라 검증한 sub를 providerUserId로 사용한다. 동일 프로젝트에 웹용 client를 별도 등록하고 iss, aud, 필요 시 azp, nonce, exp를 검증한다. 이메일 변경·동일 이메일 타 공급자·잘못된 client를 별도로 테스트한다.

**Apple** — [웹 환경 준비](https://developer.apple.com/documentation/signinwithapple/configuring-your-environment-for-sign-in-with-apple)에는 Apple 로그인을 사용하는 기존 App Store 앱 요건이 있다. TestFlight만으로 충족된다고 판단하지 않는다. [Services ID 설정](https://developer.apple.com/help/account/capabilities/configure-sign-in-with-apple-for-the-web/)과 [앱 그룹 설정](https://developer.apple.com/help/account/capabilities/group-apps-for-sign-in-with-apple/)에 따라 기존 Daylo 개발팀에서 웹 Services ID를 기존 운영 앱이 속한 올바른 primary App ID에 연결하고 도메인·반환 URL을 등록한다. [native.config.json](../../apps/mobile/native.config.json)의 운영 번들 com.myeongwu.focushybrid와 테스트 번들 com.myeongwu.focushybrid.t를 혼동하지 않는다. 실제 primary 지정·앱 이전 이력은 포털 확인 전 미정이다.

- 비공개 릴레이 이메일, 이름·이메일 미반환, 재로그인, 웹 가입 후 앱 로그인, 앱 가입 후 웹 로그인에서 동일한 (apple, sub)와 Daylo userId인지 합성 테스트 계정으로 대조한다. 원본 식별자를 증빙에 남기지 않는다. 그룹 설정만으로 성공 판정하지 않는다.
- 기존 계정이 있으면 그 계정을 사용한다. 처음 보는 sub이면 자동 가입하지 않고 기존 사용자와 신규 가입을 분기한다. 과거 사용자라고 답하거나 이메일 충돌·그룹 불일치가 있으면 생성 중단. 기존 방식으로 재인증 후 양쪽 신원을 증명하는 별도 연결 절차가 승인되기 전에는 병합하지 않는다. 식별자가 달라지고 이메일도 숨겨졌다면 동일인 자동 판별이 불가능하다. 계정 일치 검증에 실패한 공급자의 가입은 차단한다.
- 신규 사용자는 약관·개인정보 안내와 가입 의사를 확인한 뒤 User와 Account를 한 트랜잭션에서 생성한다. 동시 가입은 유니크 충돌 시 동일 provider+sub를 재조회한다. User.email이 필수·유일하므로 이메일 미반환 시 기존 내부 대체값 정책을 따르고 화면·연락처로 노출하지 않는다. 현행 모바일은 미등록 sub로 자동 가입할 수 있어 웹→앱 검증 실패도 해당 제공자의 출시 차단 사유다. 가입 후 연동 거절 시 외부 grant는 없고 웹에서 계정 삭제가 가능하다.
- 웹 탈퇴는 현재 계정의 provider+sub와 일치하는 일회성 재인증 증명과 별도 최종 확인 후 사용자 접근을 즉시 차단한다. 기존 삭제 목록에 웹 세션·인가 코드·grant·토큰·확인 요청·영수증·출처를 추가한다. Apple은 [TN3194](https://developer.apple.com/documentation/technotes/tn3194-handling-account-deletions-and-revoking-tokens-for-sign-in-with-apple)에 따라 철회 가능한 공급자 자격의 암호화 보관·재인증·폐기 경로를 검토한다. 현행 앱은 identityToken만 받고 Account에 철회용 토큰을 저장하지 않는다. 웹은 코드 교환 시 철회 자격을 분리 보관하고 기존 사용자는 재인가로 확보를 시도한다. 확보할 수 없어도 로컬 삭제와 수동 철회 안내를 진행한다. 외부 철회 실패 시 로컬 삭제를 무기한 막지 않고 최소한의 재시도 정보와 수동 안내, 파기 기한을 정한다.
- 웹 탈퇴와 grant 발급·갱신·저장 모두 같은 User 문서를 조건부 갱신한다. 탈퇴가 먼저 커밋되면 지연된 콜백으로 계정·세션을 다시 만들지 않는다. 탈퇴 전 시작한 인가 요청을 폐기하고, 신규 가입은 새 로그인과 명시적 동의로만 시작한다.

## 3. Tool 계약과 명시적 확인

### 3.1 모델 공개 Tool과 카드 전용 Tool

| Tool | 입력과 반환 | scope | readOnly / destructive / openWorld |
|---|---|---|---|
| list_tasks | 절대 날짜 범위·상태·cursor → 날짜·페이지·제목·예정 시각·완료 여부·다음 cursor | tasks:read | true / false / false |
| prepare_note | 사용자가 선택한 문구·작성일·시간대 → 확인 요청과 만료 시각 | notes:write | false / false / false |
| prepare_tasks | 할 일 후보, 대상 날짜, 명시적으로 요청한 선택 메모 → 선택 가능한 미리보기와 만료 시각 | tasks:create, 메모 포함 시 notes:write도 필요 | false / false / false |
| review_tasks (카드 전용) | 준비 ID·버전·선택 ID·메모 포함 여부 → 최종 요약과 선택에 묶인 확인값 | confirm_tasks와 동일 | false / false / false |
| confirm_tasks (카드 전용) | 준비 ID·버전·선택 ID·메모 포함 여부·일회성 확인값 → 저장 결과 | tasks:create, 메모 포함 시 notes:write도 필요 | false / false / false |
| confirm_note (카드 전용) | 준비 ID·버전·일회성 확인값 → 저장 결과 | notes:write | false / false / false |

앞의 세 Tool만 모델에 공개한다. 준비는 임시 상태만 만들고, 확정은 승인한 신규 항목만 추가한다. [공식 지침](https://developers.openai.com/plugins/plugin-guidelines)에 따라 실제 동작과 annotations를 제출 전에 재검토한다. 기존 메모 읽기, 임의 사용자 지정, 범용 명령 실행은 없다.

### 3.2 D3 · 카드 확정의 지원 범위와 저장 절차

**공식 문서·SDK 확인(2026-12-28)**

- [OpenAI UI 가이드](https://developers.openai.com/plugins/build/chatgpt-ui)의 인라인 카드와 MCP Apps 브리지에서 `@modelcontextprotocol/ext-apps`의 `App.callServerTool`로 `tools/call`을 보낼 수 있다. [SDK 릴리스](https://github.com/modelcontextprotocol/ext-apps/releases/tag/v2.2.0)와 공식 예제를 대조했다. 실제 호스트와 호환되는 패키지 버전은 P1에서 고정한다.
- [참조 문서](https://developers.openai.com/plugins/reference)에 따라 준비 Tool의 `_meta.ui.resourceUri`로 전용 UI를 연결한다. 카드 전용 Tool의 `_meta.ui.visibility: ["app"]`은 모델 노출을 제한한다. 준비 결과의 `_meta`는 카드에만 전달된다. [변경 이력](https://developers.openai.com/plugins/changelog)상 구형 visibility 필드는 폐기 예정이며 승인 대상 입력은 승인 이후 도착할 수 있다.
- ChatGPT의 승인 빈도는 사용자·워크스페이스 정책에 따라 다르다. [보안 지침](https://developers.openai.com/plugins/guides/security-privacy)에 따라 플랫폼의 승인·거절을 존중한다. 모든 추가 작업에서 승인창이 뜬다는 보장이나 서버가 검증할 수 있는 개별 클릭 서명은 확인하지 못했다. UI 호출 지원은 문서로 확인했으며 실제 기기에서의 안전성은 미검증이다.

**Daylo 저장 계약**

1. 준비 시 OAuth 사용자·grant·등록 client·환경·연산·시간대·페이지·날짜별 revision과 검증한 후보를 묶어 무작위 intentId, 버전, 항목 ID를 발급한다. 암호화한 후보는 10분 보관 제안. 기존 메모를 읽지 않고 업무 데이터는 쓰지 않는다. 메모 단독은 준비 시, 할 일은 review_tasks에서 선택을 검증한 뒤 일회성 난수를 발급한다. 후보와 최종 선택 fingerprint에 묶어 해시로 보관한다. 카드 전용 결과 `_meta`에만 원값을 전달하고 대화·일반 출력·URL·로그·영속 위젯 상태에 넣지 않는다. OAuth 토큰은 UI에 전달하지 않는다.
2. 카드에 서버가 검증한 후보를 텍스트로 안전하게 표시한다. 모델 문구·자동 이벤트·화면 복원·렌더링은 등록을 유발하지 않는다. ‘선택 확인’을 누르면 review_tasks가 업무 데이터 저장 없이 선택을 고정한다. 서버의 최종 요약을 표시하고 선택 변경 시 다시 검토한다. 최신 검토 버전만 허용하고 내용 편집 시 새 후보를 준비한다. 사용자가 명시적으로 등록할 때만 해당 확정 Tool을 호출한다. 플랫폼 승인을 우회하거나 거절 뒤 웹으로 재시도하지 않는다.
3. 서버는 매번 활성 사용자·grant·client·scope와 후보 소유권·종류·버전·만료·확인값을 검사한다. 선택 ID는 중복 없는 후보 부분집합이어야 하며 할 일은 한 건 이상, 메모는 준비된 문구와 권한이 있을 때만 허용한다. 새 제목·사용자 ID·confirmed 필드는 거부한다. 서버 보관 원본으로 최종 선택을 재구성하고 확인값에 묶인 선택과 대조한다. 취소·철회·후보 교체 시 이전 요청을 무효화하고 TTL과 별도로 만료를 검사한다.
4. 선택 fingerprint, 확인값 소비, 날짜별 쓰기와 영수증을 한 트랜잭션으로 처리한다. 응답 유실 시 같은 채널의 인증·소유권과 동일 요청 증명을 재검사하고 영수증부터 확인한다. 일치하면 기존 결과만 반환하고 다른 선택은 충돌로 거부한다. 영수증이 없을 때만 활성 후보와 미사용 확인값을 요구한다. 성공 후 건수·생성 ID·메모 저장 여부만 돌려준다. 결과가 불명확하면 재등록이나 웹 전환을 보류한다.
5. **웹 대체**는 카드 미지원 또는 해당 환경에서 아래 조건을 입증하지 못한 경우에만 사용한다. 불투명 ID만 가진 링크의 GET은 저장하지 않는다. 동일 계정 WebSession과 활성 grant를 대조한 뒤 후보를 다시 표시한다. 카드 확인값을 폐기하고 웹 전용 일회성 값과 CSRF를 검증한 POST로 같은 저장 명령을 호출한다. 채널 전환과 확정이 경합해도 intent당 결과는 하나다. 다른 사용자·권한 부족·변조는 거부하고 데이터 충돌은 재검토한다.

**채택 기준** — P1에서 합성 후보와 무저장 응답으로 브리지를 시험하고 P4에서 실제 ChatGPT 모바일·데스크톱으로 재검증한다. 앱 전용 Tool의 모델 비노출, 확인값의 모델·대화 비노출 및 안전한 왕복, 승인 설정별 명시적 조작, 취소·재생·다른 계정·다른 client 차단, 정상 선택 1회 저장을 입증한다. 확인값은 특정 선택에 대한 카드 데이터 보유만 나타낸다. 카드 코드는 검토한 정적 번들로 고정하고 CSP로 외부 통신을 제한한다. 직접 요청을 위조할 수 있는 신뢰되지 않은 클라이언트에는 카드 확정을 열지 않는다. 등록된 호스트와 격리된 UI를 신뢰할 수 없거나 검증이 실패하면 해당 환경의 서버 측 카드 확정을 끄고 웹을 사용한다. 단순 사용자 에이전트·호스트 헤더·위젯 ID만으로 신뢰하지 않는다.

### 3.3 멱등성과 정합성

- **준비 재시도**. JSON-RPC id, 모델이 새로 만든 UUID, 프롬프트, 제목 단독을 영구 키로 쓰지 않는다. 같은 사용자의 동일 grant·연산·정규화된 입력에 서버 비밀키 기반 fingerprint를 계산하고 활성 준비 요청을 원자적으로 재사용한다. 배열 순서·의도적인 동일 제목 두 건·생략된 시간과 자정·메모 포함 여부를 구분한다. 날짜·시간대는 최초 준비 때 고정한다. 활성 키는 환경·client까지 포함해 유일 인덱스로 보호한다. 만료 후 TTL 삭제가 지연돼도 조건부 교체하고 경합에서 진 요청은 승자의 후보를 반환한다. 서버가 발급한 intentId를 웹·카드와 모든 확정 재시도에 그대로 전달한다.
- **확정 재시도**. 환경·userId·grantId·연산·intentId에 유니크 제약을 둔다. 같은 키와 같은 선택에는 동일 UUID 목록과 결과를 반환한다. 같은 키에 다른 payload는 거부한다. 성공 영수증은 24시간 보존 제안. 이후 만료된 ID는 새 저장으로 해석하지 않는다. 완료 직후 모델이 같은 문구로 새 요청을 만들어도 최근 동일 건을 안내하고 의도적 재등록만 새 확인으로 허용한다. 호스트가 안정적인 요청 ID를 보장한다고 가정하지 않는다. 새 대화의 동일 문구가 동일 의도인지는 서버가 단정할 수 없다.
- **쓰기 경계**. 사용자와 grant를 유효·미철회·필요 scope 조건으로 같은 트랜잭션에서 실제 갱신하고, 기존 사용자 쓰기 보호와 직렬화한다. 철회가 먼저 커밋되면 쓰기 거부, 먼저 커밋된 기록은 해제 시 유지한다. 동시 요청은 intent 상태·영수증 유니크 제약으로 승자를 한 건으로 제한한다. 트랜잭션 결과가 불명확하면 영수증부터 조회한다. 일시적 DB 충돌만 횟수를 제한해 재시도하고 사용자 데이터 변경은 재확인한다.
- **업무 데이터**. [addTodos](../../apps/api/src/modules/daily-log/daily-log.service.ts)는 upsert 후 새 항목을 만든다. [replaceTodos·updateRevision](../../apps/api/src/modules/daily-log/daily-log.repository.ts) 및 [원문 저장](../../apps/api/src/modules/thought/thought.repository.ts)의 저장 계약을 [날짜별 저장](../../apps/api/src/mcp/core/tasks.ts)과 [메모 저장](../../apps/api/src/mcp/core/notes.ts)에 적용했다. MCP 전용 MongoDB 세션으로 [확정](../../apps/api/src/mcp/core/intents.ts) 전체를 감싸고 페이지 정규화와 알림 계산을 공유한다. 앱 환경 로더와 AI 경로를 분리하기 위해 Prisma 저장소는 테스트에서만 로드한다. 양쪽 quota와 일지 필드 규칙이 달라지지 않도록 계약 변경 시 호환 테스트를 함께 갱신한다. 독립 트랜잭션을 순차 호출하지 않는다. 날짜별 revision과 페이지 존재를 재검사하고 없는 일지는 미존재 조건으로 생성한다. 여러 날은 날짜순으로 처리한다. 할 일·선택 메모·출처·영수증을 모두 커밋하거나 전부 롤백한다. 메모의 clientRecordId는 요청에 고정한다. 알림 예정 시각은 같은 트랜잭션에서 기존 계산 함수와 NOTIFICATION_BATCH_TIMEZONE으로 갱신한다. MCP는 알림을 발송하지 않는다.
- **기존 동작과 차이**. 현행 addTodos는 같은 날짜의 앞뒤 공백 제거·소문자화된 동일 제목을 시각과 무관하게 건너뛰고 첫 페이지에 넣는다. 초기 MCP도 첫 페이지를 표시하되 중복 후보를 사전에 알려 사용자가 유지한 항목은 각각 생성하는 안을 제안한다. 앱 정책은 유지한다. 선택 ID와 생성 UUID가 일대일로 맞지 않으면 전체 롤백한다. 과거 revision 누락·null도 기존 저장소 조건으로 비교한다. 메모 저장량만 기존 한도에 반영하며 AI 사용량은 늘리지 않는다.
- **출처**. 기존 UUID에 연결된 선택적 출처 정보만 상세에서 읽는다. 구버전 writer가 배열을 교체할 때 유실되지 않는지 검증하고 필요 시 userId + todoId 별도 매핑을 사용한다. 대화 ID와 대화 원문은 보관하지 않는다.
- **시간과 한도**. 연결 때 확인한 IANA 시간대로 상대 날짜를 고정하고 dateKey, HH:mm과 UTC 예정 시각을 대조한다. 모호한 날짜·DST 결손·중복 시각은 재질문한다. 기본 첫 페이지, 최대 20개·조회 31일·메모 8,000자 이내 제안. 기존 도메인 한도를 더 엄격하게 적용한다. 날짜별 반복 생성은 [활성 날짜 진입](../../apps/web-ui/src/features/planning/useRecurringDate.ts) 때 발생한다. 초기 조회는 저장된 항목만 반환하고 아직 생성되지 않은 반복 일정 제외를 알린다. 조회가 일지나 반복 건을 생성하면 실패다.

## 4. 모델 호출 차단과 앱 동기화

- [원문 저장](../../apps/api/src/modules/thought/thought.repository.ts)의 saved 경로와 검증된 할 일 조회·추가 명령만 허용한다. [extractThought](../../apps/api/src/modules/thought/thought-extraction.ts), convert·claim·기존 AI 결과 confirm, planning.intent, breakdown-ai, later-ai, replay-ai, recap-ai, 통계 해설·동기부여·필기 인식은 의존성에서 제외한다. 서버가 ChatGPT 초안을 기존 AI 결과로 위조하지 않는다.
- MCP 모듈에는 모델 클라이언트와 API 키가 없는 좁은 서비스 객체만 주입한다. CI에서 전이 의존성 금지 규칙과 외부 호출 감시를 함께 검증한다. 기존 직접 fetch 경로까지 포함한다. MCP 요청과 그 후속 작업에 AI 금지 정책을 전파하고, 모델 호출 게이트에서 거부한다. 요청이 유발한 알림·비동기 작업까지 추적한다. 단순히 키를 지운 테스트만으로 통과시키지 않는다.
- 테스트는 더미 키가 있는 환경과 없는 환경에서 수행한다. 네트워크는 격리하고 모델 호출 시도·AI quota 소비·AI 작업 예약 모두 0건, 기존 앱의 명시적 정리는 mock 호출 1건을 기대한다. 앱과 MCP 동시 요청에서 정책이 섞이면 차단한다. 같은 Fastify 프로세스의 키 물리적 격리는 불가능하다. 운영에서는 키 없는 MCP 전용 Cloud Run 서비스로 분리한다. 차단을 입증하지 못하면 공개하지 않는다.
- [실행 상태 쿼리](../../apps/web-ui/src/features/daylo/dayloExecutionQuery.ts)의 focus 재조회와 버전 보호를 유지한다. 앱 복귀·세션 복원·날짜 진입·보관함 진입 시 현재 사용자 범위의 날짜, 페이지, 활동 요약, 미정리 메모 쿼리를 선별 갱신한다. WebView의 foreground 전달과 visibilitychange가 겹치면 요청을 합친다. [Native](../../apps/mobile/app/index.tsx)와 [Web](../../apps/web-ui/src/App.tsx)에 이미 RN_APP_STATE_CHANGED가 있다. 날짜·월·통계 갱신을 재사용하고 dateKey가 없어 조기 반환하는 경우에도 보관함을 먼저 무효화한다. 늦게 온 이전 사용자 응답이나 낮은 revision은 버리고 오프라인 초안과 타이머는 덮어쓰지 않는다. 계속 열린 화면에 실시간 반영을 약속하지 않는다.

## 5. 인프라와 운영 경계

| 항목 | 개발 | 운영 |
|---|---|---|
| 호스트 예시 | mcp-dev.example.com | mcp.example.com |
| 단일 호스트 경로 | /mcp, /oauth/*, /account/*, /.well-known/* | 동일 경로, 운영 전용 issuer·resource |
| 데이터·비밀 | 격리 DB, 테스트 client, 개발 서명키 | 별도 DB·키·세션·client·등록 callback |
| 배포 | 기존 Fastify 이미지에서 MCP 전용 실행 설정 검증 | 별도 승인 후 동일 이미지의 MCP 전용 Cloud Run 서비스 |

**D4 배포 결정** — 코드와 도메인 명령은 기존 apps/api에서 공유한다. 환경별로 일반 사용자의 앱과 MCP는 같은 Daylo DB를 사용하고 개발과 운영 DB는 분리한다. MCP 실행 시 OAuth·웹 확인·MCP 라우트만 등록한다. [환경 설정](../../apps/api/src/config/env.ts)상 OPENAI_API_KEY는 선택값이다. 키 주입과 해당 Secret 접근 권한을 없애고, 외부 통신은 소셜 인증 등 필수 목적지만 허용한다. 앱 AI API·작업 큐로 우회하지 못하도록 한다. 기존 앱 서비스에는 MCP 공개 라우트를 켜지 않는다. 심사 계정은 서버가 지정한 격리된 합성 데이터 영역으로만 연결한다. 추가 서비스 비용·트래픽 제어·DB 연결 한도는 배포 전 검증한다.

호스트는 예시다. 실제 보유 도메인, DNS, 기존 HTTPS 라우팅, 인증서, Cloud Run 리전·서비스·ingress, Cloud Build 트리거, MongoDB 트랜잭션 지원·인덱스, 소셜 등록값은 미확인이다. [배포 구조](../../apps/api/README.md)와 [앱 배포 정책](../ARCHITECTURE.md)을 따른다. 저장소의 GitHub Actions는 R2 웹 번들·네이티브 버전·알림용이다. API 배포 트리거는 저장소에 없다.

- 운영은 기존 HTTPS 프런트가 있다면 우선 재사용한다. 없다면 [Cloud Run 공식 도메인 안내](https://cloud.google.com/run/docs/mapping-custom-domains)에 따라 외부 Application Load Balancer + serverless NEG를 검토한다. 미리보기인 직접 도메인 매핑에 의존하지 않는다. 고정비 확인 전 생성하지 않는다.
- 허용된 host와 경로만 노출한다. 프록시 신뢰 범위, Origin이 있을 때 허용 목록, Authorization 전달, 요청 크기·시간 제한, 인증 응답 캐시 금지, 원본 주소 우회 여부를 확인한다. 환경 간 issuer·audience·키를 교차 거부한다.
- 사용자별 조회 분당 60회·준비 15회 제안. 인증 전 IP, 이후 grant·사용자·client 조합으로 제한한다. 여러 인스턴스에서 공유되는 카운터, 429와 Retry-After, 대량 조회 제한, 본문 크기와 페이지 한도를 검증한다. 기록에 포함된 지시는 데이터로만 취급한다.
- Fastify·Sentry·프록시와 Cloud Logging 전체에서 토큰·쿠키·code·URL 쿼리·메모·할 일·개인 식별정보가 빠지는지 합성 데이터로 점검한다. 지표는 무작위 추적 ID, Tool, 오류 분류, 지연, 재시도, 중복 차단, AI 호출 시도 수로 제한한다. 제안 보관 기간은 비식별 운영 로그 30일이다.
- 호환 API와 인덱스 → dev Tool → 웹 연결 관리 → 검증 → 승인된 운영 순서로 진행한다. 이전 writer와 신규 writer 간 쓰기 보호를 검증한다. 장애 시 MCP 쓰기 플래그부터 끄고 기존 앱을 유지한다. 이미 승인된 쓰기 결과를 일괄 삭제하지 않는다. 공개 Tool 변경 절차는 [진행 문서](PROGRESS.md)에서 관리한다.
