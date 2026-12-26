import Foundation

/** 임시 App Group 디렉터리에서 두 프로세스의 계정 전환과 지연된 ACK를 재현한다. */
@main
struct DayloCaptureStoreTest {
  static func main() throws {
    let path = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: path) }
    let group = "daylo-capture-test-" + UUID().uuidString
    let defaults = UserDefaults(suiteName: group)!
    defer { defaults.removePersistentDomain(forName: group) }
    let sessionKey = "focus-live-activity.keychain-scope"
    let app = DayloCaptureStore(directory: path, defaults: defaults)
    let share = DayloCaptureStore(directory: path, defaults: UserDefaults(suiteName: group)!)
    precondition(share.scope == nil)
    defaults.set("A", forKey: sessionKey)
    precondition(app.configure(loggedIn: true, verifiedScope: "A") == "A")
    let preview = share.scope!
    precondition(share.enqueue(text: "첫 번째", source: .share, scope: preview))
    precondition(app.enqueue(text: "", source: .shortcut, scope: "A"))
    let first = app.next(scope: "A")!
    precondition(first.text == "첫 번째" && app.next(scope: "A")?.id == first.id)
    // Keychain 재설정에 실패하면 이전 App Group 값이 남더라도 보관·조회·삭제할 수 없다.
    precondition(app.configure(loggedIn: true, verifiedScope: nil) == nil)
    precondition(share.scope == nil && app.next(scope: "A") == nil)
    precondition(!share.enqueue(text: "차단", source: .share, scope: preview))
    precondition(!app.enqueue(text: "차단", source: .shortcut, scope: preview))
    precondition(!app.acknowledge(id: first.id, scope: preview))
    precondition(app.configure(loggedIn: true, verifiedScope: "A") == "A")
    precondition(app.next(scope: "A") == first)
    // 저장소 자체에 접근할 수 없을 때는 별도 활성 표시를 해제해 오래된 미리보기도 거부한다.
    let unavailable = path.appendingPathComponent("unavailable")
    try Data().write(to: unavailable)
    let blocked = DayloCaptureStore(directory: unavailable, defaults: defaults)
    precondition(blocked.configure(loggedIn: true, verifiedScope: "A") == nil)
    precondition(share.scope == nil)
    precondition(!share.enqueue(text: "쓰기 실패", source: .share, scope: preview))
    precondition(app.configure(loggedIn: true, verifiedScope: "A") == "A")
    precondition(app.next(scope: "A") == first)
    precondition(!app.acknowledge(id: "stale", scope: "A"))
    precondition(app.acknowledge(id: first.id, scope: "A"))
    precondition(app.acknowledge(id: first.id, scope: "A"))
    let second = app.next(scope: "A")!
    precondition(second.source == .shortcut)
    // 미리보기를 연 뒤 인증 범위가 먼저 교체되어도 과거 계정에 저장할 수 없다.
    defaults.set("B", forKey: sessionKey)
    precondition(share.scope == nil)
    precondition(!share.enqueue(text: "차단", source: .share, scope: preview))
    precondition(!app.enqueue(text: "차단", source: .shortcut, scope: preview))
    precondition(app.configure(loggedIn: true, verifiedScope: "A") == nil)
    precondition(app.configure(loggedIn: true, verifiedScope: "B") == "B")
    precondition(app.next(scope: "B") == nil)
    precondition(!share.enqueue(text: "이전 계정", source: .share, scope: preview))
    precondition(!app.acknowledge(id: second.id, scope: "A"))
    precondition(!share.enqueue(text: String(repeating: "🌼", count: 4001), source: .share, scope: "B"))
    DispatchQueue.concurrentPerform(iterations: 10) { index in
      precondition(share.enqueue(text: "item-\(index)", source: .share, scope: "B"))
    }
    var texts = Set<String>()
    while let item = app.next(scope: "B") {
      texts.insert(item.text)
      precondition(app.acknowledge(id: item.id, scope: "B"))
    }
    precondition(texts.count == 10)
    precondition(share.enqueue(text: "로그아웃 전", source: .share, scope: "B"))
    precondition(app.configure(loggedIn: false, verifiedScope: nil) == nil)
    precondition(share.scope == nil)
    precondition(app.configure(loggedIn: true, verifiedScope: "B") == "B")
    precondition(app.next(scope: "B") == nil)
    print("DayloCaptureStore passed")
  }
}
