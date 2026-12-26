import SwiftUI
import WidgetKit

private struct CaptureEntry: TimelineEntry {
  let date = Date()
}

private struct CaptureProvider: TimelineProvider {
  func placeholder(in context: Context) -> CaptureEntry { CaptureEntry() }
  func getSnapshot(in context: Context, completion: @escaping (CaptureEntry) -> Void) { completion(CaptureEntry()) }
  func getTimeline(in context: Context, completion: @escaping (Timeline<CaptureEntry>) -> Void) {
    completion(Timeline(entries: [CaptureEntry()], policy: .never))
  }
}

@available(iOS 16.1, *)
private struct CaptureIcon: View {
  @Environment(\.widgetFamily) private var family
  @ViewBuilder private var content: some View {
    if family == .accessoryInline {
      Label("생각 기록", systemImage: "square.and.pencil")
    } else {
      ZStack {
        AccessoryWidgetBackground()
        Image(systemName: "square.and.pencil").font(.title2)
      }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel("생각 기록 열기")
    }
  }

  @ViewBuilder var body: some View {
    if #available(iOS 17, *) {
      content.containerBackground(.clear, for: .widget)
    } else {
      content
    }
  }
}

/** 제목 공개 여부와 관계없이 내용이나 수치 없이 입력 화면만 연다. */
@available(iOS 16.1, *)
struct DayloQuickCaptureWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: DayloWidgetStore.captureKind, provider: CaptureProvider()) { _ in
      CaptureIcon().widgetURL(DayloWidgetStore.captureURL)
    }
    .configurationDisplayName("생각 기록")
    .description("데일로를 열고 바로 생각을 적어요.")
    .supportedFamilies([.accessoryCircular, .accessoryInline])
  }
}
