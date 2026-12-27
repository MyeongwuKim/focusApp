import Accelerate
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

  @MainActor static func handle(_ payload: NSDictionary, progress: @escaping Reply, reply: @escaping Reply) {
    // 문서가 교체되는 동안 인증이 사라져도 이미 연 공유 시트는 닫아야 한다.
    if payload["action"] as? String == "CANCEL_EXPORT", let id = payload["id"] as? String {
      DayloExport.shared.cancel(id: id)
      reply(["ok": true])
      return
    }
    guard let owner = payload["ownerId"] as? String, !owner.isEmpty,
          let credentials = FocusLiveActivityCredentials.read(), credentials.ownerId == owner,
          let store = DayloCaptureStore.shared, store.scope == credentials.scopeIdentifier,
          let id = payload["id"] as? String, !id.isEmpty else {
      reply(["ok": false, "error": "UNAUTHORIZED"])
      return
    }
    let scope = credentials.scopeIdentifier
    switch payload["action"] as? String {
    case "EXPORT":
      DayloExport.shared.present(payload, id: id, scope: scope, reply: reply)
    case "NEXT":
      guard let item = store.next(scope: scope) else {
        reply(["ok": true, "item": NSNull()])
        return
      }
      reply(["ok": true, "item": ["id": item.id, "text": item.text, "source": item.source.rawValue]])
    case "ACK":
      reply(["ok": store.acknowledge(id: id, scope: scope)])
    case "START":
      let generation = payload["generation"] as? NSNumber
      DayloDictation.shared.start(id: id, scope: scope, progress: { fields in
        guard let generation else { return }
        var event = fields
        event["id"] = id
        event["generation"] = generation
        progress(event)
      }, reply: reply)
    case "STOP", "CANCEL":
      let cancelled = payload["action"] as? String == "CANCEL"
      reply(["ok": DayloDictation.shared.stop(id: id, scope: scope, cancel: cancelled)])
    default:
      reply(["ok": false, "error": "UNAVAILABLE"])
    }
  }
}

/** 녹음별 입력 탭에서만 사용한다. 첫 채널의 RMS를 약 100ms마다 -55…-5dB 범위로 정규화한다. */
private final class DayloAudioMeter {
  private var nextSample: UInt64 = 0

  func level(_ buffer: AVAudioPCMBuffer) -> Float? {
    let now = DispatchTime.now().uptimeNanoseconds
    guard now >= nextSample, buffer.frameLength > 0, let samples = buffer.floatChannelData?[0] else { return nil }
    nextSample = now + 100_000_000
    var rms: Float = 0
    vDSP_rmsqv(samples, vDSP_Stride(buffer.stride), &rms, vDSP_Length(buffer.frameLength))
    guard rms.isFinite else { return nil }
    return min(1, max(0, (20 * log10(max(rms, 0.00001)) + 55) / 50))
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
  private var pending: (id: String, scope: String, progress: DayloCapture.Reply, reply: DayloCapture.Reply, generation: UUID)?
  private var partial = ""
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
  func start(id: String, scope: String, progress: @escaping DayloCapture.Reply, reply: @escaping DayloCapture.Reply) {
    guard pending == nil else { reply(["ok": false, "error": "BUSY"]); return }
    guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "ko-KR")),
          recognizer.supportsOnDeviceRecognition else {
      reply(["ok": false, "error": "UNAVAILABLE"])
      return
    }
    self.recognizer = recognizer
    let generation = UUID()
    pending = (id, scope, progress, reply, generation)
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
      guard format.sampleRate > 0, format.channelCount > 0 else { finish(error: "MICROPHONE"); return }
      let request = SFSpeechAudioBufferRecognitionRequest()
      request.requiresOnDeviceRecognition = true
      request.shouldReportPartialResults = true
      self.request = request
      self.engine = engine
      let meter = DayloAudioMeter()
      node.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
        request.append(buffer)
        guard let level = meter.level(buffer) else { return }
        DispatchQueue.main.async { self.report(["level": level], generation: generation) }
      }
      task = recognizer.recognitionTask(with: request) { result, error in
        let text = result?.bestTranscription.formattedString
        let final = result?.isFinal == true
        DispatchQueue.main.async {
          guard self.pending?.generation == generation else { return }
          if let text, !text.isEmpty, text != self.partial {
            self.partial = text
            if !final { self.report(["text": text], generation: generation) }
          }
          if final, let text, !text.isEmpty { self.finish(text: text) }
          else if error != nil || final {
            let reason = error.map { Self.failureCode($0 as NSError) } ?? "NO_SPEECH"
            self.finishRecognition(error: reason)
          }
        }
      }
      engine.prepare()
      try engine.start()
      report(["level": 0], generation: generation)
      setTimeout(60, generation: generation)
    } catch { finish(error: "MICROPHONE") }
  }

  /** 이전 탭에서 늦게 전달된 값이나 중지·계정 변경 이후의 진행 정보는 폐기한다. */
  private func report(_ fields: [String: Any], generation: UUID) {
    guard let pending, pending.generation == generation, engine != nil,
          FocusLiveActivityCredentials.configuredScope == pending.scope,
          UIApplication.shared.applicationState != .background else { return }
    pending.progress(fields)
  }

  /** 인식 결과나 시스템 오류 원문을 노출하지 않고 설정 문제와 일시적인 서비스 중단을 구분한다. */
  nonisolated static func failureCode(_ error: NSError) -> String {
    switch (error.domain, error.code) {
    case ("kLSRErrorDomain", 102): return "LANGUAGE_MISSING"
    case ("kLSRErrorDomain", 201): return "DICTATION_DISABLED"
    case ("kLSRErrorDomain", 301): return "CANCELLED"
    case ("kAFAssistantErrorDomain", 1700): return "DENIED"
    case ("kAFAssistantErrorDomain", 1110): return "NO_SPEECH"
    case ("kLSRErrorDomain", 300), ("kAFAssistantErrorDomain", 1100),
         ("kAFAssistantErrorDomain", 1101), ("kAFAssistantErrorDomain", 1107):
      return "START_INTERRUPTED"
    default: return "RECOGNITION_FAILED"
    }
  }

  /** 녹음은 최대 60초, 중지 후 최종 문장 대기는 최대 5초로 제한한다. */
  private func setTimeout(_ seconds: Int, generation: UUID) {
    timeout?.cancel()
    let timer = DispatchWorkItem { [weak self] in
      guard let self, let pending = self.pending, pending.generation == generation else { return }
      if self.engine == nil { self.finishRecognition(error: "FAILED") }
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

  /** 중지 후 인식기가 최종 문장을 돌려주지 않으면 마지막 부분 문장을 사용한다. 취소는 이 경로를 거치지 않는다. */
  private func finishRecognition(error: String) {
    let fallback = engine == nil && !partial.isEmpty ? partial : nil
    finish(text: fallback, error: error)
  }

  private func finish(text: String? = nil, error: String = "FAILED") {
    guard let pending else { return }
    self.pending = nil
    partial = ""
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
