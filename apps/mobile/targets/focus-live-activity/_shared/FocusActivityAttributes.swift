import ActivityKit
import Foundation

// API 요청과 응답 유실 후 재조회가 각각 최대 7초다. 프로세스 종료 시에도 임시 표시는 만료된다.
struct FocusControlOperation: Codable, Hashable {
  enum Phase: String, Codable { case pending, confirmed, failed }
  let id: String
  let occurredAt: Date
  var phase: Phase = .pending
  var expiresAt: Date { occurredAt.addingTimeInterval(16) }
  static let changed = Notification.Name("DayloFocusControlChanged")
}

@available(iOS 16.1, *)
struct FocusActivityAttributes: ActivityAttributes {
  public struct ContentState: Codable, Hashable {
    var title: String
    var startedAt: Date
    var timerStartedAt: Date
    var isPaused: Bool
    var pausedElapsedSeconds: Int
    var targetFocusMinutes: Int?
    var deepLink: String
    var showTitles: Bool? = nil
    var revision: Int? = nil
    var control: FocusControlOperation? = nil

    // 서버 시각은 원본에 유지하고 잠금화면과 WebView에서 같은 탭 시각으로 표시한다.
    func presentation(at now: Date = Date()) -> Self {
      guard let control, control.phase == .pending else { return self }
      var view = self
      guard now < control.expiresAt else {
        view.control?.phase = .failed
        return view
      }
      view.isPaused = !isPaused
      if isPaused {
        view.timerStartedAt = control.occurredAt.addingTimeInterval(-TimeInterval(pausedElapsedSeconds))
      } else {
        view.pausedElapsedSeconds = max(0, Int(control.occurredAt.timeIntervalSince(timerStartedAt)))
      }
      return view
    }

    func preservesPreview(against incoming: Int?, at now: Date = Date()) -> Bool {
      guard let control, control.phase == .pending, now < control.expiresAt else { return false }
      guard let incoming else { return true }
      return incoming <= (revision ?? -1)
    }

    // 구 앱·웹의 버전 없는 상태도 읽는다. 버전 비교는 같은 계정과 날짜 안에서만 한다.
    func accepts(revision incoming: Int?) -> Bool {
      guard let revision, let incoming else { return true }
      return incoming >= revision
    }
  }

  var todoId: String
  var dateKey: String
  var ownerScope: String? = nil
}

// 페이지 실행의 식별자는 고정하고 체크·건너뛰기로 변하는 대상과 버전만 갱신한다.
@available(iOS 16.1, *)
struct FlowActivityAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    var currentTodoId: String
    var currentTitle: String
    var nextTitle: String?
    var doneCount: Int
    var todoCount: Int
    var version: Int
    var revision: Int
    var deepLink: String
  }

  var sessionId: String
  var dateKey: String
  var pageId: String
  var ownerScope: String
}

// App Intent와 WebView가 동일한 서버 스냅샷을 사용한다. 숨김 상태에서는 제목을 저장하지 않는다.
struct FlowSnapshot: Decodable {
  let sessionId: String
  let dateKey: String
  let pageId: String
  let currentTodoId: String
  let currentTitle: String
  let nextTitle: String?
  let doneCount: Int
  let todoCount: Int
  let version: Int
  let revision: Int
  let paused: Bool

  // WebView가 닫힌 동안 다음 항목으로 넘어가면 기존 앱 스킴과 날짜·페이지를 유지하고 복귀 대상만 바꾼다.
  func updatedLink(_ deepLink: String) -> String {
    guard var url = URLComponents(string: deepLink),
          let path = url.queryItems?.first(where: { $0.name == "focusPath" })?.value,
          var target = URLComponents(string: path) else { return deepLink }
    target.queryItems = (target.queryItems ?? []).filter { $0.name != "todoId" } + [
      URLQueryItem(name: "todoId", value: currentTodoId)
    ]
    url.queryItems = [URLQueryItem(name: "focusPath", value: target.string)]
    return url.string ?? deepLink
  }

  @available(iOS 16.1, *)
  func state(deepLink: String, showTitles: Bool) -> FlowActivityAttributes.ContentState {
    .init(
      currentTodoId: currentTodoId,
      currentTitle: showTitles ? String(currentTitle.prefix(96)) : "",
      nextTitle: showTitles ? nextTitle.map { String($0.prefix(96)) } : nil,
      doneCount: doneCount, todoCount: todoCount, version: version,
      revision: revision, deepLink: deepLink
    )
  }
}

// 홈 화면에는 전체 일지 대신 수치와 화면에 보일 최대 두 행만 보관한다.
// scope는 위젯 표시 세대의 임의 ID이며 Keychain 자격이나 소유자 ID를 포함하지 않는다.
struct DayloWidgetItem: Codable, Equatable, Identifiable {
  let id: String
  let pageId: String
  let title: String
  let url: URL
}

struct DayloWidgetSnapshot: Codable, Equatable {
  let dateKey: String
  let revision: Int
  let doneCount: Int
  let todoCount: Int
  let showTitles: Bool
  let items: [DayloWidgetItem]
  let url: URL
  let scope: String
}

// 서버 일지와 페이지 순서로 전달된 WebView 요약을 같은 기준으로 변환한다.
struct WidgetDay: Decodable {
  struct Todo: Decodable {
    let id: String
    let pageId: String
    let content: String?
    let done: Bool
    let order: Int?
  }
  struct Page: Decodable {
    let id: String
    let order: Int
  }
  let dateKey: String
  let revision: Int
  let todos: [Todo]
  let pages: [Page]?

  func summary(publicTitles: Bool, scheme: String, scope: String) -> DayloWidgetSnapshot? {
    func link(pageId: String?, todoId: String? = nil) -> URL? {
      var path = URLComponents()
      path.path = "/date-tasks"
      var params = [URLQueryItem(name: "date", value: dateKey)]
      if let pageId { params.append(URLQueryItem(name: "page", value: pageId)) }
      if let todoId { params.append(URLQueryItem(name: "todoId", value: todoId)) }
      path.queryItems = params
      var url = URLComponents()
      url.scheme = scheme
      url.host = ""
      url.path = "/"
      url.queryItems = [URLQueryItem(name: "focusPath", value: path.string)]
      return url.url
    }

    var pending = todos.filter { !$0.done }
    if let pages {
      let ranks = Dictionary(pages.map { ($0.id, $0.order) }, uniquingKeysWith: min)
      pending.sort {
        (ranks[$0.pageId] ?? Int.max, $0.order ?? 0) < (ranks[$1.pageId] ?? Int.max, $1.order ?? 0)
      }
    }
    guard revision >= 0, let url = link(pageId: pending.first?.pageId) else { return nil }
    var items = [DayloWidgetItem]()
    if publicTitles {
      for todo in pending.prefix(2) {
        guard let title = todo.content?.trimmingCharacters(in: .whitespacesAndNewlines), !title.isEmpty,
              !todo.id.isEmpty, !todo.pageId.isEmpty,
              let target = link(pageId: nil, todoId: todo.id) else { return nil }
        items.append(.init(id: todo.id, pageId: todo.pageId, title: String(title.prefix(160)), url: target))
      }
    }
    return DayloWidgetSnapshot(dateKey: dateKey, revision: revision, doneCount: todos.count - pending.count,
      todoCount: todos.count, showTitles: publicTitles, items: items, url: url, scope: scope)
  }
}
