import ActivityKit
import AppIntents
import CryptoKit
import Foundation
import Security
import UserNotifications
import WidgetKit

struct FocusLiveActivityCredentialSnapshot: Codable, Equatable {
  let token: String
  let apiOrigin: String
  let ownerId: String?

  // 구 Activity와의 호환을 위해 기존 인증 범위 해시를 유지한다.
  var scopeIdentifier: String {
    SHA256.hash(data: Data("\(apiOrigin)\n\(token)".utf8)).map { String(format: "%02x", $0) }.joined()
  }
}

private enum FocusLiveActivitySharedDefaults {
  private static let widgetBundleSuffix = ".FocusLiveActivityWidget"

  static var group: String? {
    guard var identifier = Bundle.main.bundleIdentifier, !identifier.isEmpty else { return nil }
    if identifier.hasSuffix(widgetBundleSuffix) {
      identifier.removeLast(widgetBundleSuffix.count)
    }
    return "group.\(identifier).focus-live-activity"
  }

  static func read() -> UserDefaults? {
    group.flatMap { UserDefaults(suiteName: $0) }
  }
}

// 앱의 로그인 저장소와 별개인 잠금화면 전용 사본이다. 앱과 확장에 이미 서명된
// App Group으로 dev/prod를 분리하고 기기 잠금 해제 후에만 읽을 수 있게 한다.
enum FocusLiveActivityCredentials {
  private static let tokenKey = "focus-live-activity.session-token"
  private static let apiOriginKey = "focus-live-activity.api-origin"
  private static let scopeKey = "focus-live-activity.keychain-scope"
  private static let visibleKey = "focus-live-activity.visible-scope"
  private static let lock = NSLock()

  private static var query: [String: Any]? {
    guard let group = FocusLiveActivitySharedDefaults.group else { return nil }
    return [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: group + ".credentials",
      kSecAttrAccessGroup as String: group,
      kSecAttrAccount as String: "activity-session"
    ]
  }

  private static func load() -> FocusLiveActivityCredentialSnapshot? {
    guard var query else { return nil }
    query[kSecReturnData as String] = true
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
          let data = item as? Data else { return nil }
    return try? JSONDecoder().decode(FocusLiveActivityCredentialSnapshot.self, from: data)
  }

  // 인증된 앱이 다시 보낸 사본으로만 이전한다. 이전 평문을 API 목적지로 신뢰하지 않는다.
  // 재설치 또는 로그아웃 뒤에는 설치별 scope 표시가 없으므로 남은 항목을 재사용하지 않는다.
  static func update(loggedIn: Bool, token: String, apiOrigin: String, ownerId: String?) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard let defaults = FocusLiveActivitySharedDefaults.read(), let query else { return false }
    // 로그인 원본은 앱에 유지된다. Keychain 오류가 나더라도 구 평문 사본으로 돌아가지 않는다.
    defaults.removeObject(forKey: tokenKey)
    defaults.removeObject(forKey: apiOriginKey)
    let origin = apiOrigin.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    let next = FocusLiveActivityCredentialSnapshot(token: token, apiOrigin: origin, ownerId: ownerId)
    guard loggedIn, !token.isEmpty, validOrigin(origin) else {
      for key in [scopeKey, visibleKey] { defaults.removeObject(forKey: key) }
      SecItemDelete(query as CFDictionary)
      return !loggedIn
    }
    if defaults.string(forKey: scopeKey) != next.scopeIdentifier {
      defaults.removeObject(forKey: scopeKey)
      defaults.removeObject(forKey: visibleKey)
    }
    if load() != next {
      guard let data = try? JSONEncoder().encode(next) else { return false }
      let values: [String: Any] = [
        kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        kSecValueData as String: data
      ]
      let status = SecItemUpdate(query as CFDictionary, values as CFDictionary)
      if status == errSecItemNotFound {
        guard SecItemAdd(query.merging(values) { _, new in new } as CFDictionary, nil) == errSecSuccess else { return false }
      } else if status != errSecSuccess { return false }
      guard load() == next else { return false }
    }
    defaults.set(next.scopeIdentifier, forKey: scopeKey)
    return true
  }

  // 잠금 중 Keychain 접근이 일시적으로 막혀도 같은 인증 범위의 대기열만 유지한다.
  static var configuredScope: String? {
    FocusLiveActivitySharedDefaults.read()?.string(forKey: scopeKey)
  }

  private static func validOrigin(_ origin: String) -> Bool {
    guard let url = URLComponents(string: origin), url.host?.isEmpty == false,
          url.user == nil, url.password == nil, url.query == nil, url.fragment == nil else { return false }
    if url.scheme == "https" { return true }
    #if DEBUG
    return url.scheme == "http"
    #else
    return url.scheme == "http" && FocusLiveActivitySharedDefaults.group?.hasSuffix(".t.focus-live-activity") == true
    #endif
  }

  static func read() -> FocusLiveActivityCredentialSnapshot? {
    lock.lock()
    defer { lock.unlock() }
    guard let scope = FocusLiveActivitySharedDefaults.read()?.string(forKey: scopeKey),
          let snapshot = load(), snapshot.scopeIdentifier == scope else { return nil }
    return snapshot
  }

  static func setTitles(_ enabled: Bool, scope: String) {
    guard read()?.scopeIdentifier == scope else { return }
    FocusLiveActivitySharedDefaults.read()?.set(enabled ? scope : nil, forKey: visibleKey)
  }

  static func showsTitles(_ scope: String) -> Bool {
    FocusLiveActivitySharedDefaults.read()?.string(forKey: visibleKey) == scope
  }
}

// 원문·토큰·일지 없이 서버 재조회에 필요한 식별자만 전달한다.
struct ActivityEvent: Codable {
  let id: String
  let action: String
  let todoId: String
  let dateKey: String
  let occurredAt: String
  let revision: Int?
  let sessionId: String?
  let version: Int?
  let ownerId: String?
}

// 각 이벤트를 별도 파일로 원자적으로 기록한다. 읽기는 지우지 않고 일치하는 ACK만 삭제한다.
struct ActivityEventQueue {
  let directory: URL

  private func file(_ id: String) -> URL {
    let key = SHA256.hash(data: Data(id.utf8)).map { String(format: "%02x", $0) }.joined()
    return directory.appendingPathComponent(key + ".json")
  }

  func record(_ event: ActivityEvent) throws {
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let data = try JSONEncoder().encode(event)
    #if os(iOS)
    try data.write(to: file(event.id), options: [.atomic, .completeFileProtection])
    #else
    try data.write(to: file(event.id), options: .atomic)
    #endif
  }

  func pending() -> ActivityEvent? {
    guard let files = try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil) else { return nil }
    return files.compactMap { url -> ActivityEvent? in
      guard url.pathExtension == "json", let data = try? Data(contentsOf: url) else { return nil }
      return try? JSONDecoder().decode(ActivityEvent.self, from: data)
    }.min { ($0.occurredAt, $0.id) < ($1.occurredAt, $1.id) }
  }

  func acknowledge(_ id: String) -> Bool {
    guard pending()?.id == id else { return false }
    do {
      try FileManager.default.removeItem(at: file(id))
      return true
    } catch { return false }
  }
}

enum FocusLiveActivityControlEvents {
  private static let eventKey = "focus-live-activity.pending-control-event"
  private static var root: URL? {
    guard let group = FocusLiveActivitySharedDefaults.group else { return nil }
    return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)?
      .appendingPathComponent("Library/Application Support/ActivityEvents")
  }

  private static func queue(_ scope: String) -> ActivityEventQueue? {
    root.map { ActivityEventQueue(directory: $0.appendingPathComponent(scope)) }
  }

  static func record(id: String = UUID().uuidString, action: String, todoId: String, dateKey: String, revision: Int?,
                     credentials: FocusLiveActivityCredentialSnapshot, sessionId: String? = nil, version: Int? = nil) throws {
    guard FocusLiveActivityCredentials.read()?.scopeIdentifier == credentials.scopeIdentifier,
          let queue = queue(credentials.scopeIdentifier) else { throw FocusLiveActivityControlError.authenticationRequired }
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    try queue.record(ActivityEvent(
      id: id, action: action, todoId: todoId, dateKey: dateKey,
      occurredAt: formatter.string(from: Date()), revision: revision, sessionId: sessionId,
      version: version, ownerId: credentials.ownerId
    ))
  }

  static func consumePendingEvent() -> NSDictionary? {
    guard let scope = FocusLiveActivityCredentials.read()?.scopeIdentifier,
          let queue = queue(scope) else { return nil }
    // 구 단일 슬롯의 전체 일지는 버리고 동기화 신호만 계정별 큐로 옮긴다.
    if let defaults = FocusLiveActivitySharedDefaults.read(), let data = defaults.data(forKey: eventKey) {
      if let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
         object["ownerScope"] as? String == scope,
         let event = try? JSONDecoder().decode(ActivityEvent.self, from: data) {
        do { try queue.record(event) } catch { return nil }
      }
      defaults.removeObject(forKey: eventKey)
    }
    guard let event = queue.pending(), let data = try? JSONEncoder().encode(event),
          FocusLiveActivityCredentials.read()?.scopeIdentifier == scope else { return nil }
    return try? JSONSerialization.jsonObject(with: data) as? NSDictionary
  }

  static func acknowledge(_ id: String) -> Bool {
    guard let scope = FocusLiveActivityCredentials.read()?.scopeIdentifier else { return false }
    return queue(scope)?.acknowledge(id) == true
  }

  static func clear(except scope: String?) {
    let defaults = FocusLiveActivitySharedDefaults.read()
    if let data = defaults?.data(forKey: eventKey),
       let old = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
       scope == nil || old["ownerScope"] as? String != scope {
      defaults?.removeObject(forKey: eventKey)
    }
    guard let root, let files = try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil) else { return }
    for file in files where file.lastPathComponent != scope { try? FileManager.default.removeItem(at: file) }
  }
}

enum FocusLiveActivityControlLocks {
  private static let keyPrefix = "focus-live-activity.control-lock"
  private static let lockTTL: TimeInterval = 8

  static func acquire(todoId: String, dateKey: String) -> TimeInterval? {
    guard let defaults = FocusLiveActivitySharedDefaults.read() else {
      return Date().timeIntervalSince1970
    }

    let key = lockKey(todoId: todoId, dateKey: dateKey)
    let now = Date().timeIntervalSince1970
    let previous = defaults.double(forKey: key)
    if previous > 0 && now - previous < lockTTL {
      return nil
    }

    defaults.set(now, forKey: key)
    defaults.synchronize()
    return now
  }

  static func release(todoId: String, dateKey: String, token: TimeInterval) {
    guard let defaults = FocusLiveActivitySharedDefaults.read() else {
      return
    }

    let key = lockKey(todoId: todoId, dateKey: dateKey)
    let current = defaults.double(forKey: key)
    if abs(current - token) < 0.000001 {
      defaults.removeObject(forKey: key)
      defaults.synchronize()
    }
  }

  private static func lockKey(todoId: String, dateKey: String) -> String {
    "\(keyPrefix).\(dateKey).\(todoId)"
  }
}

@available(iOS 17.0, *)
struct ToggleFocusLiveActivityIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "집중 타이머 일시정지 또는 재개"
  static var openAppWhenRun = false
  static var authenticationPolicy: IntentAuthenticationPolicy { .requiresAuthentication }

  @Parameter(title: "할 일 ID")
  var todoId: String

  @Parameter(title: "날짜")
  var dateKey: String

  @Parameter(title: "재개")
  var shouldResume: Bool

  init() {}

  init(todoId: String, dateKey: String, shouldResume: Bool) {
    self.todoId = todoId
    self.dateKey = dateKey
    self.shouldResume = shouldResume
  }

  func perform() async throws -> some IntentResult {
    guard let lockToken = FocusLiveActivityControlLocks.acquire(todoId: todoId, dateKey: dateKey) else {
      return .result()
    }
    defer {
      FocusLiveActivityControlLocks.release(todoId: todoId, dateKey: dateKey, token: lockToken)
    }

    guard let credentials = FocusLiveActivityCredentials.read() else {
      throw FocusLiveActivityControlError.authenticationRequired
    }

    let scope = credentials.scopeIdentifier
    guard let current = Activity<FocusActivityAttributes>.activities.first(where: {
      $0.attributes.ownerScope == scope && $0.attributes.todoId == todoId && $0.attributes.dateKey == dateKey
    }), current.content.state.isPaused == shouldResume else {
      throw FocusLiveActivityControlError.activityUnavailable
    }
    let activityId = current.id
    var preview = current.content.state
    guard !preview.preservesPreview(against: nil) else { return .result() }
    let startedAt = preview.startedAt
    let operation = FocusControlOperation(id: UUID().uuidString, occurredAt: Date())
    preview.control = operation
    await updateActivity(current, state: preview)
    do {
      let result: FocusLiveActivityToggleResult
      do {
        result = try await updateTodo(credentials: credentials, mutate: true)
      } catch {
        if (error as? FocusLiveActivityControlError) == .authenticationRequired { throw error }
        // 응답 유실 시 mutation을 반복하거나 이전 화면을 덮어쓰지 않고 서버 결과만 조회한다.
        result = try await updateTodo(credentials: credentials, mutate: false)
      }
      guard FocusLiveActivityCredentials.read()?.scopeIdentifier == scope else { return .result() }
      // 기록 실패도 이미 확정된 타이머를 되돌리지 않는다. 앱 복귀 시 서버를 다시 읽는다.
      try? FocusLiveActivityControlEvents.record(
        id: operation.id, action: result.todo.pausedAt == nil ? "resume" : "pause",
        todoId: todoId, dateKey: dateKey, revision: result.dailyLog.revision, credentials: credentials
      )
      WidgetCenter.shared.reloadTimelines(ofKind: DayloWidgetStore.kind)
      await confirmActivity(todo: result.todo, revision: result.dailyLog.revision, operation: operation,
                            ownerScope: scope, activityId: activityId, startedAt: startedAt)
      if (result.todo.pausedAt == nil) != shouldResume { throw FocusLiveActivityControlError.requestFailed }
    } catch {
      if (error as? FocusLiveActivityControlError) == .authenticationRequired {
        await ActivityRequest.expire(scope)
        NotificationCenter.default.post(name: FocusControlOperation.changed, object: nil)
      } else if let activity = Activity<FocusActivityAttributes>.activities.first(where: { $0.id == activityId }),
                activity.content.state.control?.id == operation.id,
                activity.content.state.control?.phase == .pending {
        // 더 늦은 조작이나 서버 확정값은 그대로 둔다.
        var restored = activity.content.state
        restored.control?.phase = .failed
        await updateActivity(activity, state: restored)
      }
      throw (error as? FocusLiveActivityControlError) ?? .requestFailed
    }
    return .result()
  }

  private func updateTodo(
    credentials: FocusLiveActivityCredentialSnapshot, mutate: Bool
  ) async throws -> FocusLiveActivityToggleResult {
    guard FocusLiveActivityCredentials.read()?.scopeIdentifier == credentials.scopeIdentifier else {
      throw FocusLiveActivityControlError.activityUnavailable
    }
    let action = shouldResume ? "resumeTodo" : "pauseTodo"
    let fields = "dateKey revision todos { id done startedAt pausedAt deviationSeconds targetFocusMinutes }"
    let query = mutate
      ? "mutation ToggleFocusTodo($input: TodoActionInput!) { updateTodo: \(action)(input: $input) { \(fields) } }"
      : "query RefreshFocus($dateKey: String!) { updateTodo: dailyLog(dateKey: $dateKey) { \(fields) } }"
    let variables: [String: Any] = mutate ? ["input": ["dateKey": dateKey, "todoId": todoId]] : ["dateKey": dateKey]
    let body: [String: Any] = ["query": query, "variables": variables]
    guard let url = URL(string: "\(credentials.apiOrigin)/graphql") else {
      throw FocusLiveActivityControlError.invalidApiOrigin
    }

    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("Bearer \(credentials.token)", forHTTPHeaderField: "Authorization")
    request.httpBody = try JSONSerialization.data(withJSONObject: body)

    let data = try await ActivityRequest.send(request)

    let result = try JSONDecoder().decode(FocusLiveActivityGraphQLResponse.self, from: data)
    if let failure = result.errors?.first { throw failure.reason }

    guard
      let dailyLog = result.data?.updateTodo, dailyLog.dateKey == dateKey,
      let todo = dailyLog.todos.first(where: { $0.id == todoId }),
      !todo.done,
      todo.startedAt != nil
    else {
      throw FocusLiveActivityControlError.todoUnavailable
    }

    return FocusLiveActivityToggleResult(todo: todo, dailyLog: dailyLog)
  }

  // 같은 할 일을 다시 시작했거나 앱에서 먼저 상태를 바꾼 경우에는 지연 응답을 폐기한다.
  private func confirmActivity(todo: FocusLiveActivityTodoResponse, revision: Int?, operation: FocusControlOperation,
                               ownerScope: String, activityId: String, startedAt: Date) async {
    guard
      FocusLiveActivityCredentials.read()?.scopeIdentifier == ownerScope,
      let activity = Activity<FocusActivityAttributes>.activities.first(where: {
        $0.id == activityId && $0.attributes.ownerScope == ownerScope &&
          $0.attributes.todoId == todoId && $0.attributes.dateKey == dateKey
      }),
      activity.content.state.startedAt == startedAt,
      activity.content.state.control?.id == operation.id,
      activity.content.state.accepts(revision: revision),
      activity.content.state.isPaused == shouldResume,
      let confirmed = parseDate(todo.startedAt), abs(confirmed.timeIntervalSince(startedAt)) < 0.001
    else { return }

    let pausedAt = parseDate(todo.pausedAt)
    let deviationSeconds = max(todo.deviationSeconds, 0)
    let elapsedReference = pausedAt ?? Date()
    let elapsedSeconds = max(Int(elapsedReference.timeIntervalSince(startedAt)) - deviationSeconds, 0)
    let previousState = activity.content.state
    let showTitles = previousState.showTitles == true && FocusLiveActivityCredentials.showsTitles(ownerScope)
    let state = FocusActivityAttributes.ContentState(
      title: showTitles ? previousState.title : "",
      startedAt: startedAt,
      timerStartedAt: startedAt.addingTimeInterval(TimeInterval(deviationSeconds)),
      isPaused: pausedAt != nil,
      pausedElapsedSeconds: elapsedSeconds,
      targetFocusMinutes: todo.targetFocusMinutes,
      deepLink: previousState.deepLink,
      showTitles: showTitles,
      revision: revision,
      control: FocusControlOperation(
        id: operation.id, occurredAt: operation.occurredAt,
        phase: (pausedAt == nil) == shouldResume ? .confirmed : .failed
      )
    )

    await updateActivity(activity, state: state)
  }

  private func updateActivity(
    _ activity: Activity<FocusActivityAttributes>,
    state: FocusActivityAttributes.ContentState
  ) async {
    var safeState = state
    guard let scope = activity.attributes.ownerScope,
          FocusLiveActivityCredentials.read()?.scopeIdentifier == scope else { return }
    safeState.showTitles = FocusLiveActivityCredentials.showsTitles(scope)
    if safeState.showTitles != true { safeState.title = "" }
    let expiry = state.control?.phase == .pending ? state.control?.expiresAt : nil
    await activity.update(ActivityContent(state: safeState, staleDate: expiry))
    // 같은 프로세스의 RN에 조회 신호만 보낸다. 다른 프로세스·중단 상태는 복귀 조회로 복원한다.
    NotificationCenter.default.post(name: FocusControlOperation.changed, object: nil)
  }

  private func parseDate(_ value: String?) -> Date? {
    guard let value, !value.isEmpty else {
      return nil
    }

    let fractionalFormatter = ISO8601DateFormatter()
    fractionalFormatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let date = fractionalFormatter.date(from: value) {
      return date
    }

    return ISO8601DateFormatter().date(from: value)
  }
}

private struct FocusLiveActivityGraphQLResponse: Decodable {
  struct Payload: Decodable {
    let updateTodo: FocusLiveActivityDailyLogResponse?
  }

  let data: Payload?
  let errors: [ActivityGraphError]?
}

struct FocusLiveActivityDailyLogResponse: Codable {
  let dateKey: String
  let revision: Int?
  let todos: [FocusLiveActivityTodoResponse]
}

private struct FocusLiveActivityToggleResult {
  let todo: FocusLiveActivityTodoResponse
  let dailyLog: FocusLiveActivityDailyLogResponse
}

struct FocusLiveActivityTodoResponse: Codable {
  let id: String
  let done: Bool
  let startedAt: String?
  let pausedAt: String?
  let deviationSeconds: Int
  let targetFocusMinutes: Int?
}

private enum FocusLiveActivityControlError: LocalizedError, Equatable {
  case authenticationRequired
  case invalidApiOrigin
  case requestFailed
  case todoUnavailable
  case activityUnavailable

  var errorDescription: String? {
    switch self {
    case .authenticationRequired:
      return "앱을 열어 로그인 상태를 확인해 주세요."
    case .invalidApiOrigin, .requestFailed:
      return "서버에 연결하지 못했어요."
    case .todoUnavailable, .activityUnavailable:
      return "진행 중인 작업을 찾지 못했어요."
    }
  }
}

// 서버 오류 본문과 세션 토큰이 잠금화면이나 HTTP 캐시에 남지 않게 한다.
private struct ActivityGraphError: Decodable {
  struct Details: Decodable { let code: String? }
  let extensions: Details?
  var reason: FocusLiveActivityControlError {
    switch extensions?.code {
    case "UNAUTHORIZED", "UNAUTHENTICATED", "FORBIDDEN": return .authenticationRequired
    case "CONFLICT": return .activityUnavailable
    default: return .requestFailed
    }
  }
}

private final class ActivityRequest: NSObject, URLSessionTaskDelegate {
  func urlSession(_ session: URLSession, task: URLSessionTask,
                  willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                  completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
    completionHandler(nil)
  }

  // 서버가 명시적으로 인증을 거절한 경우 해당 세션의 표시만 닫는다. Web 로그인과 다른 계정은 유지한다.
  @available(iOS 17.0, *)
  static func expire(_ scope: String) async {
    DayloWidgetStore.expire(scope)
    for activity in Activity<FocusActivityAttributes>.activities where activity.attributes.ownerScope == scope {
      await activity.end(nil, dismissalPolicy: .immediate)
    }
    for activity in Activity<FlowActivityAttributes>.activities where activity.attributes.ownerScope == scope {
      await activity.end(nil, dismissalPolicy: .immediate)
    }
  }

  static func send(_ request: URLRequest) async throws -> Data {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = 5
    configuration.timeoutIntervalForResource = 7
    configuration.httpShouldSetCookies = false
    let session = URLSession(configuration: configuration, delegate: ActivityRequest(), delegateQueue: nil)
    defer { session.finishTasksAndInvalidate() }
    let (data, response) = try await session.data(for: request)
    guard let http = response as? HTTPURLResponse else { throw FocusLiveActivityControlError.requestFailed }
    if [401, 403].contains(http.statusCode) { throw FocusLiveActivityControlError.authenticationRequired }
    guard 200..<300 ~= http.statusCode else { throw FocusLiveActivityControlError.requestFailed }
    return data
  }
}

// 표시 당시의 항목과 두 버전을 고정한다. 서버 응답이 유실되어도 다음 항목에 명령을 넘기지 않는다.
@available(iOS 17.0, *)
struct ControlFlowLiveActivityIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "페이지 실행 조작"
  static var openAppWhenRun = false
  static var authenticationPolicy: IntentAuthenticationPolicy { .requiresAuthentication }

  @Parameter(title: "페이지 실행 ID") var sessionId: String
  @Parameter(title: "할 일 ID") var todoId: String
  @Parameter(title: "실행 순서") var version: Int
  @Parameter(title: "페이지 버전") var revision: Int
  @Parameter(title: "조작") var action: String

  init() {}

  init(sessionId: String, state: FlowActivityAttributes.ContentState, action: String) {
    self.sessionId = sessionId
    self.todoId = state.currentTodoId
    self.version = state.version
    self.revision = state.revision
    self.action = action
  }

  private struct Response: Decodable {
    struct Payload: Decodable {
      struct Result: Decodable {
        struct Log: Decodable { let dateKey: String; let revision: Int }
        let flow: FlowSnapshot?
        let dailyLog: Log
      }
      let controlFlow: Result?
      let activeFlow: FlowSnapshot?
    }
    let data: Payload?
    let errors: [ActivityGraphError]?
  }

  func perform() async throws -> some IntentResult {
    guard let credentials = FocusLiveActivityCredentials.read() else {
      throw FocusLiveActivityControlError.authenticationRequired
    }
    let scope = credentials.scopeIdentifier
    guard ["COMPLETE", "SKIP", "STOP"].contains(action),
          FocusLiveActivityCredentials.showsTitles(scope),
          let activity = Activity<FlowActivityAttributes>.activities.first(where: {
            $0.attributes.sessionId == sessionId && $0.attributes.ownerScope == scope
          }), matches(activity.content.state) else { throw FocusLiveActivityControlError.activityUnavailable }
    let dateKey = activity.attributes.dateKey
    guard let token = FocusLiveActivityControlLocks.acquire(todoId: todoId, dateKey: dateKey) else { return .result() }
    defer { FocusLiveActivityControlLocks.release(todoId: todoId, dateKey: dateKey, token: token) }

    let response = try await request(credentials, mutate: true)
    guard FocusLiveActivityCredentials.read()?.scopeIdentifier == scope else { return .result() }
    let flow: FlowSnapshot?
    let result = response.data?.controlFlow
    if let result, result.dailyLog.dateKey == dateKey, response.errors?.isEmpty != false {
      flow = result.flow
      if action == "COMPLETE" {
        await cancelCompletedNotifications(dateKey: dateKey, todoId: todoId, scope: scope)
        WidgetCenter.shared.reloadTimelines(ofKind: DayloWidgetStore.kind)
      }
    } else {
      // 충돌이나 오래된 버튼은 서버 상태만 다시 읽고 다른 대상에 쓰지 않는다.
      let latest = try await request(credentials, mutate: false)
      guard let data = latest.data, latest.errors?.isEmpty != false else {
        throw latest.errors?.first?.reason ?? FocusLiveActivityControlError.requestFailed
      }
      flow = data.activeFlow
    }
    guard FocusLiveActivityCredentials.read()?.scopeIdentifier == scope else { return .result() }
    try? FocusLiveActivityControlEvents.record(
      action: action, todoId: todoId, dateKey: dateKey, revision: result?.dailyLog.revision ?? revision,
      credentials: credentials, sessionId: sessionId, version: flow?.sessionId == sessionId ? flow?.version : version
    )
    guard matches(activity.content.state),
          FocusLiveActivityCredentials.read()?.scopeIdentifier == scope else { return .result() }
    if let flow, flow.sessionId == sessionId, flow.dateKey == dateKey,
       flow.pageId == activity.attributes.pageId, !flow.paused {
      guard flow.version >= version, flow.revision >= revision else { return .result() }
      let state = flow.state(deepLink: flow.updatedLink(activity.content.state.deepLink), showTitles: FocusLiveActivityCredentials.showsTitles(scope))
      await activity.update(ActivityContent(state: state, staleDate: nil))
      if result == nil && matches(state) { throw response.errors?.first?.reason ?? FocusLiveActivityControlError.requestFailed }
    } else {
      await activity.end(nil, dismissalPolicy: .immediate)
    }
    return .result()
  }

  private func matches(_ state: FlowActivityAttributes.ContentState) -> Bool {
    state.currentTodoId == todoId && state.version == version && state.revision == revision
  }

  private func request(_ credentials: FocusLiveActivityCredentialSnapshot, mutate: Bool) async throws -> Response {
    guard let url = URL(string: "\(credentials.apiOrigin)/graphql") else { throw FocusLiveActivityControlError.invalidApiOrigin }
    let fields = "sessionId dateKey pageId currentTodoId currentTitle nextTitle version revision doneCount todoCount paused"
    let query = mutate
      ? "mutation LiveFlow($input: ControlFlowInput!) { controlFlow(input: $input) { flow { \(fields) } dailyLog { dateKey revision } } }"
      : "query RefreshFlow { activeFlow { \(fields) } }"
    let key = [sessionId, todoId, String(version), String(revision), action].joined(separator: "\n")
    let requestId = SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined()
    let input: [String: Any] = [
      "sessionId": sessionId, "currentTodoId": todoId, "version": version,
      "expectedRevision": revision, "action": action, "requestId": requestId
    ]
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("Bearer \(credentials.token)", forHTTPHeaderField: "Authorization")
    request.httpBody = try JSONSerialization.data(withJSONObject: ["query": query, "variables": mutate ? ["input": input] : [:]])
    for attempt in 0...1 {
      guard FocusLiveActivityCredentials.read()?.scopeIdentifier == credentials.scopeIdentifier else {
        throw FocusLiveActivityControlError.authenticationRequired
      }
      do {
        let data = try await ActivityRequest.send(request)
        let response = try JSONDecoder().decode(Response.self, from: data)
        if response.errors?.first?.reason == .authenticationRequired {
          throw FocusLiveActivityControlError.authenticationRequired
        }
        return response
      } catch let error as URLError where attempt == 0 && mutate && [.timedOut, .networkConnectionLost].contains(error.code) {
        continue
      } catch let error as FocusLiveActivityControlError {
        if error == .authenticationRequired { await ActivityRequest.expire(credentials.scopeIdentifier) }
        throw error
      } catch { throw FocusLiveActivityControlError.requestFailed }
    }
    throw FocusLiveActivityControlError.requestFailed
  }
}

// Expo 로컬 알림의 data는 iOS userInfo에 저장된다. 해당 날짜의 완료 대상 두 키만 취소한다.
private func cancelCompletedNotifications(dateKey: String, todoId: String, scope: String) async {
  let center = UNUserNotificationCenter.current()
  let requests = await center.pendingNotificationRequests()
  let keys = ["todo-start-\(dateKey)-\(todoId)", "focus-target-elapsed-\(dateKey)-\(todoId)"]
  let ids = requests.compactMap { request -> String? in
    guard let key = request.content.userInfo["notificationKey"] as? String, keys.contains(key) else { return nil }
    return request.identifier
  }
  guard !ids.isEmpty, FocusLiveActivityCredentials.read()?.scopeIdentifier == scope else { return }
  center.removePendingNotificationRequests(withIdentifiers: ids)
}

// 홈 제목 공개 여부는 잠금화면과 별개로 관리한다. 현재 표시 세대에만 완료와 갱신을 허용한다.
enum DayloWidgetStore {
  static let kind = "DayloHomeWidget"
  static let captureKind = "DayloQuickCapture"

  /** 잠금화면에는 로그인 정보나 원문 없이 채널별 기록 화면 주소만 남긴다. */
  static var captureURL: URL? {
    let defaults = FocusLiveActivitySharedDefaults.read()
    let isTest = FocusLiveActivitySharedDefaults.group?.hasSuffix(".t.focus-live-activity") == true
    let scheme = defaults?.string(forKey: captureKind) ?? (isTest ? "mobile-test" : "mobile")
    return URL(string: "\(scheme):///?focusPath=%2Fthinking-space")
  }

  static func configureCapture(scheme: String) {
    guard let defaults = FocusLiveActivitySharedDefaults.read(), defaults.string(forKey: captureKind) != scheme else { return }
    defaults.set(scheme, forKey: captureKind)
    WidgetCenter.shared.reloadTimelines(ofKind: captureKind)
  }

  private struct State: Codable, Equatable {
    let owner: String
    let scheme: String
    let showTitles: Bool
    let scope: String
    var snapshot: DayloWidgetSnapshot?
    var unverified: Bool?
  }

  static func today(_ date: Date = Date()) -> String {
    let calendar = Calendar(identifier: .gregorian)
    let parts = calendar.dateComponents([.year, .month, .day], from: date)
    return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
  }

  // 앱과 확장이 동시에 같은 파일을 바꾸므로 조회·버전 비교·교체를 한 잠금에서 처리한다.
  // 네트워크와 WidgetCenter 호출 중에는 파일 잠금을 유지하지 않는다.
  @discardableResult
  private static func access(_ body: (inout State?) -> Void, reload: Bool = false) -> State? {
    guard let group = FocusLiveActivitySharedDefaults.group,
          let base = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else { return nil }
    let file = base.appendingPathComponent("daylo-home-v1.json")
    let descriptor = open(base.appendingPathComponent("daylo-home.lock").path, O_CREAT | O_RDWR, 0o600)
    guard descriptor >= 0 else { return nil }
    defer { close(descriptor) }
    guard flock(descriptor, LOCK_EX) == 0 else { return nil }
    var changed = false
    defer {
      flock(descriptor, LOCK_UN)
      if changed && reload { WidgetCenter.shared.reloadTimelines(ofKind: kind) }
    }
    do {
      let original = (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(State.self, from: $0) }
      var current = original
      body(&current)
      if original != current || (reload && original == nil && FileManager.default.fileExists(atPath: file.path)) {
        changed = true
        if let current {
          try JSONEncoder().encode(current).write(to: file, options: [.atomic, .completeFileProtection])
        } else {
          try FileManager.default.removeItem(at: file)
        }
      }
      return current
    } catch {
      // 개인정보 변경 저장이 실패해도 이전 공개 요약을 재사용하지 않는다.
      try? FileManager.default.removeItem(at: file)
      return nil
    }
  }

  static func expire(_ owner: String) {
    access({ current in
      if current?.owner == owner { current = nil }
    }, reload: true)
  }

  // 로그아웃·탈퇴·환경 변경 시 계정이 다른 카드의 캐시와 동작을 함께 무효화한다.
  static func clear(except owner: String?) {
    access({ current in
      if current?.owner != owner { current = nil }
    }, reload: true)
    if owner == nil { WidgetCenter.shared.reloadTimelines(ofKind: kind) }
  }

  @discardableResult
  static func sync(_ payload: NSDictionary, scheme: String) -> Bool {
    guard let credentials = FocusLiveActivityCredentials.read(), let ownerId = credentials.ownerId,
          ownerId == payload["ownerId"] as? String, let visible = payload["showTitles"] as? Bool else { return false }
    let owner = credentials.scopeIdentifier
    let day = (payload["day"] as? NSDictionary).flatMap { data in
      try? JSONDecoder().decode(WidgetDay.self, from: JSONSerialization.data(withJSONObject: data))
    }
    let dateKey = today()
    var needsConfirmation = false
    let state = access({ current in
      guard FocusLiveActivityCredentials.configuredScope == owner else { return }
      if current?.owner != owner || current?.showTitles != visible || current?.scheme != scheme {
        // 공개를 해제할 때 일지 조회가 지연되어도 기존 제목은 즉시 제거한다.
        let previous = current?.owner == owner ? current?.snapshot : nil
        let scope = UUID().uuidString
        var redacted: DayloWidgetSnapshot?
        // 재공개 도중에도 최근 revision을 유지하고 같은 버전 이상의 제목이 도착할 때까지 표시하지 않는다.
        if let previous, previous.dateKey == dateKey {
          redacted = DayloWidgetSnapshot(dateKey: dateKey, revision: previous.revision,
            doneCount: previous.doneCount, todoCount: previous.todoCount, showTitles: false,
            items: [], url: previous.url, scope: scope)
        }
        current = State(owner: owner, scheme: scheme, showTitles: visible, scope: scope, snapshot: redacted,
                        unverified: previous == nil ? nil : current?.unverified)
      }
      if current?.snapshot?.dateKey != dateKey { current?.snapshot = nil }
      guard let day, day.dateKey == dateKey, let setting = current,
            day.revision >= (setting.snapshot?.revision ?? -1),
            let summary = day.summary(publicTitles: visible, scheme: scheme, scope: setting.scope) else { return }
      // 복귀 직후 웹이 이전 캐시를 다시 보내도 조회 실패 상태는 서버 확인 후에만 해제한다.
      if setting.unverified == true && day.revision == setting.snapshot?.revision {
        needsConfirmation = true
        return
      }
      current?.unverified = nil
      current?.snapshot = summary
    }, reload: true)
    if needsConfirmation { WidgetCenter.shared.reloadTimelines(ofKind: kind) }
    return state?.owner == owner && state?.showTitles == visible
  }

  private static func configuration(_ credentials: FocusLiveActivityCredentialSnapshot) -> State? {
    guard credentials.ownerId != nil, let state = access({ _ in }),
          state.owner == credentials.scopeIdentifier, state.owner == FocusLiveActivityCredentials.configuredScope else { return nil }
    return state
  }

  static func read() -> DayloWidgetSnapshot? {
    guard let credentials = FocusLiveActivityCredentials.read(), let state = configuration(credentials),
          state.unverified != true, let snapshot = state.snapshot, snapshot.dateKey == today(), snapshot.scope == state.scope,
          snapshot.showTitles == state.showTitles else { return nil }
    return snapshot
  }

  // 응답을 기다리는 동안 이동·로그아웃·제목 설정 변경·자정 경과가 발생하면 폐기한다.
  @discardableResult
  private static func save(_ day: WidgetDay, setting: State) -> DayloWidgetSnapshot? {
    guard let snapshot = day.summary(publicTitles: setting.showTitles, scheme: setting.scheme, scope: setting.scope) else { return nil }
    let state = access({ current in
      guard current?.scope == setting.scope, FocusLiveActivityCredentials.read()?.scopeIdentifier == setting.owner,
            snapshot.dateKey == today() else { return }
      if let previous = current?.snapshot, previous.dateKey == snapshot.dateKey,
         previous.revision > snapshot.revision { return }
      current?.unverified = nil
      current?.snapshot = snapshot
    })
    guard state?.scope == setting.scope, state?.unverified != true, state?.snapshot?.dateKey == today(),
          state?.snapshot?.showTitles == setting.showTitles,
          FocusLiveActivityCredentials.read()?.scopeIdentifier == setting.owner else { return nil }
    return state?.snapshot
  }

  static func refresh() async -> DayloWidgetSnapshot? {
    guard let credentials = FocusLiveActivityCredentials.read(), let setting = configuration(credentials) else { return nil }
    let dateKey = today()
    do {
      let result = try await request(credentials, setting: setting, dateKey: dateKey)
      if let confirmed = save(result.day ?? WidgetDay(dateKey: dateKey, revision: 0, todos: [], pages: []), setting: setting) {
        return confirmed
      }
    } catch {
      // 인증 거절은 request에서 세션 표시를 정리한다. 나머지 실패도 아래에서 표시를 차단한다.
    }
    // 기존 revision은 뒤늦은 응답 거부에만 쓴다. 새 일지가 확인되기 전에는 스냅샷과 이전 버튼도 막는다.
    access({ current in
      if current == setting { current?.unverified = true }
    })
    return nil
  }

  private struct Response: Decodable {
    struct Payload: Decodable {
      let day: WidgetDay?
      let activeFlow: FlowSnapshot?

      private enum CodingKeys: CodingKey { case day, activeFlow }
      init(from decoder: Decoder) throws {
        let fields = try decoder.container(keyedBy: CodingKeys.self)
        // 서버가 명시한 null만 빈 날이다. 필드가 누락된 응답은 조회 실패로 처리한다.
        day = try fields.decode(WidgetDay?.self, forKey: .day)
        activeFlow = try fields.decodeIfPresent(FlowSnapshot.self, forKey: .activeFlow)
      }
    }
    let data: Payload?
    let errors: [ActivityGraphError]?
  }

  // WidgetKit 조회와 직접 완료는 같은 서버 계약에서 최소 필드만 가져온다.
  // 홈 제목 비공개 시 content는 요청하지 않는다.
  private static func request(_ credentials: FocusLiveActivityCredentialSnapshot, setting: State,
                              dateKey: String, input: [String: Any]? = nil,
                              includeFlow: Bool = false) async throws -> Response.Payload {
    guard let url = URL(string: "\(credentials.apiOrigin)/graphql"),
          credentials == FocusLiveActivityCredentials.read(), configuration(credentials)?.scope == setting.scope,
          dateKey == today() else { throw FocusLiveActivityControlError.activityUnavailable }
    let fields = "dateKey revision pages { id order } todos { id pageId done order \(setting.showTitles ? "content" : "") }"
    let flow = includeFlow ?
      "activeFlow { sessionId dateKey pageId currentTodoId currentTitle nextTitle version revision doneCount todoCount paused }" : ""
    let query: String
    let variables: [String: Any]
    if let input {
      query = "mutation CompleteWidgetTodo($input: CompleteWidgetTodoInput!) { day: completeWidgetTodo(input: $input) { \(fields) } }"
      variables = ["input": input]
    } else {
      query = "query WidgetDay($dateKey: String!) { day: dailyLog(dateKey: $dateKey) { \(fields) } \(flow) }"
      variables = ["dateKey": dateKey]
    }
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("Bearer \(credentials.token)", forHTTPHeaderField: "Authorization")
    request.httpBody = try JSONSerialization.data(withJSONObject: ["query": query, "variables": variables])
    do {
      let data = try await ActivityRequest.send(request)
      let response = try JSONDecoder().decode(Response.self, from: data)
      if let error = response.errors?.first { throw error.reason }
      guard let payload = response.data, payload.day == nil || payload.day?.dateKey == dateKey else {
        throw FocusLiveActivityControlError.requestFailed
      }
      return payload
    } catch let error as FocusLiveActivityControlError {
      if error == .authenticationRequired {
        if #available(iOS 17.0, *) { await ActivityRequest.expire(setting.owner) }
        else { expire(setting.owner) }
      }
      throw error
    } catch { throw FocusLiveActivityControlError.requestFailed }
  }

  // 위젯이 표시한 동일 항목·페이지·버전만 완료한다. 실패하거나 응답을 잃은 요청은 조회로만 복구한다.
  @available(iOS 17.0, *)
  static func complete(scope: String, dateKey: String, pageId: String, todoId: String, revision: Int) async throws {
    defer { WidgetCenter.shared.reloadTimelines(ofKind: kind) }
    guard let credentials = FocusLiveActivityCredentials.read(),
          let setting = configuration(credentials), setting.scope == scope, setting.showTitles,
          setting.unverified != true, let snapshot = setting.snapshot, snapshot.dateKey == dateKey, dateKey == today(),
          snapshot.revision == revision, snapshot.items.contains(where: { $0.id == todoId && $0.pageId == pageId }) else {
      throw FocusLiveActivityControlError.activityUnavailable
    }
    guard let token = FocusLiveActivityControlLocks.acquire(todoId: todoId, dateKey: dateKey) else { return }
    defer { FocusLiveActivityControlLocks.release(todoId: todoId, dateKey: dateKey, token: token) }
    let input: [String: Any] = [
      "dateKey": dateKey, "pageId": pageId, "todoId": todoId, "expectedRevision": revision, "timeZone": TimeZone.current.identifier
    ]
    let focus = Activity<FocusActivityAttributes>.activities.filter {
      $0.attributes.ownerScope == setting.owner && $0.attributes.dateKey == dateKey && $0.attributes.todoId == todoId
    }
    let flows = Activity<FlowActivityAttributes>.activities.filter {
      $0.attributes.ownerScope == setting.owner && $0.attributes.dateKey == dateKey
    }
    var day: WidgetDay
    var refreshed: Response.Payload?
    do {
      let result = try await request(credentials, setting: setting, dateKey: dateKey, input: input)
      guard let confirmed = result.day else { throw FocusLiveActivityControlError.requestFailed }
      day = confirmed
    } catch {
      if error as? FocusLiveActivityControlError == .authenticationRequired { throw error }
      let result = try await request(credentials, setting: setting, dateKey: dateKey, includeFlow: !flows.isEmpty)
      guard let confirmed = result.day else { throw FocusLiveActivityControlError.todoUnavailable }
      refreshed = result
      day = confirmed
    }
    guard credentials == FocusLiveActivityCredentials.read() else { throw FocusLiveActivityControlError.authenticationRequired }
    let complete = day.todos.contains { $0.id == todoId && $0.pageId == pageId && $0.done }
    // 웹은 위젯이 받은 로그를 신뢰하지 않고 날짜를 다시 읽는다. 상태 변경이 없는 충돌도 최신 화면으로 맞춘다.
    try? FocusLiveActivityControlEvents.record(action: complete ? "COMPLETE" : "REFRESH",
      todoId: todoId, dateKey: dateKey, revision: day.revision, credentials: credentials)
    guard let saved = save(day, setting: setting), saved.revision == day.revision, complete else {
      throw FocusLiveActivityControlError.activityUnavailable
    }
    for activity in focus {
      await activity.end(nil, dismissalPolicy: .immediate)
    }
    await cancelCompletedNotifications(dateKey: dateKey, todoId: todoId, scope: setting.owner)
    guard !flows.isEmpty else { return }
    if refreshed == nil {
      refreshed = try? await request(credentials, setting: setting, dateKey: dateKey, includeFlow: true)
    }
    guard let refreshed, credentials == FocusLiveActivityCredentials.read() else { return }
    if let newer = refreshed.day, newer.revision > day.revision { save(newer, setting: setting) }
    for activity in flows {
      let state = activity.content.state
      guard let flow = refreshed.activeFlow, flow.sessionId == activity.attributes.sessionId,
            flow.dateKey == dateKey, flow.pageId == activity.attributes.pageId, !flow.paused else {
        if state.revision <= day.revision { await activity.end(nil, dismissalPolicy: .immediate) }
        continue
      }
      guard flow.version >= state.version, flow.revision >= max(state.revision, day.revision) else { continue }
      let next = flow.state(deepLink: flow.updatedLink(state.deepLink),
                            showTitles: FocusLiveActivityCredentials.showsTitles(setting.owner))
      await activity.update(ActivityContent(state: next, staleDate: nil))
    }
  }
}

@available(iOS 17.0, *)
struct CompleteWidgetTodoIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "오늘 할 일 완료"
  static var openAppWhenRun = false
  static var authenticationPolicy: IntentAuthenticationPolicy { .requiresAuthentication }
  static var isDiscoverable: Bool { false }

  @Parameter(title: "표시 ID") var scope: String
  @Parameter(title: "날짜") var dateKey: String
  @Parameter(title: "페이지") var pageId: String
  @Parameter(title: "할 일") var todoId: String
  @Parameter(title: "기록 버전") var revision: Int

  init() {}

  init(snapshot: DayloWidgetSnapshot, item: DayloWidgetItem) {
    self.scope = snapshot.scope
    self.dateKey = snapshot.dateKey
    self.pageId = item.pageId
    self.todoId = item.id
    self.revision = snapshot.revision
  }

  func perform() async throws -> some IntentResult {
    try await DayloWidgetStore.complete(scope: scope, dateKey: dateKey, pageId: pageId, todoId: todoId, revision: revision)
    return .result()
  }
}
