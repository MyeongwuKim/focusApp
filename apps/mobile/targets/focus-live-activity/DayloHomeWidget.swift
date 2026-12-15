import SwiftUI
import WidgetKit
import AppIntents

private struct TodayEntry: TimelineEntry {
  let date: Date
  let summary: DayloWidgetSnapshot?
}

/// 자정에는 어제의 제목과 조작을 먼저 내린다. 새 날짜 조회가 늦어도 빈 날로 표시하지 않는다.
private struct TodayProvider: TimelineProvider {
  func placeholder(in context: Context) -> TodayEntry {
    TodayEntry(date: Date(), summary: nil)
  }

  func getSnapshot(in context: Context, completion: @escaping (TodayEntry) -> Void) {
    let now = Date()
    if context.isPreview {
      let sample = DayloWidgetSnapshot(dateKey: DayloWidgetStore.today(now), revision: 0,
        doneCount: 2, todoCount: 5, showTitles: false, items: [],
        url: URL(fileURLWithPath: "/"), scope: "")
      completion(TodayEntry(date: now, summary: sample))
    } else {
      completion(TodayEntry(date: now, summary: DayloWidgetStore.read()))
    }
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<TodayEntry>) -> Void) {
    Task {
      let latest = await DayloWidgetStore.refresh()
      let now = Date()
      let midnight = Calendar.current.dateInterval(of: .day, for: now)?.end ?? now.addingTimeInterval(86400)
      let current = latest?.dateKey == DayloWidgetStore.today(now) ? latest : nil
      let entries = [TodayEntry(date: now, summary: current), TodayEntry(date: midnight, summary: nil)]
      completion(Timeline(entries: entries, policy: .after(min(midnight, now.addingTimeInterval(1800)))))
    }
  }
}

@available(iOS 16.1, *)
private struct TodayView: View {
  let entry: TodayEntry
  @Environment(\.widgetFamily) private var family
  @Environment(\.dynamicTypeSize) private var typeSize
  private typealias Palette = FocusLiveActivityPalette

  private var dateLabel: some View {
    Text(DayloWidgetStore.today(entry.date).suffix(5).replacingOccurrences(of: "-", with: "."))
      .font(.system(size: 18, weight: .bold))
  }

  private func count(_ summary: DayloWidgetSnapshot, large: Bool) -> some View {
    Text("\(summary.doneCount)/\(summary.todoCount)")
      .font(.system(size: large ? 44 : 16, weight: large ? .bold : .semibold))
      .foregroundStyle(large ? Palette.ink : Palette.primaryInk)
      .minimumScaleFactor(0.45)
      .accessibilityLabel("전체 \(summary.todoCount)개 중 \(summary.doneCount)개 완료")
  }

  private func rail(_ summary: DayloWidgetSnapshot) -> some View {
    FlowRail(todoCount: summary.todoCount, doneCount: summary.doneCount, island: false)
  }

  /// 체크와 본문은 서로 다른 터치 영역이다. 구버전에서는 행 전체가 원래 페이지를 연다.
  @ViewBuilder private func row(_ item: DayloWidgetItem, summary: DayloWidgetSnapshot) -> some View {
    HStack(spacing: 0) {
      if #available(iOS 17.0, *) {
        Button(intent: CompleteWidgetTodoIntent(snapshot: summary, item: item)) {
          Circle().stroke(Palette.muted, lineWidth: 1.4)
            .frame(width: 22, height: 22)
            .frame(width: 44, height: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(item.title) 완료")
        .padding(.leading, -10)
      }
      Link(destination: item.url) {
        Text(item.title)
          .font(.body.weight(.medium))
          .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
          .contentShape(Rectangle())
      }
    }
    .privacySensitive()
  }

  @ViewBuilder private func medium(_ summary: DayloWidgetSnapshot, height: CGFloat) -> some View {
    HStack {
      dateLabel
      Spacer()
      count(summary, large: false)
    }
    if summary.showTitles && !summary.items.isEmpty {
      rail(summary).padding(.top, 10)
      Spacer(minLength: 2)
      row(summary.items[0], summary: summary)
      if summary.items.count > 1 && height >= 130 && typeSize <= .xLarge {
        Rectangle().fill(Palette.ink.opacity(0.1)).frame(height: 0.5).padding(.leading, 34)
        row(summary.items[1], summary: summary)
      }
      Spacer(minLength: 0)
    } else {
      Spacer()
      HStack(alignment: .lastTextBaseline) {
        let percent = Int((100 * Double(summary.doneCount) / Double(summary.todoCount)).rounded(.down))
        (Text("\(percent)").font(.system(size: 44, weight: .bold)) +
         Text("%").font(.system(size: 26, weight: .semibold)))
          .minimumScaleFactor(0.65)
        Spacer()
        openLabel
      }
      Spacer()
      rail(summary)
    }
  }

  private var openLabel: some View {
    Text("Daylo 열기").font(.subheadline.weight(.semibold)).foregroundStyle(Palette.primaryInk)
  }

  private var content: some View {
    GeometryReader { bounds in
      let inset: CGFloat = bounds.size.height < 160 ? 12 : 16
      VStack(alignment: .leading, spacing: 0) {
        if let summary = entry.summary, summary.todoCount > 0 {
          if family == .systemSmall {
            dateLabel
            Spacer()
            count(summary, large: true)
            Spacer()
            rail(summary)
          } else {
            medium(summary, height: bounds.size.height - 2 * inset)
          }
        } else {
          dateLabel
          Spacer()
          if entry.summary == nil {
            openLabel
          } else {
            Text("오늘 할 일 없음").font(.subheadline.weight(.medium)).foregroundStyle(Palette.muted)
          }
          Spacer()
        }
      }
      .lineLimit(1)
      .monospacedDigit()
      .foregroundStyle(Palette.ink)
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
      .padding(inset)
    }
    .widgetURL(entry.summary?.url)
  }

  @ViewBuilder var body: some View {
    if #available(iOS 17.0, *) {
      content.containerBackground(for: .widget) { Palette.canvas }
    } else {
      content.background(Palette.canvas)
    }
  }
}

@available(iOS 16.1, *)
struct DayloHomeWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: DayloWidgetStore.kind, provider: TodayProvider()) { entry in
      TodayView(entry: entry)
    }
    .configurationDisplayName("오늘의 할 일")
    .description("오늘의 진행률과 남은 할 일을 확인해요.")
    .supportedFamilies([.systemSmall, .systemMedium])
    .contentMarginsDisabled()
  }
}
