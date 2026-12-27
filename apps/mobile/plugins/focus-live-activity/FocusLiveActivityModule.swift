import ActivityKit
import Foundation
import React

private struct FocusLiveActivityInput {
  let todoId: String
  let dateKey: String
  let revision: Int?
  let title: String
  let startedAt: Date
  let timerStartedAt: Date
  let isPaused: Bool
  let pausedElapsedSeconds: Int
  let targetFocusMinutes: Int?
  let deepLink: String

  init(payload: NSDictionary) throws {
    let todoId = Self.readString(payload["todoId"])
    let dateKey = Self.readString(payload["dateKey"])
    let title = Self.readString(payload["title"])
    let startedAtMs = Self.readDouble(payload["startedAtMs"])
    let deviationSeconds = max(Int(Self.readDouble(payload["deviationSeconds"] ?? 0)), 0)
    let pausedAtMs = Self.readOptionalDouble(payload["pausedAtMs"])
    let targetFocusMinutes = Self.readOptionalInt(payload["targetFocusMinutes"])
    let deepLink = Self.resolveDeepLink(
      explicitDeepLink: Self.readString(payload["deepLink"]),
      path: Self.readString(payload["deepLinkPath"]),
      dateKey: dateKey,
      todoId: todoId
    )

    guard !todoId.isEmpty, !dateKey.isEmpty, startedAtMs > 0 else {
      throw NSError(
        domain: "FocusLiveActivity",
        code: 1,
        userInfo: [NSLocalizedDescriptionKey: "todoId, dateKey, startedAtMs are required."]
      )
    }

    let startedAt = Date(timeIntervalSince1970: startedAtMs / 1000)
    let pausedAt = pausedAtMs.map { Date(timeIntervalSince1970: $0 / 1000) }
    let elapsedReference = pausedAt ?? Date()
    let elapsedSeconds = max(Int(elapsedReference.timeIntervalSince(startedAt)) - deviationSeconds, 0)

    self.todoId = todoId
    self.dateKey = dateKey
    self.revision = payload["revision"] as? Int
    self.title = title.isEmpty ? "진행 중인 작업" : title
    self.startedAt = startedAt
    self.timerStartedAt = startedAt.addingTimeInterval(TimeInterval(deviationSeconds))
    self.isPaused = Self.readBool(payload["isPaused"]) || pausedAt != nil
    self.pausedElapsedSeconds = elapsedSeconds
    self.targetFocusMinutes = targetFocusMinutes
    self.deepLink = deepLink
  }

  @available(iOS 16.1, *)
  func attributes(ownerScope: String) -> FocusActivityAttributes {
    FocusActivityAttributes(todoId: todoId, dateKey: dateKey, ownerScope: ownerScope)
  }

  @available(iOS 16.1, *)
  func state(ownerScope: String) -> FocusActivityAttributes.ContentState {
    let showTitles = FocusLiveActivityCredentials.showsTitles(ownerScope)
    return FocusActivityAttributes.ContentState(
      title: showTitles ? String(title.prefix(96)) : "",
      startedAt: startedAt,
      timerStartedAt: timerStartedAt,
      isPaused: isPaused,
      pausedElapsedSeconds: pausedElapsedSeconds,
      targetFocusMinutes: targetFocusMinutes,
      deepLink: deepLink,
      showTitles: showTitles,
      revision: revision
    )
  }

  private static func readString(_ value: Any?) -> String {
    (value as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
  }

  private static func readDouble(_ value: Any?) -> Double {
    if let number = value as? NSNumber {
      return number.doubleValue
    }
    if let string = value as? String, let double = Double(string) {
      return double
    }
    return 0
  }

  private static func readOptionalDouble(_ value: Any?) -> Double? {
    let double = readDouble(value)
    return double > 0 ? double : nil
  }

  private static func readOptionalInt(_ value: Any?) -> Int? {
    if value is NSNull {
      return nil
    }
    let intValue = Int(readDouble(value))
    return intValue > 0 ? intValue : nil
  }

  private static func readBool(_ value: Any?) -> Bool {
    if let bool = value as? Bool {
      return bool
    }
    if let number = value as? NSNumber {
      return number.boolValue
    }
    return false
  }

  fileprivate static func resolveDeepLink(
    explicitDeepLink: String,
    path: String,
    dateKey: String,
    todoId: String
  ) -> String {
    if explicitDeepLink.contains("://") {
      return explicitDeepLink
    }

    let fallbackPath = "/date-tasks?date=\(dateKey)&todoId=\(todoId)"
    let targetPath = path.hasPrefix("/") ? path : fallbackPath
    let allowedCharacters = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))
    let encodedTargetPath = targetPath.addingPercentEncoding(withAllowedCharacters: allowedCharacters) ?? "%2Fdate-tasks"
    return "\(resolvePrimaryAppScheme()):///?focusPath=\(encodedTargetPath)"
  }

  fileprivate static func resolvePrimaryAppScheme() -> String {
    guard
      let urlTypes = Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]]
    else {
      return "mobile"
    }

    for urlType in urlTypes {
      guard let schemes = urlType["CFBundleURLSchemes"] as? [String] else {
        continue
      }

      if let scheme = schemes.first(where: { $0.hasPrefix("mobile") }) {
        return scheme
      }
    }

    return "mobile"
  }
}

@objc(FocusLiveActivityModule)
class FocusLiveActivityModule: RCTEventEmitter {
  override func supportedEvents() -> [String]! { [FocusControlOperation.changed.rawValue, DayloCapture.ready.rawValue, "DayloDictationProgress"] }

  override func startObserving() {
    NotificationCenter.default.addObserver(self, selector: #selector(controlChanged),
                                           name: FocusControlOperation.changed, object: nil)
    NotificationCenter.default.addObserver(self, selector: #selector(captureReady),
                                           name: DayloCapture.ready, object: nil)
  }

  override func stopObserving() {
    NotificationCenter.default.removeObserver(self, name: FocusControlOperation.changed, object: nil)
    NotificationCenter.default.removeObserver(self, name: DayloCapture.ready, object: nil)
  }

  @objc private func controlChanged(_ notification: Notification) {
    sendEvent(withName: FocusControlOperation.changed.rawValue, body: nil)
  }

  @objc private func captureReady(_ notification: Notification) {
    sendEvent(withName: DayloCapture.ready.rawValue, body: nil)
  }

  // 음성 권한과 마이크 시작·취소를 동일한 메인 큐에서 실행한다.
  @objc func capture(
    _ payload: NSDictionary,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      DayloCapture.handle(payload, progress: { [weak self] event in
        self?.sendEvent(withName: "DayloDictationProgress", body: event)
      }) { result in resolve(result) }
    }
  }

  @objc
  override class func requiresMainQueueSetup() -> Bool {
    false
  }

  @objc
  func isSupported(
    _ resolve: RCTPromiseResolveBlock,
    rejecter reject: RCTPromiseRejectBlock
  ) {
    guard #available(iOS 16.1, *) else {
      resolve(["supported": false, "enabled": false, "reason": "UNSUPPORTED_IOS_VERSION"])
      return
    }

    resolve([
      "supported": true,
      "enabled": ActivityAuthorizationInfo().areActivitiesEnabled,
    ])
  }

  @objc
  func configure(
    _ payload: NSDictionary,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: RCTPromiseRejectBlock
  ) {
    let loggedIn = (payload["loggedIn"] as? NSNumber)?.boolValue ?? false
    let token = FocusLiveActivityModule.readString(payload["token"])
    let apiOrigin = FocusLiveActivityModule.readString(payload["apiOrigin"])
    let ownerId = Self.readString(payload["ownerId"])
    let captureStore = DayloCaptureStore.shared
    captureStore?.suspend()
    let configured = FocusLiveActivityCredentials.update(
      loggedIn: loggedIn, token: token, apiOrigin: apiOrigin, ownerId: ownerId.isEmpty ? nil : ownerId
    )
    let nextScope = loggedIn ? FocusLiveActivityCredentials.configuredScope : nil
    let captureScope = captureStore?.configure(
      loggedIn: loggedIn, verifiedScope: configured && !ownerId.isEmpty ? nextScope : nil
    )
    DayloWidgetStore.configureCapture(scheme: FocusLiveActivityInput.resolvePrimaryAppScheme())
    DispatchQueue.main.async {
      DayloDictation.shared.clear(except: captureScope)
      DayloExport.shared.clear(except: captureScope)
    }
    FocusLiveActivityControlEvents.clear(except: nextScope)
    DayloWidgetStore.clear(except: ownerId.isEmpty ? nil : nextScope)
    if #available(iOS 16.1, *) {
      // 로그아웃·재설치·계정 교체 시 이전 실행만 정리한다.
      let focus = Activity<FocusActivityAttributes>.activities.filter { nextScope == nil || $0.attributes.ownerScope != nextScope }
      let flows = Activity<FlowActivityAttributes>.activities.filter { $0.attributes.ownerScope != nextScope }
      Task {
        for activity in focus { await Self.endActivity(activity, state: activity.contentState) }
        for activity in flows { await Self.endFlow(activity) }
        resolve(["configured": configured && (!loggedIn || nextScope != nil), "captureConfigured": captureScope != nil])
      }
      return
    }
    resolve(["configured": configured, "captureConfigured": captureScope != nil])
  }

  // 확장 번들에는 앱 스킴이 없으므로 검증된 앱에서만 복귀 스킴을 설정한다.
  @objc
  func syncWidget(
    _ payload: NSDictionary,
    resolver resolve: RCTPromiseResolveBlock,
    rejecter reject: RCTPromiseRejectBlock
  ) {
    resolve(DayloWidgetStore.sync(payload, scheme: FocusLiveActivityInput.resolvePrimaryAppScheme()))
  }

  // Web의 서버 상태 반영이 끝난 이벤트만 대기열에서 제거한다.
  @objc
  func ackPendingEvent(
    _ payload: NSDictionary,
    resolver resolve: RCTPromiseResolveBlock,
    rejecter reject: RCTPromiseRejectBlock
  ) {
    resolve(FocusLiveActivityControlEvents.acknowledge(Self.readString(payload["eventId"])))
  }

  private var lastActivityWrite: Task<Void, Never>?

  // Focus 시작·갱신·종료와 Flow 전환이 같은 카드를 바꾸므로 브리지 수신 순서대로 처리한다.
  private func enqueueActivityWrite(_ operation: @escaping () async -> Void) {
    let previous = lastActivityWrite
    lastActivityWrite = Task {
      await previous?.value
      await operation()
    }
  }

  @objc
  func syncFlow(
    _ payload: NSDictionary,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    guard #available(iOS 16.1, *),
          let credentials = FocusLiveActivityCredentials.read(),
          let ownerId = credentials.ownerId, ownerId == Self.readString(payload["ownerId"]) else {
      resolve(false)
      return
    }
    enqueueActivityWrite {
      do {
        let success = try await Self.applyFlow(payload, scope: credentials.scopeIdentifier)
        resolve(success)
      } catch {
        reject("FLOW_SYNC_FAILED", "페이지 실행 상태를 갱신하지 못했어요.", nil)
      }
    }
  }

  @available(iOS 16.1, *)
  private static func applyFlow(_ payload: NSDictionary, scope: String) async throws -> Bool {
    guard FocusLiveActivityCredentials.read()?.scopeIdentifier == scope else { return false }
    let showTitles = payload["showTitles"] as? Bool == true
    FocusLiveActivityCredentials.setTitles(showTitles, scope: scope)
    let timer = payload["activeTimer"] as? NSDictionary
    let focus = Activity<FocusActivityAttributes>.activities.filter { $0.attributes.ownerScope == scope }
    for activity in focus {
      var state = activity.contentState
      let previous = state
      if !showTitles {
        state.title = ""
        state.showTitles = false
      } else if readString(timer?["dateKey"]) == activity.attributes.dateKey,
                readString(timer?["todoId"]) == activity.attributes.todoId {
        state.title = String(readString(timer?["title"]).prefix(96))
        state.showTitles = true
      }
      if state != previous { await updateActivity(activity, state: state) }
    }
    let existing = Activity<FlowActivityAttributes>.activities.filter { $0.attributes.ownerScope == scope }
    // 캐시가 비어 아직 실행 상태를 모르는 경우에도 숨김은 즉시 반영한다.
    if !showTitles {
      for activity in existing where !activity.contentState.currentTitle.isEmpty || activity.contentState.nextTitle != nil {
        var hidden = activity.contentState
        hidden.currentTitle = ""
        hidden.nextTitle = nil
        await updateFlow(activity, state: hidden)
      }
    }
    guard let raw = payload["flow"] else { return true }
    if raw is NSNull {
      let ended = readString(payload["endedSessionId"])
      for activity in existing where ended.isEmpty || activity.attributes.sessionId == ended { await endFlow(activity) }
      return true
    }
    let flow = try JSONDecoder().decode(FlowSnapshot.self, from: JSONSerialization.data(withJSONObject: raw))
    let matching = existing.first { $0.attributes.sessionId == flow.sessionId }
    if let state = matching?.contentState,
       state.version > flow.version || state.revision > flow.revision { return false }
    for activity in existing where activity.id != matching?.id || flow.paused || timer != nil {
      await endFlow(activity)
    }
    guard !flow.paused, timer == nil else { return true }
    if focus.contains(where: {
      $0.attributes.dateKey == flow.dateKey && !$0.contentState.accepts(revision: flow.revision)
    }) { return false }
    guard FocusLiveActivityCredentials.read()?.scopeIdentifier == scope,
          ActivityAuthorizationInfo().areActivitiesEnabled else { return false }
    for activity in focus { await endActivity(activity, state: activity.contentState) }
    let link = FocusLiveActivityInput.resolveDeepLink(
      explicitDeepLink: "", path: readString(payload["deepLink"]), dateKey: flow.dateKey, todoId: flow.currentTodoId
    )
    let state = flow.state(deepLink: link, showTitles: showTitles)
    guard FocusLiveActivityCredentials.read()?.scopeIdentifier == scope else { return false }
    if let matching {
      if matching.contentState != state { await updateFlow(matching, state: state) }
      return true
    }
    let attributes = FlowActivityAttributes(
      sessionId: flow.sessionId, dateKey: flow.dateKey, pageId: flow.pageId, ownerScope: scope
    )
    let created: Activity<FlowActivityAttributes>
    if #available(iOS 16.2, *) {
      created = try Activity.request(attributes: attributes, content: ActivityContent(state: state, staleDate: nil))
    } else {
      created = try Activity.request(attributes: attributes, contentState: state)
    }
    guard FocusLiveActivityCredentials.read()?.scopeIdentifier == scope else {
      await endFlow(created)
      return false
    }
    return true
  }

  @available(iOS 16.1, *)
  private static func updateFlow(_ activity: Activity<FlowActivityAttributes>, state: FlowActivityAttributes.ContentState) async {
    guard activity.contentState.version <= state.version,
          activity.contentState.revision <= state.revision else { return }
    if #available(iOS 16.2, *) {
      await activity.update(ActivityContent(state: state, staleDate: nil))
    } else {
      await activity.update(using: state)
    }
  }

  @available(iOS 16.1, *)
  private static func endFlow(_ activity: Activity<FlowActivityAttributes>) async {
    if #available(iOS 16.2, *) {
      await activity.end(nil, dismissalPolicy: .immediate)
    } else {
      await activity.end(using: nil, dismissalPolicy: .immediate)
    }
  }

  @objc
  func start(
    _ payload: NSDictionary,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    guard #available(iOS 16.1, *) else {
      resolve(["supported": false, "started": false, "reason": "UNSUPPORTED_IOS_VERSION"])
      return
    }

    guard ActivityAuthorizationInfo().areActivitiesEnabled else {
      resolve(["supported": true, "started": false, "reason": "LIVE_ACTIVITIES_DISABLED"])
      return
    }

    guard let scope = FocusLiveActivityCredentials.read()?.scopeIdentifier else {
      resolve(["supported": true, "started": false, "reason": "AUTH_SCOPE_CHANGED"])
      return
    }

    do {
      let input = try FocusLiveActivityInput(payload: payload)
      enqueueActivityWrite {
        do {
          guard let activity = try await Self.startOrUpdateActivity(input, ownerScope: scope) else {
            resolve(["supported": true, "started": false, "reason": "AUTH_SCOPE_CHANGED"])
            return
          }
          resolve(["supported": true, "started": true, "activityId": activity.id])
        } catch {
          reject("FOCUS_LIVE_ACTIVITY_START_FAILED", error.localizedDescription, error)
        }
      }
    } catch {
      reject("FOCUS_LIVE_ACTIVITY_INVALID_PAYLOAD", error.localizedDescription, error)
    }
  }

  @objc
  func update(
    _ payload: NSDictionary,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    guard #available(iOS 16.1, *) else {
      resolve(["supported": false, "updated": false, "reason": "UNSUPPORTED_IOS_VERSION"])
      return
    }

    guard let scope = FocusLiveActivityCredentials.read()?.scopeIdentifier else {
      resolve(["supported": true, "updated": false, "reason": "AUTH_SCOPE_CHANGED"])
      return
    }

    do {
      let input = try FocusLiveActivityInput(payload: payload)
      enqueueActivityWrite {
        let updated = await Self.updateActivity(input, ownerScope: scope)
        resolve(["supported": true, "updated": updated])
      }
    } catch {
      reject("FOCUS_LIVE_ACTIVITY_INVALID_PAYLOAD", error.localizedDescription, error)
    }
  }

  @objc
  func end(
    _ payload: NSDictionary,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    guard #available(iOS 16.1, *) else {
      resolve(["supported": false, "ended": false, "reason": "UNSUPPORTED_IOS_VERSION"])
      return
    }

    let todoId = FocusLiveActivityModule.readString(payload["todoId"])
    let dateKey = FocusLiveActivityModule.readString(payload["dateKey"])
    guard let scope = FocusLiveActivityCredentials.read()?.scopeIdentifier else {
      resolve(["supported": true, "ended": false, "reason": "AUTH_SCOPE_CHANGED"])
      return
    }
    let revision = payload["revision"] as? Int
    enqueueActivityWrite {
      await Self.endActivities(todoId: todoId, dateKey: dateKey, revision: revision, ownerScope: scope)
      resolve(["supported": true, "ended": true])
    }
  }

  @objc
  func consumePendingControlEvent(
    _ resolve: RCTPromiseResolveBlock,
    rejecter reject: RCTPromiseRejectBlock
  ) {
    resolve(FocusLiveActivityControlEvents.consumePendingEvent() ?? NSNull())
  }

  @objc
  func currentActivitySnapshot(
    _ resolve: RCTPromiseResolveBlock,
    rejecter reject: RCTPromiseRejectBlock
  ) {
    guard #available(iOS 16.1, *) else {
      resolve(NSNull())
      return
    }

    guard let credentials = FocusLiveActivityCredentials.read(),
          let activity = Activity<FocusActivityAttributes>.activities.first(where: { $0.attributes.ownerScope == credentials.scopeIdentifier }) else {
      resolve(NSNull())
      return
    }

    let scope = credentials.scopeIdentifier
    let state = activity.contentState.presentation()
    var snapshot: [String: Any] = [
      "activityId": activity.id,
      "todoId": activity.attributes.todoId,
      "dateKey": activity.attributes.dateKey,
      "title": state.showTitles == true && FocusLiveActivityCredentials.showsTitles(scope) ? state.title : "",
      "startedAtMs": Int(state.startedAt.timeIntervalSince1970 * 1000),
      "timerStartedAtMs": Int(state.timerStartedAt.timeIntervalSince1970 * 1000),
      "isPaused": state.isPaused,
      "pausedElapsedSeconds": state.pausedElapsedSeconds,
      "deepLink": state.deepLink,
    ]

    if let control = state.control, let ownerId = credentials.ownerId {
      snapshot["ownerId"] = ownerId
      snapshot["operationId"] = control.id
      snapshot["phase"] = control.phase.rawValue
      snapshot["occurredAtMs"] = Int(control.occurredAt.timeIntervalSince1970 * 1000)
    }
    if let revision = state.revision { snapshot["revision"] = revision }
    if let targetFocusMinutes = state.targetFocusMinutes {
      snapshot["targetFocusMinutes"] = targetFocusMinutes
    } else {
      snapshot["targetFocusMinutes"] = NSNull()
    }

    resolve(snapshot)
  }

  @available(iOS 16.1, *)
  private static func startOrUpdateActivity(
    _ input: FocusLiveActivityInput, ownerScope: String
  ) async throws -> Activity<FocusActivityAttributes>? {
    guard FocusLiveActivityCredentials.read()?.scopeIdentifier == ownerScope else { return nil }
    let existing = Activity<FocusActivityAttributes>.activities
    // 늦은 웹 시작 응답으로 잠금화면에서 이미 갱신한 세션을 종료하지 않는다.
    if existing.contains(where: {
      $0.attributes.ownerScope == ownerScope && $0.attributes.dateKey == input.dateKey &&
        !$0.contentState.accepts(revision: input.revision)
    }) { return nil }
    let flows = Activity<FlowActivityAttributes>.activities.filter { $0.attributes.ownerScope == ownerScope }
    if let revision = input.revision, flows.contains(where: {
      $0.attributes.dateKey == input.dateKey && $0.contentState.revision > revision
    }) { return nil }
    for flow in flows { await endFlow(flow) }
    let matchingActivity = existing.first {
      $0.attributes.ownerScope == ownerScope && $0.attributes.todoId == input.todoId && $0.attributes.dateKey == input.dateKey &&
        abs($0.contentState.startedAt.timeIntervalSince(input.startedAt)) < 0.001
    }

    for activity in existing where activity.id != matchingActivity?.id {
      guard FocusLiveActivityCredentials.read()?.scopeIdentifier == ownerScope else { return nil }
      await endActivity(activity, state: activity.contentState)
    }

    guard FocusLiveActivityCredentials.read()?.scopeIdentifier == ownerScope else { return nil }
    if let matchingActivity {
      await updateActivity(matchingActivity, state: input.state(ownerScope: ownerScope))
      return FocusLiveActivityCredentials.read()?.scopeIdentifier == ownerScope ? matchingActivity : nil
    }

    let createdActivity: Activity<FocusActivityAttributes>
    if #available(iOS 16.2, *) {
      createdActivity = try Activity<FocusActivityAttributes>.request(
        attributes: input.attributes(ownerScope: ownerScope),
        content: ActivityContent(state: input.state(ownerScope: ownerScope), staleDate: nil),
        pushType: nil
      )
    } else {
      createdActivity = try Activity<FocusActivityAttributes>.request(
        attributes: input.attributes(ownerScope: ownerScope),
        contentState: input.state(ownerScope: ownerScope),
        pushType: nil
      )
    }
    guard FocusLiveActivityCredentials.read()?.scopeIdentifier == ownerScope else {
      await endActivity(createdActivity, state: createdActivity.contentState)
      return nil
    }
    return createdActivity
  }

  @available(iOS 16.1, *)
  private static func updateActivity(_ input: FocusLiveActivityInput, ownerScope: String) async -> Bool {
    guard FocusLiveActivityCredentials.read()?.scopeIdentifier == ownerScope,
          let activity = Activity<FocusActivityAttributes>.activities.first(where: {
            $0.attributes.ownerScope == ownerScope && $0.attributes.todoId == input.todoId && $0.attributes.dateKey == input.dateKey &&
              $0.contentState.accepts(revision: input.revision) &&
              abs($0.contentState.startedAt.timeIntervalSince(input.startedAt)) < 0.001
          }) else {
      return false
    }

    await updateActivity(activity, state: input.state(ownerScope: ownerScope))
    return FocusLiveActivityCredentials.read()?.scopeIdentifier == ownerScope
  }

  @available(iOS 16.1, *)
  private static func updateActivity(
    _ activity: Activity<FocusActivityAttributes>,
    state: FocusActivityAttributes.ContentState
  ) async {
    let previous = activity.contentState
    guard previous.accepts(revision: state.revision) else { return }
    var next = state
    // 복귀 직후 이전 버전으로 타이머를 덮지 않되, 제목 숨김은 대기 중에도 반영한다.
    if previous.preservesPreview(against: state.revision) {
      next = previous
      next.title = state.title
      next.showTitles = state.showTitles
      if next == previous { return }
    }
    if #available(iOS 16.2, *) {
      let expiry = next.control?.phase == .pending ? next.control?.expiresAt : nil
      await activity.update(ActivityContent(state: next, staleDate: expiry))
      return
    }

    await activity.update(using: next)
  }

  @available(iOS 16.1, *)
  private static func endActivities(todoId: String, dateKey: String, revision: Int?, ownerScope: String) async {
    guard FocusLiveActivityCredentials.read()?.scopeIdentifier == ownerScope else { return }
    let activities = Activity<FocusActivityAttributes>.activities.filter { activity in
      if activity.attributes.ownerScope != ownerScope { return false }
      if !todoId.isEmpty && activity.attributes.todoId != todoId {
        return false
      }
      if !dateKey.isEmpty && activity.attributes.dateKey != dateKey {
        return false
      }
      return true
    }

    for activity in activities {
      guard FocusLiveActivityCredentials.read()?.scopeIdentifier == ownerScope else { return }
      guard activity.contentState.accepts(revision: revision) else { continue }
      await endActivity(activity, state: activity.contentState)
    }
  }

  @available(iOS 16.1, *)
  private static func endActivity(
    _ activity: Activity<FocusActivityAttributes>,
    state: FocusActivityAttributes.ContentState
  ) async {
    if #available(iOS 16.2, *) {
      await activity.end(ActivityContent(state: state, staleDate: nil), dismissalPolicy: .immediate)
      return
    }

    await activity.end(using: state, dismissalPolicy: .immediate)
  }

  private static func readString(_ value: Any?) -> String {
    (value as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
  }
}
