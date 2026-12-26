import SwiftUI
import UniformTypeIdentifiers
import UIKit

/** 시스템 공유 시트에서 텍스트 한 건을 확인한 뒤 기기 내 대기열에만 추가한다. */
final class ShareViewController: UIViewController {
  private let model = SharePreview()
  private let store = DayloCaptureStore.shared
  private var previewScope: String?

  override func viewDidLoad() {
    super.viewDidLoad()
    let host = UIHostingController(rootView: ShareSheet(model: model, close: { [weak self] save in
      self?.finish(save: save)
    }))
    addChild(host)
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(host.view)
    host.didMove(toParent: self)
    preferredContentSize = CGSize(width: 420, height: 390)

    guard let scope = store?.scope else {
      model.error = "데일로에 로그인한 뒤 다시 공유해 주세요."
      return
    }
    previewScope = scope
    let items = extensionContext?.inputItems as? [NSExtensionItem] ?? []
    let providers = items.flatMap { $0.attachments ?? [] }
    if providers.isEmpty {
      show(items.first?.attributedContentText?.string)
      return
    }
    guard providers.count == 1, let provider = providers.first else {
      model.error = "텍스트나 링크 하나만 선택해 주세요."
      return
    }
    if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
      _ = provider.loadObject(ofClass: URL.self) { [weak self] url, _ in
        let text = url.flatMap { ["https", "http"].contains($0.scheme?.lowercased() ?? "") ? $0.absoluteString : nil }
        DispatchQueue.main.async { self?.show(text) }
      }
    } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
      _ = provider.loadObject(ofClass: NSString.self) { [weak self] item, _ in
        let text = item as? String
        DispatchQueue.main.async { self?.show(text) }
      }
    } else { show(nil) }
  }

  private func show(_ input: String?) {
    guard let text = input?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else {
      model.error = "일반 텍스트나 웹 링크만 보관할 수 있어요."
      return
    }
    guard text.utf16.count <= 8000 else {
      model.error = "8,000자 이내로 나눠서 공유해 주세요."
      return
    }
    model.text = text
  }

  private func finish(save: Bool) {
    guard !model.closing else { return }
    if save {
      guard let scope = previewScope, store?.enqueue(text: model.text, source: .share, scope: scope) == true else {
        model.error = "보관하지 못했어요. 데일로에서 로그인 상태와 대기 중인 생각을 확인해 주세요."
        return
      }
    }
    model.closing = true
    extensionContext?.completeRequest(returningItems: nil)
  }
}

private final class SharePreview: ObservableObject {
  @Published var text = ""
  @Published var error: String?
  @Published var closing = false
}

private struct ShareSheet: View {
  @ObservedObject var model: SharePreview
  let close: (Bool) -> Void
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      HStack {
        Text("생각 보관").font(.headline)
        Spacer()
        Button("취소") { close(false) }.foregroundStyle(.secondary).frame(minHeight: 44)
      }
      ScrollView {
        if let error = model.error {
          Text(error).foregroundStyle(.secondary)
        } else if model.text.isEmpty {
          ProgressView().accessibilityLabel("공유 내용 불러오는 중")
        } else {
          Text(verbatim: model.text).frame(maxWidth: .infinity, alignment: .leading)
        }
      }
      Text("이 기기에만 보관해요. 데일로를 열면 내용을 확인하고 가져올 수 있어요.")
        .font(.footnote).foregroundStyle(.secondary)
      Button { close(true) } label: {
        Text("데일로에 보관").font(.headline).frame(maxWidth: .infinity, minHeight: 44)
      }
      .buttonStyle(.borderedProminent)
      .tint(Color(red: 99/255, green: 82/255, blue: 232/255))
      .disabled(model.text.isEmpty || model.error != nil || model.closing)
    }
    .padding(.horizontal, 24)
    .padding(.vertical, 16)
    .background(scheme == .light ? Color(red: 248/255, green: 247/255, blue: 244/255) : Color(uiColor: .systemBackground))
  }
}
