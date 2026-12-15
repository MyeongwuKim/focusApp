import Foundation

// FocusActivityAttributes.swift와 함께 컴파일해 기기 시간이나 실제 계정 없이 표시 전이를 검증한다.
@main
enum FocusControlPreviewTests {
  static func main() throws {
    let start = Date(timeIntervalSince1970: 1700000000)
    let tap = start.addingTimeInterval(136)
    var state = FocusActivityAttributes.ContentState(
      title: "", startedAt: start, timerStartedAt: start.addingTimeInterval(20), isPaused: false,
      pausedElapsedSeconds: 0, deepLink: "", revision: 9)
    let legacy = try JSONEncoder().encode(state)
    precondition(!legacy.isEmpty)
    let old = try JSONDecoder().decode(FocusActivityAttributes.ContentState.self, from: legacy)
    precondition(old.presentation(at: tap) == state)
    state.control = FocusControlOperation(id: "pause", occurredAt: tap)
    let pause = state.presentation(at: tap.addingTimeInterval(3))
    precondition(pause.isPaused && pause.pausedElapsedSeconds == 116 && pause.revision == 9)
    precondition(!state.isPaused && !state.presentation(at: tap.addingTimeInterval(17)).isPaused)
    precondition(state.presentation(at: tap.addingTimeInterval(17)).control?.phase == .failed)
    precondition(state.preservesPreview(against: 9, at: tap))
    precondition(state.preservesPreview(against: nil, at: tap))
    precondition(!state.preservesPreview(against: 10, at: tap))
    precondition(!state.preservesPreview(against: 9, at: tap.addingTimeInterval(17)))
    state.control?.phase = .failed
    precondition(!state.presentation(at: tap).isPaused)
    state.isPaused = true
    state.pausedElapsedSeconds = 89
    state.control = FocusControlOperation(id: "resume", occurredAt: tap)
    let resume = state.presentation(at: tap.addingTimeInterval(3))
    precondition(!resume.isPaused && resume.timerStartedAt == tap.addingTimeInterval(-89))
    state.control?.phase = .confirmed
    precondition(state.presentation(at: tap) == state)
    print("Focus preview tests passed")
  }
}
