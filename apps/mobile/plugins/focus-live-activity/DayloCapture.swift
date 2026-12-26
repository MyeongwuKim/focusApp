import AppIntents
import AVFoundation
import Foundation
import Speech
import UIKit

@available(iOS 16.0, *)
struct DayloCaptureIntent: AppIntent {
  static var title: LocalizedStringResource = "생각 기록 열기"
  static var description = IntentDescription("데일로에서 생각을 적거나 전달받은 텍스트를 확인해요.")
  static var openAppWhenRun: Bool = true
  static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

  @Parameter(title: "가져올 텍스트") var text: String?

  func perform() async throws -> some IntentResult & ProvidesDialog {
    guard let store = DayloCaptureStore.shared, let scope = store.scope else {
      return .result(dialog: "데일로에 로그인한 뒤 다시 실행해 주세요.")
    }
    guard store.enqueue(text: text ?? "", source: .shortcut, scope: scope) else {
      return .result(dialog: "데일로의 보관 대기열과 입력 길이를 확인해 주세요.")
    }
    NotificationCenter.default.post(name: DayloCapture.ready, object: nil)
    return .result(dialog: "데일로에서 확인해 주세요.")
  }
}

@available(iOS 16.0, *)
struct DayloShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(intent: DayloCaptureIntent(), phrases: [
      "\(.applicationName)에 생각 기록",
      "\(.applicationName) 기록 열기"
    ], shortTitle: "생각 기록", systemImageName: "square.and.pencil")
  }
}

/** 로그인한 계정과 일치할 때만 대기 중인 생각을 읽고 음성을 텍스트로 바꾼다. */
enum DayloCapture {
  static let ready = Notification.Name("DayloCaptureReady")
  typealias Reply = ([String: Any]) -> Void

  @MainActor static func handle(_ payload: NSDictionary, reply: @escaping Reply) {
    guard let owner = payload["ownerId"] as? String, !owner.isEmpty,
          let credentials = FocusLiveActivityCredentials.read(), credentials.ownerId == owner,
          let store = DayloCaptureStore.shared, store.scope == credentials.scopeIdentifier,
          let id = payload["id"] as? String, !id.isEmpty else {
      reply(["ok": false, "error": "UNAUTHORIZED"])
      return
    }
    let scope = credentials.scopeIdentifier
    switch payload["action"] as? String {
    case "NEXT":
      guard let item = store.next(scope: scope) else {
        reply(["ok": true, "item": NSNull()])
        return
      }
      reply(["ok": true, "item": ["id": item.id, "text": item.text, "source": item.source.rawValue]])
    case "ACK":
      reply(["ok": store.acknowledge(id: id, scope: scope)])
    case "START":
      DayloDictation.shared.start(id: id, scope: scope, reply: reply)
    case "STOP", "CANCEL":
      let cancelled = payload["action"] as? String == "CANCEL"
      reply(["ok": DayloDictation.shared.stop(id: id, scope: scope, cancel: cancelled)])
    default:
      reply(["ok": false, "error": "UNAVAILABLE"])
    }
  }
}

/** 오디오는 파일로 만들지 않고 기기 내 한국어 인식기에만 전달한다. */
@MainActor final class DayloDictation: NSObject {
  static let shared = DayloDictation()
  private let session = AVAudioSession.sharedInstance()
  private var priorAudio: (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var engine: AVAudioEngine?
  private var recognizer: SFSpeechRecognizer?
  private var task: SFSpeechRecognitionTask?
  private var pending: (id: String, scope: String, reply: DayloCapture.Reply, generation: UUID)?
  private var timeout: DispatchWorkItem?

  override private init() {
    super.init()
    let center = NotificationCenter.default
    center.addObserver(self, selector: #selector(interrupted), name: UIApplication.didEnterBackgroundNotification, object: nil)
    center.addObserver(self, selector: #selector(interrupted), name: AVAudioSession.interruptionNotification, object: session)
  }

  @objc private func interrupted() {
    finish(error: "CANCELLED")
  }

  /** 권한 대기 중에도 취소와 계정 변경을 반영하고 늦은 콜백의 녹음 시작을 방지한다. */
  func start(id: String, scope: String, reply: @escaping DayloCapture.Reply) {
    guard pending == nil else { reply(["ok": false, "error": "BUSY"]); return }
    guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "ko-KR")),
          recognizer.supportsOnDeviceRecognition else {
      reply(["ok": false, "error": "UNAVAILABLE"])
      return
    }
    self.recognizer = recognizer
    let generation = UUID()
    pending = (id, scope, reply, generation)
    setTimeout(75, generation: generation)
    SFSpeechRecognizer.requestAuthorization { status in
      DispatchQueue.main.async {
        guard self.pending?.generation == generation else { return }
        guard status == .authorized else { self.finish(error: "DENIED"); return }
        self.session.requestRecordPermission { granted in
          DispatchQueue.main.async {
            guard self.pending?.generation == generation else { return }
            guard granted else { self.finish(error: "DENIED"); return }
            self.begin(generation: generation)
          }
        }
      }
    }
  }

  private func begin(generation: UUID) {
    guard let pending, FocusLiveActivityCredentials.read()?.scopeIdentifier == pending.scope,
          DayloCaptureStore.shared?.scope == pending.scope,
          UIApplication.shared.applicationState != .background else {
      finish(error: "CANCELLED")
      return
    }
    guard let recognizer, recognizer.isAvailable else { finish(error: "UNAVAILABLE"); return }
    do {
      priorAudio = (session.category, session.mode, session.categoryOptions)
      try session.setCategory(.record, mode: .measurement)
      try session.setActive(true)
      let engine = AVAudioEngine()
      let node = engine.inputNode
      let format = node.outputFormat(forBus: 0)
      guard format.sampleRate > 0, format.channelCount > 0 else { finish(error: "UNAVAILABLE"); return }
      let request = SFSpeechAudioBufferRecognitionRequest()
      request.requiresOnDeviceRecognition = true
      request.shouldReportPartialResults = false
      self.request = request
      self.engine = engine
      node.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
        request.append(buffer)
      }
      engine.prepare()
      try engine.start()
      task = recognizer.recognitionTask(with: request) { result, error in
        let text = result?.isFinal == true ? result?.bestTranscription.formattedString : nil
        DispatchQueue.main.async {
          guard self.pending?.generation == generation else { return }
          if let text, !text.isEmpty { self.finish(text: text) }
          else if error != nil || text != nil { self.finish(error: "FAILED") }
        }
      }
      setTimeout(60, generation: generation)
    } catch { finish(error: "FAILED") }
  }

  /** 녹음은 최대 60초, 중지 후 최종 문장 대기는 최대 5초로 제한한다. */
  private func setTimeout(_ seconds: Int, generation: UUID) {
    timeout?.cancel()
    let timer = DispatchWorkItem { [weak self] in
      guard let self, let pending = self.pending, pending.generation == generation else { return }
      if self.engine == nil { self.finish(error: "FAILED") }
      else { _ = self.stop(id: pending.id, scope: pending.scope, cancel: false) }
    }
    timeout = timer
    DispatchQueue.main.asyncAfter(deadline: .now() + .seconds(seconds), execute: timer)
  }

  /** 현재 요청에 대해서만 중지하면 마지막 문장을 기다리고, 취소하면 즉시 버린다. */
  func stop(id: String, scope: String, cancel: Bool) -> Bool {
    guard let pending, pending.id == id, pending.scope == scope else { return false }
    if cancel || request == nil {
      finish(error: "CANCELLED")
    } else if engine != nil {
      endAudio()
      setTimeout(5, generation: pending.generation)
    }
    return true
  }

  /** 로그아웃·토큰 교체 시 다른 계정의 마이크가 열린 채로 남지 않게 한다. */
  func clear(except scope: String?) {
    if pending?.scope != scope { finish(error: "CANCELLED") }
  }

  private func endAudio() {
    engine?.stop()
    engine?.inputNode.removeTap(onBus: 0)
    engine = nil
    request?.endAudio()
    if let (category, mode, options) = priorAudio {
      try? session.setActive(false, options: .notifyOthersOnDeactivation)
      try? session.setCategory(category, mode: mode, options: options)
      priorAudio = nil
    }
  }

  private func finish(text: String? = nil, error: String = "FAILED") {
    guard let pending else { return }
    self.pending = nil
    timeout?.cancel()
    timeout = nil
    if engine != nil || priorAudio != nil { endAudio() }
    task?.cancel()
    task = nil
    request = nil
    recognizer = nil
    if let text, FocusLiveActivityCredentials.read()?.scopeIdentifier == pending.scope,
       DayloCaptureStore.shared?.scope == pending.scope {
      pending.reply(["ok": true, "text": text])
    } else {
      pending.reply(["ok": false, "error": error])
    }
  }
}
