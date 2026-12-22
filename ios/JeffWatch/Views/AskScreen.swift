// Jeff fragen: the watch records, the iPhone has it transcribed on mini1 (/api/voice/transcribe) and sends the
// words into Jeff's chat session (the same session as the iPhone's Jeff chat and GPT Live), then the watch asks
// for the answer. States: Hört zu / Denkt nach / Antwort / Fehler. If Jeff takes longer, the watch says a notice
// will come (the server's push does the rest). The answer can be read aloud.
import AVFoundation
import SwiftUI

@MainActor @Observable
final class AskFlow {
  enum Phase: Equatable {
    case listening
    case thinking(heard: String?)
    case answer(String)
    /// Jeff takes longer: the answer comes as a notice.
    case later(heard: String)
    case failed(String)
    /// Sent, but no confirmation came back: not repeated.
    case unclear(String)
  }
  var phase: Phase = .listening
  /// 0…1, the voice's loudness while recording (the bars).
  var level: Double = 0
  private var recorder: AVAudioRecorder?
  private var meter: Task<Void, Never>?
  private var work: Task<Void, Never>?
  private let speech = AVSpeechSynthesizer()
  /// How long the watch waits for the answer before handing over to the notice.
  static let patience: TimeInterval = 45
  static let maxRecording: TimeInterval = 30

  var file: URL { FileManager.default.temporaryDirectory.appendingPathComponent("jeff-frage.m4a") }

  func start() {
    #if DEBUG
    if WatchDemo.askPhase(self) { return }
    #endif
    stopSpeaking()
    phase = .listening
    level = 0
    Task {
      guard await AVAudioApplication.requestRecordPermission() else {
        phase = .failed("Kein Zugriff aufs Mikrofon. Erlauben unter Einstellungen → Datenschutz → Mikrofon.")
        return
      }
      do {
        let s = AVAudioSession.sharedInstance()
        try s.setCategory(.record, mode: .default)
        try s.setActive(true)
        // AAC, mono, 16 kHz: small enough to hand to the iPhone in a few messages, enough for whisper.
        let r = try AVAudioRecorder(url: file, settings: [
          AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 16_000, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 24_000,
        ])
        r.isMeteringEnabled = true
        guard r.record(forDuration: Self.maxRecording) else { throw APIFailure("Aufnahme ging nicht.") }
        recorder = r
        #if DEBUG
        if WatchDemo.take("ask") { Task { try? await Task.sleep(for: .seconds(2)); self.finish() } }
        #endif
        meter = Task { [weak self] in
          while let self, !Task.isCancelled, self.recorder?.isRecording == true {
            self.recorder?.updateMeters()
            let db = Double(self.recorder?.averagePower(forChannel: 0) ?? -60)
            self.level = max(0, min(1, (db + 50) / 45))
            try? await Task.sleep(for: .milliseconds(90))
          }
          // Stopped by the time limit: send what is there.
          if let self, self.phase == .listening, self.recorder != nil { self.finish() }
        }
      } catch {
        phase = .failed("Aufnahme ging nicht: \(error.localizedDescription)")
      }
    }
  }

  /// "Fertig": stop and send.
  func finish() {
    guard phase == .listening, let r = recorder else { return }
    r.stop()
    recorder = nil
    meter?.cancel()
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    phase = .thinking(heard: nil)
    let url = file
    work = Task { await send(url) }
  }

  func cancel() {
    recorder?.stop()
    recorder = nil
    meter?.cancel()
    work?.cancel()
    stopSpeaking()
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  private func send(_ url: URL) async {
    let link = PhoneLink.shared
    guard let audio = try? Data(contentsOf: url), audio.count > 800 else { phase = .failed("Nichts aufgenommen."); return }
    try? FileManager.default.removeItem(at: url)
    // 1. The recording, in parts; the last part's reply is the transcript.
    let id = UUID().uuidString
    let parts = WatchWire.parts(audio)
    var heard: String?
    for (i, p) in parts.enumerated() {
      if Task.isCancelled { return }
      switch await link.send(.audio(id: id, part: i, of: parts.count, data: p)) {
      case .part: continue
      case .text(let t): heard = t
      case .failed(let m), .unclear(let m): phase = .failed(m); return
      default: phase = .failed("Das iPhone hat unverständlich geantwortet."); return
      }
    }
    guard let heard else { phase = .failed("Nichts verstanden."); return }
    phase = .thinking(heard: heard)
    // 2. The words to Jeff: once (a fresh id per question; never resent by itself).
    let session: String, since: Double
    switch await link.send(.ask(id: UUID().uuidString, text: heard)) {
    case .asked(let s, let t): session = s; since = t
    case .unclear(let m): phase = .unclear(m); return
    case .failed(let m): phase = .failed(m); return
    default: phase = .failed("Das iPhone hat unverständlich geantwortet."); return
    }
    // 3. The answer, while Alex looks; after a while the notice takes over.
    let end = Date().addingTimeInterval(Self.patience)
    while Date() < end {
      try? await Task.sleep(for: .seconds(2))
      if Task.isCancelled { return }
      switch await link.send(.askStatus(session: session, since: since)) {
      case .answer(let a): phase = .answer(a); return
      case .failed(let m) where m != PhoneLink.away: phase = .failed(m); return
      default: continue
      }
    }
    phase = .later(heard: heard)
  }

  func speak(_ text: String) {
    stopSpeaking()
    let u = AVSpeechUtterance(string: text)
    u.voice = AVSpeechSynthesisVoice(language: "de-DE")
    speech.speak(u)
  }
  func stopSpeaking() { if speech.isSpeaking { speech.stopSpeaking(at: .immediate) } }
}

struct APIFailure: LocalizedError {
  let message: String
  init(_ m: String) { message = m }
  var errorDescription: String? { message }
}

struct AskScreen: View {
  @State private var flow = AskFlow()
  @Environment(\.dismiss) private var dismiss
  @Environment(\.accessibilityReduceMotion) private var reduce

  var body: some View {
    ScrollView {
      VStack(spacing: 6) {
        // Smaller once the answer is there, so more of it shows at once.
        JeffFigure(mode: figure, size: answering ? 52 : 84)
          .animation(.spring(duration: 0.3, bounce: 0), value: answering)
          .padding(.top, 2)
        Text(title)
          .font(.headline)
          .multilineTextAlignment(.center)
          .accessibilityAddTraits(.isHeader)
        content
      }
      .frame(maxWidth: .infinity)
      .padding(.bottom, 8)
    }
    .scrollIndicators(.hidden)
    .background(W.ground)
    .onAppear { flow.start() }
    .onDisappear { flow.cancel() }
  }

  private var answering: Bool { if case .answer = flow.phase { true } else { false } }

  private var figure: JeffFigure.Mode {
    switch flow.phase {
    case .thinking: .work
    case .answer: .done
    default: .idle
    }
  }

  private var title: String {
    switch flow.phase {
    case .listening: "Hört zu"
    case .thinking: "Jeff denkt nach …"
    case .answer: "Jeff"
    case .later: "Das dauert länger"
    case .failed, .unclear: "Hat nicht geklappt"
    }
  }

  @ViewBuilder private var content: some View {
    switch flow.phase {
    case .listening:
      Bars(level: flow.level, still: reduce).padding(.vertical, 4)
      Button("Fertig") { flow.finish() }.buttonStyle(WatchButton(primary: true))
      Button("Abbrechen") { dismiss() }.buttonStyle(WatchButton())
    case .thinking(let heard):
      if let heard { quote(heard) } else { Text("Schreibt mit …").font(.footnote).foregroundStyle(W.ink2) }
    case .answer(let a):
      Text(a)
        .font(.body)
        .foregroundStyle(W.read)
        .frame(maxWidth: .infinity, alignment: .leading)
        .fixedSize(horizontal: false, vertical: true)
      Button { flow.speak(a) } label: { Label("Vorlesen", systemImage: "speaker.wave.2.fill") }.buttonStyle(WatchButton(primary: true))
      Button("Neue Frage") { flow.start() }.buttonStyle(WatchButton())
    case .later(let heard):
      quote(heard)
      Text("Die Antwort kommt als Mitteilung.").font(.body).foregroundStyle(W.read).multilineTextAlignment(.center)
      Button("Fertig") { dismiss() }.buttonStyle(WatchButton(primary: true))
    case .failed(let m):
      Text(m).font(.footnote).foregroundStyle(W.read).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
      Button("Erneut versuchen") { flow.start() }.buttonStyle(WatchButton(primary: true))
    case .unclear(let m):
      Text(m).font(.footnote).foregroundStyle(W.need).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
      Button("Fertig") { dismiss() }.buttonStyle(WatchButton())
    }
  }

  private func quote(_ s: String) -> some View {
    Text("„\(s)“").font(.footnote).foregroundStyle(W.read).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
  }
}

/// The voice as seven bars; still with Reduce Motion.
private struct Bars: View {
  let level: Double
  let still: Bool
  private let weights: [Double] = [0.45, 0.8, 0.6, 1, 0.6, 0.8, 0.45]
  var body: some View {
    HStack(spacing: 4) {
      ForEach(weights.indices, id: \.self) { i in
        Capsule()
          .fill(.white)
          .frame(width: 4, height: still ? 12 : 6 + 20 * level * weights[i])
      }
    }
    .frame(height: 28)
    .animation(still ? nil : .easeOut(duration: 0.1), value: level)
    .accessibilityLabel("Aufnahme läuft")
  }
}
