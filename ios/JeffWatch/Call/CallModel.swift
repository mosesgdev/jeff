// "Jeff fragen": a voice call with GPT Live, like on the iPhone. Tap, speak, Jeff answers aloud, until Auflegen.
// The sound goes as frames to the iPhone over WatchConnectivity (CallWire.swift), the iPhone relays them to Jeff's
// server, the server to GPT Live (server/voice/watch.ts). No WebRTC or WebSocket on the watch (TN3135).
//
// The call is always closed cleanly, so no voice session keeps running (and costing) on its own: Auflegen, leaving
// the screen, the app going to the background, an interruption (a phone call), the iPhone out of reach or silent
// for `silentLimit`, and on the far ends the iPhone's and the server's own limits.
import AVFoundation
import Foundation
import Observation
import WatchConnectivity

@MainActor @Observable
final class CallModel {
  static let shared = CallModel()

  enum Phase: Equatable {
    case idle, connecting, listening, thinking, speaking
    case failed(String)
    case ended(String?)

    var word: String {
      switch self {
      case .idle, .connecting: "Verbindet …"
      case .listening: "Hört zu"
      case .thinking: "Jeff denkt nach"
      case .speaking: "Jeff spricht"
      case .failed: "Fehler"
      case .ended: "Beendet"
      }
    }
    var live: Bool { [.connecting, .listening, .thinking, .speaking].contains(self) }
  }

  private(set) var phase: Phase = .idle
  private(set) var muted = false
  /// Jeff's words as he says them (small, never instead of his voice).
  private(set) var line = ""
  /// Jeff's voice level 0…1 (the figure's ring) and the mic's.
  private(set) var voice: Double = 0
  private(set) var mic: Double = 0
  /// No echo cancellation on this route: nothing goes out while Jeff speaks.
  private(set) var halfDuplex = false

  @ObservationIgnored private var call: UInt32 = 0
  @ObservationIgnored private var server: CallServerState = .connecting
  @ObservationIgnored private var playing = false
  /// "Jeff spricht" holds through the short gaps between his words.
  @ObservationIgnored private var playedAt = Date.distantPast
  @ObservationIgnored private var heardAt = Date()
  @ObservationIgnored private var startedAt = Date()
  @ObservationIgnored private var ticker: Task<Void, Never>?
  @ObservationIgnored private var observers: [NSObjectProtocol] = []

  static let silentLimit: TimeInterval = 10
  static let connectLimit: TimeInterval = 15

  private let audio = CallAudio.shared

  func start() async {
    close(nil, tell: true)
    phase = .connecting; line = ""; muted = false; voice = 0; mic = 0; server = .connecting; playing = false
    #if DEBUG
    if WatchDemo.callDemo(self) { return }
    #endif
    guard await AVAudioApplication.requestRecordPermission() else {
      return fail("Kein Zugriff aufs Mikrofon. Erlaube es auf der Uhr in Einstellungen → Datenschutz → Mikrofon.")
    }
    let s = WCSession.default
    guard WCSession.isSupported(), s.activationState == .activated, s.isReachable else { return fail(PhoneLink.away) }
    guard phase == .connecting else { return }

    call = UInt32.random(in: 1...UInt32.max)
    CallInbox.open(call)
    CallLink.pipe.reset()
    let call = self.call
    audio.onFrame = { @Sendable d in
      #if DEBUG
      CallDebug.sent()
      #endif
      CallLink.send(CallFrame(.audio, call: call, payload: d))
    }
    audio.onLevel = { @Sendable m, v, p in Task { @MainActor in CallModel.shared.levels(call, m, v, p) } }
    do { try audio.start() } catch { return fail(error.localizedDescription) }
    halfDuplex = !audio.fullDuplex
    watchAudioSession()
    heardAt = Date(); startedAt = Date()
    CallLink.send(CallFrame(.start, call: call, text: #"{"v":1}"#))
    ticker = Task { [weak self] in
      while !Task.isCancelled {
        try? await Task.sleep(for: .seconds(2))
        self?.tick()
      }
    }
    #if DEBUG
    CallDebug.log.notice("call \(call) started, \(self.halfDuplex ? "half duplex" : "echo cancellation on", privacy: .public)")
    CallDebug.begin(call)
    #endif
  }

  func hangUp() { close(nil, tell: true) }

  func toggleMute() {
    guard phase.live else { return }
    muted.toggle()
    audio.setMuted(muted)
    CallLink.send(CallFrame(.mute, call: call, payload: Data([muted ? 1 : 0])))
  }

  /// The app went to the background (or the screen closed): no call goes on unseen.
  func leave() {
    if phase.live { close("Aufgelegt, weil Jeff nicht mehr vorne war.", tell: true) }
  }

  // MARK: from the iPhone

  func take(_ f: CallFrame) {
    guard f.call == call, phase.live else { return }
    heardAt = Date()
    switch f.kind {
    case .state:
      if let st = f.payload.first.flatMap(CallServerState.init(rawValue:)) {
        server = st
        // Mic frames go out from the moment GPT Live listens.
        audio.setSending(st != .connecting)
      }
      settle()
    case .line:
      // A short tail of what Jeff says: the latest words only.
      line = String((line + f.text).suffix(90))
      #if DEBUG
      CallDebug.log.notice("jeff says:\(f.text, privacy: .public)")
      #endif
    case .ended:
      close(f.text.isEmpty ? nil : f.text, tell: false)
    case .failed:
      fail(f.text.isEmpty ? "Das Gespräch ist abgebrochen." : f.text, tell: false)
    default:
      break
    }
  }

  private func levels(_ c: UInt32, _ m: Float, _ v: Float, _ p: Bool) {
    guard c == call, phase.live else { return }
    mic = Double(m)
    voice = Double(v)
    if p { playedAt = Date() }
    let now = p || Date().timeIntervalSince(playedAt) < 0.6
    if now != playing {
      playing = now
      settle()
    }
  }

  private func settle() {
    guard phase.live else { return }
    let next: Phase = server == .connecting ? .connecting : playing ? .speaking : server == .thinking ? .thinking : .listening
    if next != phase {
      phase = next
      #if DEBUG
      CallDebug.log.notice("phase \(next.word, privacy: .public)")
      #endif
    }
  }

  private func tick() {
    guard phase.live else { return }
    CallLink.send(CallFrame(.ping, call: call))
    if phase == .connecting && Date().timeIntervalSince(startedAt) > Self.connectLimit {
      return fail("Jeff antwortet nicht. Läuft Jeff auf dem iPhone?")
    }
    if Date().timeIntervalSince(heardAt) > Self.silentLimit { fail("Die Verbindung zum iPhone ist abgerissen.") }
  }

  func fail(_ msg: String, tell: Bool = true) {
    close(nil, tell: tell)
    phase = .failed(msg)
    #if DEBUG
    CallDebug.log.notice("failed: \(msg, privacy: .public)")
    #endif
  }

  /// Ends the call on this side (and on the iPhone's and server's when `tell`). Idempotent.
  private func close(_ reason: String?, tell: Bool) {
    let was = phase.live
    ticker?.cancel(); ticker = nil
    observers.forEach(NotificationCenter.default.removeObserver)
    observers = []
    audio.onFrame = nil
    audio.onLevel = nil
    audio.stop()
    // The hang-up carries how the link held up (counts only) for the server's log.
    if was && tell && call != 0 { CallLink.send(CallFrame(.hangup, call: call, payload: CallLink.pipe.report)) }
    CallInbox.open(0)
    #if DEBUG
    CallDebug.end()
    #endif
    voice = 0; mic = 0; playing = false
    if was { phase = .ended(reason) }
  }

  /// A phone call or Siri takes the audio: hang up. Headphones come or go: carry on over the new route.
  private func watchAudioSession() {
    let c = NotificationCenter.default
    observers.append(c.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { n in
      let began = (n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init(rawValue:)) == .began
      guard began else { return }
      MainActor.assumeIsolated { CallModel.shared.close("Unterbrochen, z. B. durch einen Anruf.", tell: true) }
    })
    observers.append(c.addObserver(forName: .AVAudioEngineConfigurationChange, object: nil, queue: .main) { _ in
      MainActor.assumeIsolated {
        let m = CallModel.shared
        guard m.phase.live, m.audio.stalled else { return }
        do {
          try m.audio.restart()
          m.halfDuplex = !m.audio.fullDuplex
          #if DEBUG
          CallDebug.log.notice("audio restarted on a new route")
          #endif
        } catch {
          m.fail("Der Ton hat gewechselt und ließ sich nicht wieder öffnen.")
        }
      }
    })
  }

  #if DEBUG
  /// Screenshots: a call in a fixed state, no sound, no iPhone.
  func demo(_ p: Phase, line: String = "", muted: Bool = false, voice: Double = 0, half: Bool = false) {
    phase = p; self.line = line; self.muted = muted; self.voice = voice; mic = p == .listening ? voice : 0; halfDuplex = half
  }
  #endif
}

/// Frames to the iPhone through a CallPipe (a receipt per message, at most two on the way, the rest bundled): the
/// link never builds up a backlog. A message the iPhone cannot be reached for ends the call. Called from the audio
/// thread too: nothing here is tied to the main actor.
enum CallLink {
  static let pipe = CallPipe { d, done in
    let s = WCSession.default
    guard s.activationState == .activated else { return done(false) }
    s.sendMessageData(d, replyHandler: { @Sendable _ in done(true) }, errorHandler: { @Sendable e in
      done(false)
      guard (e as? WCError)?.code == .notReachable else { return }
      Task { @MainActor in
        let m = CallModel.shared
        if m.phase.live { m.fail(PhoneLink.away, tell: false) }
      }
    })
  }

  nonisolated static func send(_ f: CallFrame) { pipe.push(f) }
}

/// Frames from the iPhone (WatchConnectivity's queue): Jeff's voice goes, back in order, straight to the speaker;
/// the rest to the model on the main actor. Frames of another call are dropped.
enum CallInbox {
  nonisolated(unsafe) private static var current: UInt32 = 0
  nonisolated(unsafe) private static var order = Reorder<Data>()
  nonisolated(unsafe) private static var waitGen = 0
  private static let lock = NSLock()

  nonisolated static func open(_ call: UInt32) {
    lock.lock(); current = call; order = Reorder<Data>(); waitGen += 1; lock.unlock()
  }

  nonisolated static func take(_ d: Data) {
    guard let f = CallFrame(d) else { return }
    lock.lock(); let c = current; lock.unlock()
    guard c != 0, f.call == c else { return }
    if f.kind == .voice, f.payload.count >= 2 {
      #if DEBUG
      CallDebug.voice()
      #endif
      let seq = UInt16(f.payload[f.payload.startIndex]) | UInt16(f.payload[f.payload.startIndex + 1]) << 8
      lock.lock()
      let ready = order.push(seq, f.payload)
      waitGen += 1
      let gen = waitGen, waits = order.waiting > 0
      lock.unlock()
      ready.forEach(CallAudio.shared.play)
      // One missing: what runs ahead does not wait for it long.
      if waits {
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.25) {
          lock.lock()
          let late = gen == waitGen ? order.flush() : []
          lock.unlock()
          late.forEach(CallAudio.shared.play)
        }
      }
    }
    Task { @MainActor in CallModel.shared.take(f) }
  }
}
