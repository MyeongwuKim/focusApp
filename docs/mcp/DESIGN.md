# Daylo MCP 기술 설계안

2026-12-27 · 기준 develop 0843fbe · 구현 전 검토본

[제품 범위](PRODUCT.md) · [결정·검증·출시 관리](PROGRESS.md) · [기존 아키텍처](../ARCHITECTURE.md)

**공식**은 링크한 원문에서 확인한 요건 또는 지원 기능이다. **현행**은 저장소 기준이다. 이외의 경로·모델·수치·구현은 Daylo 제안이며 실제 제공자와의 호환성을 검증하기 전에는 적용 완료로 보지 않는다.

## 1. 시스템 경계

ChatGPT → HTTPS Streamable HTTP → Fastify의 독립 MCP 모듈 → 인증된 사용자 명령 → 기존 서비스·저장소 → Prisma MongoDB. 모바일·웹의 기존 GraphQL 계약은 유지한다. MCP에서 GraphQL 임의 실행, 내부 앱 세션 발급, 직접 Prisma로 할 일 배열 덮어쓰기를 허용하지 않는다.

- 공식 [MCP TypeScript SDK](https://modelcontextprotocol.io/docs/sdk)를 우선 검토한다. [전송 규격](https://modelcontextprotocol.io/specification/latest/basic/transports)과 [ChatGPT 연결 가이드](https://developers.openai.com/plugins/deploy/connect-chatgpt)를 대조해 실제 호스트와 협상되는 프로토콜과 SDK 버전을 고정한다. SDK 사용은 자체 선택이다.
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
| [auth.route.ts](../../apps/api/src/modules/auth/auth.route.ts) 탈퇴 처리 | 기존 사용자별 삭제 목록을 공통 명령으로 분리한다. 앱과 웹은 각각 재인증한 사용자로 실행하며 MCP에 탈퇴 Tool은 제공하지 않는다. |

### 2.2 OAuth 인가 서버 후보

| 후보 | 공식 문서에서 확인한 범위 | Daylo 적용 비용과 판정 |
|---|---|---|
| [panva/oidc-provider](https://github.com/panva/node-oidc-provider) · [설정 문서](https://github.com/panva/node-oidc-provider/blob/main/docs/README.md) | PKCE, RFC 8707, 영속 adapter, Fastify 5 마운트 예시 | **우선 후보**. Daylo 사용자 ID와 별도 인증 상호작용을 사용하기 좋다. MongoDB adapter의 일회성 소비·만료·grant 전파, 프록시와 본문 처리, 별도 로그인·동의 UI를 검증해야 한다. |
| [Better Auth OAuth Provider](https://better-auth.com/docs/plugins/oauth-provider) | S256, resource indicators, 등록형 client·CIMD·DCR, 회전 refresh, 동의와 철회, discovery | **대안**. 인증 UI와 제공 기능을 묶기 쉽다. 자체 User·Account·Session과 기존 Prisma 모델의 충돌 및 이중 계정 위험이 있다. 별도 저장 영역에서 기존 userId를 일대일 연결할 수 있어야 채택한다. |

[Dockerfile](../../apps/api/Dockerfile)은 Node 24, [package.json](../../apps/api/package.json)은 ESM·Fastify 5다. README의 이전 런타임 설명보다 실행 파일을 기준으로 한다. 두 라이브러리의 기능은 문서상 확인했으며 버전별 Node 지원, 라이선스·유지보수, MongoDB 호환, OpenAI 연결은 미검증이다. 직접 토큰 프로토콜을 구현하지 않는다.

Phase 1 첫 검증은 격리된 환경에서 ① discovery → 등록형 client → S256 → resource 바인딩 ② 인스턴스 교체 후 코드 1회 소비 ③ refresh 회전·재사용 거부 ④ grant 철회 이후 접근 차단 ⑤ 기존 앱 로그인과 푸시 무변경이다. 우선 후보가 실패하면 동일 기준으로 대안을 평가하고 결정 기록을 갱신한다. 두 후보 모두 실패하면 설계를 다시 검토한다.

### 2.3 두 인증 흐름을 분리한다

1. **ChatGPT → Daylo**. ChatGPT는 OAuth client, Daylo는 인가 서버와 MCP 리소스 서버다. [OpenAI 인증](https://developers.openai.com/plugins/build/auth)과 [MCP 인가 규격](https://modelcontextprotocol.io/specification/latest/basic/authorization)에 맞춰 공개 보호 리소스 메타데이터, 인가 서버 discovery, S256, resource 식별자, 권한 오류 challenge를 제공한다. 401에는 WWW-Authenticate와 resource_metadata, 권한 부족에는 필요한 최소 scope를 알린다. Tool 인증 오류의 MCP 응답도 호스트에서 재연결이 되는지 검증한다.
2. **Daylo → Google·Apple**. Daylo 웹은 별도 소셜 로그인 client다. 로그인 요청을 짧은 브라우저 세션과 일회용 state·nonce에 묶고 서버에서 code 교환 및 ID Token 검증을 수행한다. Google에는 PKCE 적용, Apple은 지원하는 웹 응답 방식과 서명된 client secret을 사용한다. 두 OAuth 흐름의 state, callback, 토큰, client ID를 섞지 않는다. 공급자 토큰은 ChatGPT나 MCP 인증 수단으로 전달하지 않는다.
3. **권한 동의**. 검증된 Daylo 계정, 요청 client와 권한, 데이터 처리 목적을 보여 준다. 거절하면 code와 grant를 발급하지 않는다. 로그인 성공만으로 연결하지 않는다. 요청 client와 등록된 redirect URI가 정확히 일치할 때만 응답한다.
4. **코드 교환**. 인가 요청과 토큰 교환의 resource를 정규화된 공개 MCP URI 하나에 고정한다. 등록된 client·redirect·S256 verifier에 묶인 코드를 한 번만 사용한다. 운영 포털의 실제 callback과 개발 연결용 callback을 개별 등록한다. wildcard와 임의 복귀 URL은 금지한다.
5. **접근**. 요청마다 issuer, 대상 리소스, 만료, client, grant, 사용자 활성 상태, Tool scope를 검사한다. Daylo 앱 Bearer와 MCP Bearer는 서로 거부한다. Tool 입력이나 모델이 선언한 userId는 신뢰하지 않는다.

공식 제출은 provided, DCR, CIMD를 지원한다. 최초에는 고정 등록한 provided를 추천한다. 개발용 ChatGPT 연결 화면에서 동일 방식이 가능한지 실측한다. 필요하면 dev 전용 CIMD 호환성을 검토하며 운영에서 등록을 자동 개방하지 않는다. OIDC scope를 광고하면 호스트가 기본 요청할 수 있어 실제 지원하는 항목만 게시한다. Enterprise 도메인 검증용 이메일 제공은 별도 범위다.

### 2.4 브라우저와 토큰 정책 제안

- 웹 쿠키는 환경·호스트별 분리, Secure, HttpOnly, 짧은 유효기간을 사용한다. 일반 동의·확정 POST에는 CSRF 방어를 적용한다. Apple의 cross-site form_post에서는 Lax 쿠키만 의존하지 않는다. 일회용 state와 전용 단기 상관 쿠키, 서버 트랜잭션으로 요청을 대조하고 인증 후 세션을 교체한다. 인가·코드·확인 화면은 no-store로 처리한다.
- 인가 코드는 60초, access token은 15분, refresh는 필요 시에만 발급하고 미사용 30일 만료를 제안한다. 자동 갱신만으로 무기한 유지되지 않도록 grant는 최초 동의 후 90일 절대 만료를 제안한다. 회전해도 이 기한은 늘리지 않는다. opaque 토큰과 서버 조회를 우선 검토한다. 무작위 토큰 원문을 로그나 업무 DB에 보관하지 않는다. adapter의 민감 페이로드는 암호화한다. JWT 선택 시에도 활성 grant를 검사한다.
- refresh는 원자적으로 회전하고 재사용 감지 시 해당 family를 무효화한다. 병렬 갱신, 응답 유실, 연결 해제, 재연결을 검증한다. 인가 서버의 token·grant와 업무 쓰기의 권한 레코드를 명시적으로 매핑한다. 폐기 시 업무 grant를 먼저 닫고 인가 서버 정리가 지연되어도 접근을 거부한다.
- Daylo 설정과 웹 관리 페이지에서 해제하는 즉시 해당 연결의 grant, 토큰, 미완료 요청을 폐기한다. 앱 로그아웃·소셜 로그인·다른 연결에는 영향을 주지 않는다. ChatGPT 측 연결 삭제가 서버에 항상 통지된다고 가정하지 않는다. 실제 revocation 호출 여부, 미통지 시 Daylo 직접 철회 안내와 만료 정책을 검증한다.

### 2.5 소셜 계정 일치와 가입

**Google** — [Google OIDC](https://developers.google.com/identity/openid-connect/openid-connect)에 따라 검증한 sub를 providerUserId로 사용한다. 동일 프로젝트에 웹용 client를 별도 등록하고 iss, aud, 필요 시 azp, nonce, exp를 검증한다. 이메일 변경·동일 이메일 타 공급자·잘못된 client를 별도로 테스트한다.

**Apple** — [웹 환경 준비](https://developer.apple.com/documentation/signinwithapple/configuring-your-environment-for-sign-in-with-apple)에는 Apple 로그인을 사용하는 기존 App Store 앱 요건이 있다. TestFlight만으로 충족된다고 판단하지 않는다. [Services ID 설정](https://developer.apple.com/help/account/capabilities/configure-sign-in-with-apple-for-the-web/)과 [앱 그룹 설정](https://developer.apple.com/help/account/capabilities/group-apps-for-sign-in-with-apple/)에 따라 같은 개발팀에서 웹 Services ID를 기존 운영 앱이 속한 올바른 primary App ID에 연결하고 도메인·반환 URL을 등록한다. [native.config.json](../../apps/mobile/native.config.json)의 운영 번들 com.myeongwu.focushybrid와 테스트 번들 com.myeongwu.focushybrid.t를 혼동하지 않는다. 실제 primary 지정·앱 이전 이력은 포털 확인 전 미정이다.

- 비공개 릴레이 이메일, 이름·이메일 미반환, 재로그인, 웹 가입 후 앱 로그인, 앱 가입 후 웹 로그인에서 동일한 (apple, sub)와 Daylo userId인지 합성 테스트 계정으로 대조한다. 원본 식별자를 증빙에 남기지 않는다. 그룹 설정만으로 성공 판정하지 않는다.
- 기존 계정이 있으면 그 계정을 사용한다. 처음 보는 sub이면 자동 가입하지 않고 기존 사용자와 신규 가입을 분기한다. 과거 사용자라고 답하거나 이메일 충돌·그룹 불일치가 있으면 생성 중단. 기존 방식으로 재인증 후 양쪽 신원을 증명하는 별도 연결 절차가 승인되기 전에는 병합하지 않는다. 식별자가 달라지고 이메일도 숨겨졌다면 동일인 자동 판별이 불가능하다. 계정 일치 검증에 실패한 공급자의 가입은 차단한다.
- 신규 사용자는 약관·개인정보 안내와 가입 의사를 확인한 뒤 User와 Account를 한 트랜잭션에서 생성한다. 동시 가입은 유니크 충돌 시 동일 provider+sub를 재조회한다. 가입 후 연동 거절 시 외부 grant는 없고 웹에서 계정 삭제가 가능하다.
- 탈퇴는 최근 재인증과 별도 최종 확인 후 사용자 접근을 즉시 차단한다. 기존 삭제 목록에 웹 세션·인가 코드·grant·토큰·확인 요청·영수증·출처를 추가한다. Apple은 [TN3194](https://developer.apple.com/documentation/technotes/tn3194-handling-account-deletions-and-revoking-tokens-for-sign-in-with-apple)에 따라 철회 가능한 공급자 자격의 암호화 보관·재인증·폐기 경로를 검토한다. 기존 모바일 가입자의 보유 토큰 상태도 확인한다. 외부 철회 실패 시 로컬 삭제를 무기한 막지 않고 최소한의 재시도 정보와 수동 안내, 파기 기한을 정한다.

## 3. Tool 계약과 명시적 확인

### 3.1 공개 Tool 제안

| Tool | 입력과 반환 | scope | readOnly / destructive / openWorld |
|---|---|---|---|
| list_tasks | 절대 날짜 범위·상태·cursor → 날짜·페이지·제목·예정 시각·완료 여부·다음 cursor | tasks:read | true / false / false |
| prepare_note | 사용자가 선택한 문구·작성일·시간대 → 확인 요청과 만료 시각 | notes:write | false / false / false |
| prepare_tasks | 할 일 후보, 대상 날짜, 명시적으로 요청한 선택 메모 → 선택 가능한 미리보기와 만료 시각 | tasks:create, 메모 포함 시 notes:write도 필요 | false / false / false |

**기능과 Tool 개수는 다르다.** 이전 초안의 save_note와 create_tasks를 모델이 직접 확정하지 않도록 변경하는 제안이다. 준비 Tool은 임시 요청을 저장하므로 읽기 전용이라고 표시하지 않는다. 최종 확정은 Daylo 사용자 화면의 POST 한 번으로 처리한다. 텍스트 단계에서도 각 Tool은 다른 Tool 실행 없이 필요한 확인 화면을 제공한다. 범용 execute, 임의 사용자 ID, 기존 원문 조회는 제공하지 않는다.

[공식 Tool 지침](https://developers.openai.com/plugins/plugin-guidelines)은 독립된 작업, 명확한 스키마, 세 가지 명시적 boolean, 최소 입력·출력을 요구한다. [UI 참조](https://developers.openai.com/plugins/reference)의 app 전용 visibility는 모델 노출을 제한하지만 클릭의 암호학적 증거는 아니다. 실제 상태 변경 범위에 맞춰 제출 전 annotations를 재검토한다.

### 3.2 저장 프로토콜

1. **준비**. 모델이 전달한 필드만 검증한다. 전체 대화, 자동 추출 원문, 민감한 인증 정보는 받지 않는다. 서버가 사용자·grant·client·환경·연산·정규화된 후보·시간대·대상 페이지·날짜별 revision·만료를 묶어 무작위 intentId를 발급한다. 후보마다 안정적인 항목 ID를 준다. 암호화한 임시 후보만 10분 보관하고 업무 데이터는 쓰지 않는다. 취소·철회 시 즉시 무효화한다. TTL 청소와 별개로 요청 시 만료를 검사한다.
2. **표시**. URL에는 권한 없는 불투명 식별자만 허용한다. URL을 아는 것만으로 조회·확정할 수 없다. 소유한 브라우저 세션이 없으면 로그인 후 동일 계정인지 재확인한다. 타 계정·다른 grant·만료·취소는 거부한다. 링크 미리보기 GET은 저장하지 않는다. 로그와 Referrer에서 식별자와 원문을 제거한다.
3. **확인**. 웹 화면은 서버 보관 후보, 실제 선택 내용과 건수, 날짜, 메모 포함 여부를 표시한다. 수정하면 새 버전을 표시하고 이전 확인을 폐기한다. 사용자가 누른 POST만 동일 계정 세션·CSRF·일회성 확인값·후보 버전·선택 ID에 바인딩한다. 모델의 confirmed=true, 채팅 문장, OAuth 동의만으로 확정하지 않는다. 카드가 선택을 전달하더라도 서버가 보관한 후보의 부분집합만 허용한다.
4. **확정 및 복구**. 첫 유효한 POST의 최종 선택 fingerprint와 결과를 트랜잭션으로 기록한다. 응답을 잃은 같은 소유자의 동일 POST는 웹 세션·CSRF·현재 grant·scope 검증 후 후보보다 영수증을 먼저 조회한다. 요청의 후보 버전·선택 ID·메모 포함 여부를 영수증의 선택 fingerprint와 비교해 일치하면 기존 결과만 반환한다. 영수증이 없을 때만 활성 후보·만료·일회성 확인값을 검사한다. 동시 처리로 후보가 소진된 경우 커밋된 영수증을 다시 확인한다. 새 쓰기에 일회성 확인값을 재사용하지 않는다. 다른 선택이면 충돌로 응답한다. 성공은 우선 웹 화면에서 표시한다. 채팅으로 돌아왔을 때 확인 완료를 증명하지 못하면 완료라고 말하지 않는다. 필요한 경우 사용자 소유 intent의 제한적 상태 조회를 별도 Tool로 검토한다.
5. **출시 카드**. 카드는 체크와 등록 확인을 담당한다. 모델이 호출할 수 없는 경로와 신뢰할 사용자 확인을 호스트에서 검증하기 전에는 등록 버튼으로 Daylo 확인 화면을 연다. 외부 링크 허용·모바일 브라우저 복귀·세션 단절을 실제 ChatGPT에서 시험한다. 카드 내부 단일 클릭 확정으로 바꾸려면 보안 검토와 별도 결정이 필요하다.

### 3.3 멱등성과 정합성

- **준비 재시도**. JSON-RPC id, 모델이 새로 만든 UUID, 프롬프트, 제목 단독을 영구 키로 쓰지 않는다. 같은 사용자의 동일 grant·연산·정규화된 입력에 서버 비밀키 기반 fingerprint를 계산하고 활성 준비 요청을 원자적으로 재사용한다. 배열 순서·의도적인 동일 제목 두 건·생략된 시간과 자정·메모 포함 여부를 구분한다. 날짜·시간대는 최초 준비 때 고정한다. 서버가 발급한 intentId를 웹·카드와 모든 확정 재시도에 그대로 전달한다.
- **확정 재시도**. 환경·userId·grantId·연산·intentId에 유니크 제약을 둔다. 같은 키와 같은 선택에는 동일 UUID 목록과 결과를 반환한다. 같은 키에 다른 payload는 거부한다. 성공 영수증은 24시간 보존 제안. 이후 만료된 ID는 새 저장으로 해석하지 않는다. 완료 직후 모델이 같은 문구로 새 요청을 만들어도 최근 동일 건을 안내하고 의도적 재등록만 새 확인으로 허용한다. 호스트가 안정적인 요청 ID를 보장한다고 가정하지 않는다. 새 대화의 동일 문구가 동일 의도인지는 서버가 단정할 수 없다.
- **쓰기 경계**. 사용자와 grant를 유효·미철회·필요 scope 조건으로 같은 트랜잭션에서 실제 갱신하고, 기존 사용자 쓰기 보호와 직렬화한다. 철회가 먼저 커밋되면 쓰기 거부, 먼저 커밋된 기록은 해제 시 유지한다. 동시 요청은 intent 상태·영수증 유니크 제약으로 승자를 한 건으로 제한한다. 트랜잭션 결과가 불명확하면 영수증부터 조회한다. 일시적 DB 충돌만 횟수를 제한해 재시도하고 사용자 데이터 변경은 재확인한다.
- **업무 데이터**. [addTodos](../../apps/api/src/modules/daily-log/daily-log.service.ts)는 upsert 후 새 항목을 만든다. [replaceTodos·updateRevision](../../apps/api/src/modules/daily-log/daily-log.repository.ts) 및 [원문 저장](../../apps/api/src/modules/thought/thought.repository.ts)의 검증·UUID·quota·기존 필드 보존을 공통 tx 인자를 받는 명령으로 분리한다. 독립 트랜잭션을 순차 호출하지 않는다. 날짜별 revision과 페이지 존재를 재검사하고 없는 일지는 미존재 조건으로 생성한다. 여러 날은 날짜순으로 처리한다. 할 일·선택 메모·출처·영수증을 모두 커밋하거나 전부 롤백한다. 메모의 clientRecordId는 요청에 고정한다. 알림 재계산은 성공 후 기존 경로로 수행하고 재시도 시 중복 발송하지 않는다.
- **출처**. 기존 UUID에 연결된 선택적 출처 정보만 상세에서 읽는다. 구버전 writer가 배열을 교체할 때 유실되지 않는지 검증하고 필요 시 userId + todoId 별도 매핑을 사용한다. 대화 ID와 대화 원문은 보관하지 않는다.
- **시간과 한도**. 연결 때 확인한 IANA 시간대로 상대 날짜를 고정하고 dateKey, HH:mm과 UTC 예정 시각을 대조한다. 모호한 날짜·DST 결손·중복 시각은 재질문한다. 기본 첫 페이지, 최대 20개·조회 31일·메모 8,000자 이내 제안. 기존 도메인 한도를 더 엄격하게 적용한다. 날짜별 반복 생성은 [활성 날짜 진입](../../apps/web-ui/src/features/planning/useRecurringDate.ts) 때 발생한다. 초기 조회는 저장된 항목만 반환하고 아직 생성되지 않은 반복 일정 제외를 알린다. 조회가 일지나 반복 건을 생성하면 실패다.

## 4. 모델 호출 차단과 앱 동기화

- [원문 저장](../../apps/api/src/modules/thought/thought.repository.ts)의 saved 경로와 검증된 할 일 조회·추가 명령만 허용한다. [extractThought](../../apps/api/src/modules/thought/thought-extraction.ts), convert·claim·기존 AI 결과 confirm, planning.intent, breakdown-ai, later-ai, replay-ai, recap-ai, 통계 해설·동기부여·필기 인식은 의존성에서 제외한다. 서버가 ChatGPT 초안을 기존 AI 결과로 위조하지 않는다.
- MCP 모듈에는 모델 클라이언트와 API 키가 없는 좁은 서비스 객체만 주입한다. CI에서 전이 의존성 금지 규칙과 외부 호출 감시를 함께 검증한다. 기존 직접 fetch 경로까지 포함한다. MCP 요청과 그 후속 작업에 AI 금지 정책을 전파하고, 모델 호출 게이트에서 거부한다. 요청이 유발한 알림·비동기 작업까지 추적한다. 단순히 키를 지운 테스트만으로 통과시키지 않는다.
- 테스트는 더미 키가 있는 환경과 없는 환경에서 수행한다. 네트워크는 격리하고 모델 호출 시도·AI quota 소비·AI 작업 예약 모두 0건, 기존 앱의 명시적 정리는 mock 호출 1건을 기대한다. 앱과 MCP 동시 요청에서 정책이 섞이면 차단한다. 같은 Fastify 프로세스의 키 물리적 격리는 불가능하다. 호출 차단을 입증하지 못하면 공개하지 않고 동일 모듈을 키 없는 별도 실행 환경으로 분리할지 재논의한다.
- [실행 상태 쿼리](../../apps/web-ui/src/features/daylo/dayloExecutionQuery.ts)의 focus 재조회와 버전 보호를 유지한다. 앱 복귀·세션 복원·날짜 진입·보관함 진입 시 현재 사용자 범위의 날짜, 페이지, 활동 요약, 미정리 메모 쿼리를 선별 갱신한다. WebView의 foreground 전달과 visibilitychange가 겹치면 요청을 합친다. 기존 브리지 지원 여부를 먼저 검증한다. 늦게 온 이전 사용자 응답이나 낮은 revision은 버리고 오프라인 초안과 타이머는 덮어쓰지 않는다. 계속 열린 화면에 실시간 반영을 약속하지 않는다.

## 5. 인프라와 운영 경계

| 항목 | 개발 | 운영 |
|---|---|---|
| 호스트 예시 | mcp-dev.example.com | mcp.example.com |
| 단일 호스트 경로 | /mcp, /oauth/*, /account/*, /.well-known/* | 동일 경로, 운영 전용 issuer·resource |
| 데이터·비밀 | 격리 DB, 테스트 client, 개발 서명키 | 별도 DB·키·세션·client·등록 callback |
| 배포 | 기존 dev Fastify에 기능 플래그로 추가 | 별도 승인 후 운영 Fastify에 제한 활성화 |

호스트는 예시다. 실제 보유 도메인, DNS, 기존 HTTPS 라우팅, 인증서, Cloud Run 리전·서비스·ingress, Cloud Build 트리거, MongoDB 트랜잭션 지원·인덱스, 소셜 등록값은 미확인이다. [배포 구조](../../apps/api/README.md)와 [앱 배포 정책](../ARCHITECTURE.md)을 따른다. 저장소의 GitHub Actions는 R2 웹 번들·네이티브 버전·알림용이다. API 배포 트리거는 저장소에 없다.

- 운영은 기존 HTTPS 프런트가 있다면 우선 재사용한다. 없다면 [Cloud Run 공식 도메인 안내](https://cloud.google.com/run/docs/mapping-custom-domains)에 따라 외부 Application Load Balancer + serverless NEG를 검토한다. 미리보기인 직접 도메인 매핑에 의존하지 않는다. 고정비 확인 전 생성하지 않는다.
- 허용된 host와 경로만 노출한다. 프록시 신뢰 범위, Origin이 있을 때 허용 목록, Authorization 전달, 요청 크기·시간 제한, 인증 응답 캐시 금지, 원본 주소 우회 여부를 확인한다. 환경 간 issuer·audience·키를 교차 거부한다.
- 사용자별 조회 분당 60회·준비 15회 제안. 인증 전 IP, 이후 grant·사용자·client 조합으로 제한한다. 여러 인스턴스에서 공유되는 카운터, 429와 Retry-After, 대량 조회 제한, 본문 크기와 페이지 한도를 검증한다. 기록에 포함된 지시는 데이터로만 취급한다.
- Fastify·Sentry·프록시와 Cloud Logging 전체에서 토큰·쿠키·code·URL 쿼리·메모·할 일·개인 식별정보가 빠지는지 합성 데이터로 점검한다. 지표는 무작위 추적 ID, Tool, 오류 분류, 지연, 재시도, 중복 차단, AI 호출 시도 수로 제한한다. 제안 보관 기간은 비식별 운영 로그 30일이다.
- 호환 API와 인덱스 → dev Tool → 웹 연결 관리 → 검증 → 승인된 운영 순서로 진행한다. 이전 writer와 신규 writer 간 쓰기 보호를 검증한다. 장애 시 MCP 쓰기 플래그부터 끄고 기존 앱을 유지한다. 이미 승인된 쓰기 결과를 일괄 삭제하지 않는다. 공개 Tool 변경 절차는 [진행 문서](PROGRESS.md)에서 관리한다.
