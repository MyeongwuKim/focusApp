import ActivityKit
import AppIntents
import Foundation
import SwiftUI
import WidgetKit

@available(iOS 16.1, *)
enum FocusLiveActivityPalette {
  static let canvas = Color(red: 248.0 / 255, green: 247.0 / 255, blue: 244.0 / 255)
  static let ink = Color(red: 35.0 / 255, green: 35.0 / 255, blue: 43.0 / 255)
  static let muted = Color(red: 104.0 / 255, green: 102.0 / 255, blue: 113.0 / 255)
  static let primary = Color(red: 99.0 / 255, green: 82.0 / 255, blue: 232.0 / 255)
  static let primaryInk = Color(red: 85.0 / 255, green: 67.0 / 255, blue: 207.0 / 255)
  static let accentSurface = Color(red: 234.0 / 255, green: 230.0 / 255, blue: 252.0 / 255)
  // Dynamic Island의 고정 검은 배경에서는 밝은 Iris 색으로 대비를 확보한다.
  static let islandAccent = Color(red: 177.0 / 255, green: 169.0 / 255, blue: 255.0 / 255)
  static let islandMuted = Color.white.opacity(0.72)
}

// 잠금화면·StandBy·Island가 숨긴 제목을 접근성 트리에도 남기지 않는다.
@available(iOS 16.1, *)
private extension FocusActivityAttributes.ContentState {
  var visibleTitle: String? { showTitles == true && !title.isEmpty ? title : nil }
}

@available(iOS 16.1, *)
private extension ActivityViewContext where Attributes == FocusActivityAttributes {
  var focusDisplay: FocusActivityAttributes.ContentState { state.presentation() }
}

@available(iOS 16.1, *)
private func elapsedLabel(_ seconds: Int) -> String {
  let safeSeconds = max(seconds, 0)
  let hours = safeSeconds / 3600
  let minutes = (safeSeconds % 3600) / 60
  let remainingSeconds = safeSeconds % 60

  if hours > 0 {
    return String(format: "%d:%02d:%02d", hours, minutes, remainingSeconds)
  }
  return String(format: "%02d:%02d", minutes, remainingSeconds)
}

@available(iOS 16.1, *)
private func deepLinkURL(_ context: ActivityViewContext<FocusActivityAttributes>) -> URL {
  URL(string: context.state.deepLink) ?? URL(string: "mobile:///?focusPath=%2Fdate-tasks")!
}

/** 두 모드의 조작을 동일한 원과 대비로 통일한다. Island 확장 버튼은 시각 크기보다 터치 영역이 크다. */
@available(iOS 16.1, *)
private struct ActivitySymbol: View {
  let symbol: String
  let island: Bool
  var primary = false
  var compact = false
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    let tint = island ? FocusLiveActivityPalette.islandAccent : FocusLiveActivityPalette.primary
    let surface = island ? Color.white.opacity(0.14) : FocusLiveActivityPalette.accentSurface
    let diameter: CGFloat = compact ? 26 : (island ? 36 : 44)
    Image(systemName: symbol)
      .contentTransition(reduceMotion ? .identity : .opacity)
      .animation(reduceMotion ? nil : .easeInOut(duration: 0.2), value: symbol)
      .font(.system(size: compact ? 12 : (island ? 15 : 18), weight: .semibold))
      .foregroundStyle(primary ? (island ? .black : Color.white) : tint)
      .frame(width: diameter, height: diameter)
      .background(primary ? tint : surface, in: Circle())
      .frame(width: compact ? 26 : 44, height: compact ? 26 : 44)
      .contentShape(Rectangle())
  }
}

@available(iOS 17.0, *)
private struct FocusLiveActivityControlButton: View {
  let context: ActivityViewContext<FocusActivityAttributes>
  var island = false
  var compact = false

  var body: some View {
    Button(intent: ToggleFocusLiveActivityIntent(
      todoId: context.attributes.todoId,
      dateKey: context.attributes.dateKey,
      shouldResume: context.focusDisplay.isPaused
    )) {
      ActivitySymbol(symbol: context.focusDisplay.isPaused ? "play.fill" : "pause.fill",
                     island: island, compact: compact)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(context.focusDisplay.isPaused ? "집중 재개" : "집중 일시정지")
  }
}

@available(iOS 16.1, *)
private struct FocusLiveActivityTimerValue: View {
  let context: ActivityViewContext<FocusActivityAttributes>
  let size: CGFloat
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    Group {
      if context.focusDisplay.isPaused {
        Text(elapsedLabel(context.focusDisplay.pausedElapsedSeconds))
      } else {
        Text(context.focusDisplay.timerStartedAt, style: .timer)
      }
    }
    .font(.system(size: size, weight: .bold))
    .monospacedDigit()
    .contentTransition(reduceMotion ? .identity : .numericText())
    .lineLimit(1)
    .minimumScaleFactor(0.62)
    .accessibilityLabel(context.focusDisplay.isPaused ? "집중 시간" : "집중 경과 시간")
  }
}

@available(iOS 16.1, *)
/**
 * 설정한 목표 집중시간 대비 경과 비율을 iOS의 시간 기반 진행 막대로 표시한다.
 * 집중 중에는 시스템이 timerStartedAt부터 목표 도달 시각까지의 진행률을 직접 갱신하고,
 * 일시정지하면 저장된 경과 시간 비율을 고정값으로 표시한다. 큰 타이머와 중복되는
 * 시스템 진행 시간 라벨은 숨겨 제한된 높이 안에 막대만 배치한다.
 */
private struct FocusLiveActivityProgressView: View {
  let context: ActivityViewContext<FocusActivityAttributes>
  let island: Bool

  var body: some View {
    if let targetMinutes = context.state.targetFocusMinutes {
      let targetSeconds = max(TimeInterval(targetMinutes * 60), 1)
      let targetReachedAt = context.focusDisplay.timerStartedAt.addingTimeInterval(targetSeconds)

      Group {
        if context.focusDisplay.isPaused {
          ProgressView(
            value: min(Double(context.focusDisplay.pausedElapsedSeconds) / targetSeconds, 1)
          )
        } else {
          ProgressView(
            timerInterval: context.focusDisplay.timerStartedAt...targetReachedAt,
            countsDown: false
          )
        }
      }
      .tint(island ? FocusLiveActivityPalette.islandAccent : FocusLiveActivityPalette.primary)
      .background(island ? Color.white.opacity(0.14) : FocusLiveActivityPalette.accentSurface, in: Capsule())
      .labelsHidden()
      .accessibilityLabel("목표 집중 시간 진행률")
    }
  }
}

/** 집중 시간은 시스템 타이머를 사용한다. 제목을 숨겨도 목표와 일시정지·재개는 유지한다. */
@available(iOS 16.1, *)
private struct FocusContent: View {
  let context: ActivityViewContext<FocusActivityAttributes>
  var island = false
  var standBy = false

  var body: some View {
    let muted = island ? FocusLiveActivityPalette.islandMuted : FocusLiveActivityPalette.muted
    VStack(alignment: .leading, spacing: 7) {
      HStack(spacing: 8) {
        Image(systemName: "circle.inset.filled")
          .foregroundStyle(island ? FocusLiveActivityPalette.islandAccent : FocusLiveActivityPalette.primary)
          .accessibilityHidden(true)
        if let title = context.state.visibleTitle {
          Text(title)
        }
        Spacer(minLength: 0)
        if let minutes = context.state.targetFocusMinutes {
          Text("\(minutes)분")
            .monospacedDigit()
            .accessibilityLabel("목표 \(minutes)분")
            .layoutPriority(1)
        }
      }
      .font(.subheadline.weight(.medium))
      .foregroundStyle(muted)
      .lineLimit(1)

      HStack(spacing: 12) {
        VStack(alignment: .leading, spacing: 0) {
          FocusLiveActivityTimerValue(context: context, size: island ? 36 : (standBy ? 48 : 44))
            .frame(maxWidth: .infinity, alignment: .leading)
          Text(context.focusDisplay.isPaused ? "일시정지" : "집중 중")
            .font(.footnote)
            .foregroundStyle(muted)
            .lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        if #available(iOS 17.0, *) {
          FocusLiveActivityControlButton(context: context, island: island)
        }
      }
      .foregroundStyle(island ? .white : FocusLiveActivityPalette.ink)

      if context.state.targetFocusMinutes != nil {
        FocusLiveActivityProgressView(context: context, island: island)
          .frame(height: 6)
      }
    }
    .dynamicTypeSize(...DynamicTypeSize.xLarge)
  }
}

@available(iOS 16.1, *)
private struct FocusLiveActivityPresentationView: View {
  @Environment(\.isActivityFullscreen) private var fullscreen
  @Environment(\.showsWidgetContainerBackground) private var showsBackground
  let context: ActivityViewContext<FocusActivityAttributes>

  var body: some View {
    FocusContent(context: context, standBy: fullscreen || !showsBackground)
      .padding(.horizontal, 16)
      .padding(.vertical, 12)
      .background(FocusLiveActivityPalette.canvas)
      .activityBackgroundTint(FocusLiveActivityPalette.canvas)
      .activitySystemActionForegroundColor(FocusLiveActivityPalette.ink)
      .widgetURL(deepLinkURL(context))
  }
}

/** 축소 영역의 기존 일시정지·재개를 유지하고, 확장하면 경과 시간과 목표를 함께 표시한다. */
@available(iOS 16.1, *)
struct FocusLiveActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: FocusActivityAttributes.self) { context in
      FocusLiveActivityPresentationView(context: context)
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.bottom) {
          FocusContent(context: context, island: true)
            .padding(.horizontal, 8)
        }
      } compactLeading: {
        FocusLiveActivityTimerValue(context: context, size: 13)
          .foregroundStyle(FocusLiveActivityPalette.islandAccent)
          .frame(width: 50)
      } compactTrailing: {
        compactControl(context)
      } minimal: {
        compactControl(context)
      }
      .widgetURL(deepLinkURL(context))
    }
  }

  @ViewBuilder
  private func compactControl(_ context: ActivityViewContext<FocusActivityAttributes>) -> some View {
    if #available(iOS 17.0, *) {
      FocusLiveActivityControlButton(context: context, island: true, compact: true)
    } else {
      Image(systemName: context.focusDisplay.isPaused ? "play.fill" : "pause.fill")
        .foregroundStyle(FocusLiveActivityPalette.islandAccent)
    }
  }
}

/** 완료한 상위 항목만 집계한다. 건너뛰기는 제목만 바뀌며 진행 수는 유지된다. */
@available(iOS 16.1, *)
private struct FlowProgress: View {
  let state: FlowActivityAttributes.ContentState
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    Text("\(state.doneCount)/\(state.todoCount)")
      .monospacedDigit()
      .lineLimit(1)
      .minimumScaleFactor(0.6)
      .contentTransition(reduceMotion ? .identity : .numericText())
      .accessibilityLabel("전체 \(state.todoCount)개 중 \(state.doneCount)개 완료")
  }
}

/** 완료 전후 칸의 위치를 고정한다. 6pt 칸과 2pt 여백을 확보할 수 없을 때만 비율로 축약한다. */
@available(iOS 16.1, *)
struct FlowRail: View {
  let todoCount: Int
  let doneCount: Int
  let island: Bool
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    let total = max(1, todoCount)
    let done = min(total, max(0, doneCount))
    let accent = island ? FocusLiveActivityPalette.islandAccent : FocusLiveActivityPalette.primary
    let track = island ? Color.white.opacity(0.16) : FocusLiveActivityPalette.accentSurface
    GeometryReader { geometry in
      let width = geometry.size.width
      let count = min(total, max(1, Int((width + 2) / 8)))
      let gap = min(4, max(2, (width - 6 * CGFloat(count)) / CGFloat(max(count - 1, 1))))
      let filled = CGFloat(done) * CGFloat(count) / CGFloat(total)
      HStack(spacing: gap) {
        ForEach(0..<count, id: \.self) { index in
          let fraction = min(1, max(0, filled - CGFloat(index)))
          if count == total {
            Capsule().fill(index < done ? accent : track)
          } else {
            // 축약된 마지막 완료 칸은 반올림하지 않아 전체 완료로 오인되지 않는다.
            Capsule().fill(track)
              .overlay(alignment: .leading) {
                GeometryReader { cell in
                  accent.frame(width: cell.size.width * fraction)
                }
              }
              .clipShape(Capsule())
          }
        }
      }
      .animation(reduceMotion ? nil : .easeInOut(duration: 0.3), value: done)
    }
    .frame(height: 6)
    .accessibilityHidden(true)
  }
}

/** 표시한 항목을 고정해 의도하지 않은 다음 항목 조작을 막는다. */
@available(iOS 17.0, *)
private struct FlowControl: View {
  let sessionId: String
  let state: FlowActivityAttributes.ContentState
  let action: String
  let island: Bool

  var body: some View {
    let isSkip = action == "SKIP"
    let isComplete = action == "COMPLETE"
    Button(intent: ControlFlowLiveActivityIntent(sessionId: sessionId, state: state, action: action)) {
      if isSkip && !island {
        HStack(spacing: 6) {
          Text("건너뛰기")
          Image(systemName: "forward.end")
        }
        .font(.footnote.weight(.medium))
        .foregroundStyle(FocusLiveActivityPalette.muted)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
      } else {
        ActivitySymbol(symbol: isComplete ? "checkmark" : (isSkip ? "forward.end" : "xmark"),
                       island: island, primary: isComplete)
      }
    }
    .buttonStyle(.plain)
    .accessibilityLabel(isComplete ? "할 일 완료" : (isSkip ? "건너뛰기" : "실행 종료"))
  }
}

/** 제목이 비공개이면 다음 제목과 조작을 함께 제거하고 진행도와 앱 복귀만 제공한다. */
@available(iOS 16.1, *)
private struct FlowContent: View {
  let sessionId: String
  let state: FlowActivityAttributes.ContentState
  var island = false
  var standBy = false
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      // 확장 영역에서는 카메라 양쪽으로 헤더를 옮겨 하단 조작의 높이를 확보한다.
      if !island {
        HStack(spacing: 8) {
          Image(systemName: "square.stack.3d.up")
            .accessibilityHidden(true)
          if state.currentTitle.isEmpty {
            Text("Daylo 열기")
          }
          Spacer(minLength: 0)
          FlowProgress(state: state)
        }
        .font(.subheadline.weight(.semibold))
        .foregroundStyle(island ? FocusLiveActivityPalette.islandAccent : FocusLiveActivityPalette.primaryInk)
      } else if state.currentTitle.isEmpty {
        Text("Daylo 열기")
          .font(.subheadline.weight(.semibold))
          .foregroundStyle(FocusLiveActivityPalette.islandAccent)
      }

      FlowRail(todoCount: state.todoCount, doneCount: state.doneCount, island: island)
        .padding(.top, island && !state.currentTitle.isEmpty ? 0 : 6)

      if !state.currentTitle.isEmpty {
        HStack(spacing: 10) {
          VStack(alignment: .leading, spacing: 3) {
            Text(state.currentTitle)
              .font(standBy ? .title3.weight(.semibold) : .headline)
              .lineLimit(1)
              .id(state.currentTodoId)
              .transition(reduceMotion ? .identity : .opacity)
            if let next = state.nextTitle, !next.isEmpty, typeSize <= .xLarge {
              Text("다음 · \(next)")
                .font(.footnote)
                .lineLimit(1)
                .foregroundStyle(island ? FocusLiveActivityPalette.islandMuted : FocusLiveActivityPalette.muted)
                .contentTransition(reduceMotion ? .identity : .opacity)
            }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          if #available(iOS 17.0, *), !island {
            control("COMPLETE")
          }
        }
        .padding(.top, 9)
        if #available(iOS 17.0, *) {
          HStack(spacing: 4) {
            Spacer(minLength: 0)
            if island { control("STOP") }
            control("SKIP")
            if island { control("COMPLETE") }
          }
        }
      }
    }
    .foregroundStyle(island ? .white : FocusLiveActivityPalette.ink)
    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
  }

  @available(iOS 17.0, *)
  private func control(_ action: String) -> some View {
    FlowControl(sessionId: sessionId, state: state, action: action, island: island)
  }
}

@available(iOS 16.1, *)
private struct FlowPresentation: View {
  let sessionId: String
  let state: FlowActivityAttributes.ContentState
  @Environment(\.isActivityFullscreen) private var fullscreen
  @Environment(\.showsWidgetContainerBackground) private var showsBackground

  var body: some View {
    FlowContent(sessionId: sessionId, state: state, standBy: fullscreen || !showsBackground)
      .padding(.horizontal, 16)
      .padding(.top, 12)
      .padding(.bottom, 6)
      .frame(minHeight: 76)
      .background(FocusLiveActivityPalette.canvas)
      .activityBackgroundTint(FocusLiveActivityPalette.canvas)
      .activitySystemActionForegroundColor(FocusLiveActivityPalette.ink)
      .widgetURL(URL(string: state.deepLink))
  }
}

/** 전면 카메라 아래에 제목과 조작을 모으고 축소 영역에는 페이지 아이콘과 진행 수를 남긴다. */
@available(iOS 16.1, *)
private struct FlowLiveActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: FlowActivityAttributes.self) { context in
      FlowPresentation(sessionId: context.attributes.sessionId, state: context.state)
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          Image(systemName: "square.stack.3d.up")
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(FocusLiveActivityPalette.islandAccent)
            .padding(.leading, 8)
            .accessibilityHidden(true)
        }
        DynamicIslandExpandedRegion(.trailing) {
          FlowProgress(state: context.state)
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(FocusLiveActivityPalette.islandAccent)
            .padding(.trailing, 8)
        }
        DynamicIslandExpandedRegion(.bottom) {
          FlowContent(sessionId: context.attributes.sessionId, state: context.state, island: true)
            .padding(.horizontal, 8)
        }
      } compactLeading: {
        Image(systemName: "square.stack.3d.up")
          .foregroundStyle(FocusLiveActivityPalette.islandAccent)
          .accessibilityHidden(true)
      } compactTrailing: {
        FlowProgress(state: context.state)
          .font(.caption.bold())
          .foregroundStyle(FocusLiveActivityPalette.islandAccent)
      } minimal: {
        FlowProgress(state: context.state)
          .font(.caption2.bold())
          .foregroundStyle(FocusLiveActivityPalette.islandAccent)
      }
      .widgetURL(URL(string: context.state.deepLink))
    }
  }
}

@main
@available(iOS 16.1, *)
struct DayloLiveActivities: WidgetBundle {
  var body: some Widget {
    FocusLiveActivityWidget()
    FlowLiveActivityWidget()
    DayloHomeWidget()
    DayloQuickCaptureWidget()
  }
}
