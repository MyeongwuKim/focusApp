import CoreText
import UIKit

/** 월별 기록 한 건을 앱 전용 임시 폴더에 만들고 사용자가 고른 대상에만 공유한다. */
@MainActor final class DayloExport {
  static let shared = DayloExport()
  private let queue = DispatchQueue(label: "daylo.record-export", qos: .userInitiated)
  private let root = FileManager.default.temporaryDirectory.appendingPathComponent("DayloRecords", isDirectory: true)
  private var pending: (id: String, scope: String, directory: URL, reply: DayloCapture.Reply)?
  private weak var sheet: UIActivityViewController?

  private init() {
    // 강제 종료로 남은 파일은 다음 세션 시작 시 새 작업보다 먼저 정리한다.
    queue.async { [root] in try? FileManager.default.removeItem(at: root) }
  }

  func present(_ payload: NSDictionary, id: String, scope: String, reply: @escaping DayloCapture.Reply) {
    guard pending == nil else { reply(["ok": false, "error": "BUSY"]); return }
    guard let month = payload["month"] as? String, month.utf8.count == 7,
          month.range(of: #"^[0-9]{4}-(0[1-9]|1[0-2])$"#, options: .regularExpression) != nil,
          let format = payload["format"] as? String, ["pdf", "md"].contains(format),
          let text = payload["text"] as? String, text.utf16.count <= 200_000,
          !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
      reply(["ok": false, "error": "FAILED"])
      return
    }
    let directory = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
    let url = directory.appendingPathComponent("Daylo-\(month).\(format)")
    pending = (id, scope, directory, reply)
    queue.async {
      do {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
          attributes: [.protectionKey: FileProtectionType.complete])
        let data = format == "pdf" ? try Self.pdf(text, month: month) : Data(text.utf8)
        try data.write(to: url, options: [.completeFileProtection])
        DispatchQueue.main.async { self.share(url, directory: directory) }
      } catch {
        DispatchQueue.main.async { self.finish(directory, error: "FAILED") }
      }
    }
  }

  /** 렌더링 중 계정이 바뀌거나 WebView가 닫히면 다른 화면에 이전 문서를 띄우지 않는다. */
  private func share(_ file: URL, directory: URL) {
    guard let pending, pending.directory == directory else { return }
    guard DayloCaptureStore.shared?.scope == pending.scope,
          FocusLiveActivityCredentials.read()?.scopeIdentifier == pending.scope else {
      finish(directory, error: "UNAUTHORIZED")
      return
    }
    guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene })
            .first(where: { $0.activationState == .foregroundActive }),
          let host = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController,
          host.viewIfLoaded?.window != nil, host.presentedViewController == nil else {
      finish(directory, error: "UNAVAILABLE")
      return
    }
    let share = UIActivityViewController(activityItems: [file], applicationActivities: nil)
    share.popoverPresentationController?.sourceView = host.view
    share.popoverPresentationController?.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.midY, width: 1, height: 1)
    share.completionWithItemsHandler = { _, completed, _, error in
      DispatchQueue.main.async {
        self.finish(directory, error: error != nil ? "FAILED" : completed ? nil : "CANCELLED")
      }
    }
    sheet = share
    host.present(share, animated: true)
  }

  func clear(except scope: String?) {
    if let pending, pending.scope != scope { cancel(id: pending.id) }
  }

  func cancel(id: String) {
    guard let pending, pending.id == id else { return }
    sheet?.dismiss(animated: false)
    finish(pending.directory, error: "CANCELLED")
  }

  private func finish(_ directory: URL, error: String?) {
    guard let pending, pending.directory == directory else { return }
    self.pending = nil
    sheet = nil
    queue.async { try? FileManager.default.removeItem(at: directory) }
    if let error { pending.reply(["ok": false, "error": error]) }
    else { pending.reply(["ok": true]) }
  }

  /** Core Text가 실제로 배치한 UTF-16 범위 다음부터 이어 그려 긴 한글 문장과 이모지를 보존한다. */
  nonisolated private static func pdf(_ text: String, month: String) throws -> Data {
    let paper = CGRect(x: 0, y: 0, width: 595, height: 842)
    let body = CGPath(rect: paper.insetBy(dx: 44, dy: 64), transform: nil)
    let style = NSMutableParagraphStyle()
    style.lineSpacing = 5
    let content = NSAttributedString(string: text, attributes: [.font: UIFont.systemFont(ofSize: 12),
      .paragraphStyle: style, .foregroundColor: UIColor.black])
    let setter = CTFramesetterCreateWithAttributedString(content)
    var index = 0
    let data = UIGraphicsPDFRenderer(bounds: paper).pdfData { context in
      var page = 1
      while index < content.length {
        let frame = CTFramesetterCreateFrame(setter, CFRange(location: index, length: 0), body, nil)
        let length = CTFrameGetVisibleStringRange(frame).length
        guard length > 0 else { return }
        context.beginPage()
        ("Daylo    \(month)   ·   \(page)" as NSString).draw(at: CGPoint(x: 44, y: 28), withAttributes: [
          .font: UIFont.boldSystemFont(ofSize: 13), .foregroundColor: UIColor(red: 0.38, green: 0.32, blue: 0.9, alpha: 1)])
        let cg = context.cgContext
        cg.saveGState()
        cg.textMatrix = .identity
        cg.translateBy(x: 0, y: paper.height)
        cg.scaleBy(x: 1, y: -1)
        CTFrameDraw(frame, cg)
        cg.restoreGState()
        index += length
        page += 1
      }
    }
    guard index == content.length else { throw CocoaError(.fileWriteUnknown) }
    return data
  }
}
