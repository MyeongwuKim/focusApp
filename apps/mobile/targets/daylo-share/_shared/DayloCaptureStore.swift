import Foundation
import Darwin

/** 공유 시트와 단축어가 남긴 입력을 본앱의 명시적인 확인 전까지 로그인 범위별로 보관한다. */
struct DayloCaptureStore {
  enum Source: String, Codable { case share, shortcut }
  struct Item: Codable, Equatable {
    let id: String
    let text: String
    let source: Source
  }
  private struct Queue: Codable, Equatable {
    var scope: String?
    var suspended: Bool?
    var entries: [Item] = []
    var lastAccepted: String?
  }

  private static let suffix = ".DayloShare"
  private static let sessionKey = "focus-live-activity.keychain-scope"
  private static let captureKey = "daylo-capture.active-scope"
  static var shared: DayloCaptureStore? {
    guard var bundle = Bundle.main.bundleIdentifier else { return nil }
    if bundle.hasSuffix(suffix) { bundle.removeLast(suffix.count) }
    let group = "group.\(bundle).focus-live-activity"
    guard let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group),
          let defaults = UserDefaults(suiteName: group) else { return nil }
    return DayloCaptureStore(directory: root.appendingPathComponent("DayloCapture", isDirectory: true), defaults: defaults)
  }

  let directory: URL
  let defaults: UserDefaults
  var scope: String? { access { activeScope($0) } ?? nil }

  // 확장 화면을 연 뒤 인증이 바뀔 수 있어 매 작업의 잠금 안에서 세 범위를 다시 확인한다.
  private func activeScope(_ state: Queue) -> String? {
    guard state.suspended != true, let scope = state.scope,
          defaults.string(forKey: Self.sessionKey) == scope,
          defaults.string(forKey: Self.captureKey) == scope else { return nil }
    return scope
  }

  /** 인증 갱신에 들어가면 대기열 파일과 별개로 이전 계정의 접근부터 정지한다. */
  func suspend() {
    defaults.removeObject(forKey: Self.captureKey)
  }

  /** 일시적인 Keychain 실패는 기존 항목을 보존하고, 명시적 로그아웃·다른 세션의 인증 때만 비운다. */
  func configure(loggedIn: Bool, verifiedScope: String?) -> String? {
    suspend()
    let verified = loggedIn && verifiedScope == defaults.string(forKey: Self.sessionKey) ? verifiedScope : nil
    let activated = access { state in
      if !loggedIn {
        state = Queue()
      } else if let verified, !verified.isEmpty {
        if state.scope != verified { state = Queue(scope: verified) }
        state.suspended = nil
        return true
      } else {
        state.suspended = true
      }
      return false
    }
    guard activated == true, let verified, defaults.string(forKey: Self.sessionKey) == verified else { return nil }
    defaults.set(verified, forKey: Self.captureKey)
    return verified
  }

  /** 미리보기를 연 뒤 계정이 바뀐 경우 저장을 거절하고 기존 대기열을 보존한다. */
  func enqueue(text: String, source: Source, scope: String) -> Bool {
    let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !scope.isEmpty, value.utf16.count <= 8000, source == .shortcut || !value.isEmpty else { return false }
    return access { state in
      guard activeScope(state) == scope, state.entries.count < 30 else { return false }
      state.entries.append(Item(id: UUID().uuidString, text: value, source: source))
      return true
    } ?? false
  }

  /** 재진입하면 아직 사용자가 처리하지 않은 같은 항목을 돌려준다. */
  func next(scope: String) -> Item? {
    access { state in activeScope(state) == scope ? state.entries.first : nil } ?? nil
  }

  /** 늦은 중복 응답으로 다음 원문이 삭제되지 않게 첫 항목의 ID까지 비교한다. */
  func acknowledge(id: String, scope: String) -> Bool {
    access { state in
      guard activeScope(state) == scope else { return false }
      if state.lastAccepted == id { return true }
      guard state.entries.first?.id == id else { return false }
      state.lastAccepted = id
      state.entries.removeFirst()
      return true
    } ?? false
  }

  // 잠금 파일과 교체 대상 파일을 분리해 앱과 확장의 읽기·수정·저장을 직렬화한다.
  private func access<T>(_ operation: (inout Queue) -> T) -> T? {
    do {
      var folder = directory
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      var attributes = URLResourceValues()
      attributes.isExcludedFromBackup = true
      try folder.setResourceValues(attributes)
      let lock = open(folder.appendingPathComponent("lock").path, O_CREAT | O_RDWR, 0o600)
      guard lock >= 0 else { return nil }
      defer { close(lock) }
      guard flock(lock, LOCK_EX) == 0 else { return nil }
      defer { flock(lock, LOCK_UN) }
      let file = folder.appendingPathComponent("pending")
      var state = FileManager.default.fileExists(atPath: file.path)
        ? try JSONDecoder().decode(Queue.self, from: Data(contentsOf: file))
        : Queue()
      let original = state
      let result = operation(&state)
      if state != original {
        try JSONEncoder().encode(state).write(to: file, options: [.atomic, .completeFileProtection])
      }
      return result
    } catch { return nil }
  }
}
