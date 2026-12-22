// "Jeff fragen": a voice call with GPT Live, like on the iPhone. Tap, speak, Jeff answers aloud, until Auflegen.
// The sound goes as frames to the iPhone over WatchConnectivity (CallWire.swift), the iPhone relays them to Jeff's
// server, the server to GPT Live (server/voice/watch.ts). No WebRTC or WebSocket on the watch (TN3135).
//
// The call is always closed cleanly, so no voice session keeps running (and costing) on its own: Auflegen, leaving
// the screen, the app going to the background, an interruption (a phone call), the iPhone out of reach or silent
// for `silentLimit`, and on the far ends the iPhone's and the server's own limits.
//
// Never a silent failure: Jeff's words arriving while none of his voice plays for `voiceLimit` ends the call with a
// clear message. Each call leaves a report (CallDiag) that goes to the server's log through the iPhone.
import AVFoundation
import Foundation
import os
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
  /// Jeff's voice level 0…1 and the mic's (the glow follows them).
  private(set) var voice: Double = 0
  private(set) var mic: Double = 0

  @ObservationIgnored private var call: UInt32 = 0
  @ObservationIgnored private var server: CallServerState = .connecting
  @ObservationIgnored private var playing = false
  /// "Jeff spricht" holds through the short gaps between his words.
  @ObservationIgnored private var playedAt = Date.distantPast
  @ObservationIgnored private var heardAt = Date()
  @ObservationIgnored private var startedAt = Date()
  @ObservationIgnored private var ticker: Task<Void, Never>?
  @ObservationIgnored private var observers: [NSObjectProtocol] = []
  /// Jeff's words came in since then, and the number of his frames heard by then (the "silent voice" check).
  @ObservationIgnored private var wordsAt: (date: Date, heard: Int, kept: Int)?

  static let silentLimit: TimeInterval = 10
  static let connectLimit: TimeInterval = 15
  /// His words came, his voice did not play: after this long the call ends with a clear message.
  static let voiceLimit: TimeInterval = 8

  private let audio = CallAudio.shared

  func start() async {
    close(nil, tell: true, why: "neues Gespräch")
    phase = .connecting; line = ""; muted = false; voice = 0; mic = 0; server = .connecting; playing = false; wordsAt = nil
    #if DEBUG
    if WatchDemo.callDemo(self) { return }
    #endif
    guard await AVAudioApplication.requestRecordPermission() else {
      return fail("Kein Zugriff aufs Mikrofon. Erlaube es auf der Uhr in Einstellungen → Datenschutz → Mikrofon.")
    }
    let s = WCSession.default
    guard WCSession.isSupported(), s.activationState == .activated, s.isReachable else { return fail(PhoneLink.away, why: "iPhone nicht erreichbar") }
    guard phase == .connecting else { return }

    call = UInt32.random(in: 1...UInt32.max)
    CallInbox.open(call)
    CallLink.pipe.reset()
    let call = self.call
    CallDiag.begin(call)
    let h = CallAudio.Handlers(
      frame: { @Sendable d in
        #if DEBUG
        CallDebug.sent()
        #endif
        CallLink.send(CallFrame(.audio, call: call, payload: d))
      },
      level: { @Sendable m, v, p in Task { @MainActor in CallModel.shared.levels(call, m, v, p) } },
      trouble: { @Sendable msg in Task { @MainActor in CallModel.shared.troubled(call, msg) } }
    )
    do { try audio.start(h) } catch { return fail(error.localizedDescription, why: "audio start") }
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
    CallDebug.log.notice("call \(call) started, half duplex")
    CallDebug.begin(call)
    #endif
  }

  func hangUp() { close(nil, tell: true, why: "aufgelegt") }

  /// Alex taps Jeff while he speaks: he stops at once, the rest of his turn is dropped (server and watch).
  func cutJeff() {
    guard phase == .speaking else { return }
    audio.interrupt()
    CallLink.send(CallFrame(.cut, call: call))
    wordsAt = nil
    line = ""
    playing = false
    playedAt = .distantPast
    settle()
  }

  func toggleMute() {
    guard phase.live else { return }
    muted.toggle()
    audio.setMuted(muted)
    CallLink.send(CallFrame(.mute, call: call, payload: Data([muted ? 1 : 0])))
  }

  /// The app went to the background (or the screen closed): no call goes on unseen.
  func leave() {
    if phase.live { close("Aufgelegt, weil Jeff nicht mehr vorne war.", tell: true, why: "App nicht mehr vorne") }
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
      if wordsAt == nil {
        let c = audio.stats
        wordsAt = (Date(), c.heard, c.kept)
      }
      #if DEBUG
      CallDebug.log.notice("jeff says:\(f.text, privacy: .public)")
      #endif
    case .ended:
      close(f.text.isEmpty ? nil : f.text, tell: false, why: "vom Server beendet")
    case .failed:
      fail(f.text.isEmpty ? "Das Gespräch ist abgebrochen." : f.text, tell: false, why: "Fehler vom Server")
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
    let c = audio.stats
    var all = c.dict
    let link = CallLink.pipe.stats
    all["linkMessages"] = link.messages
    all["linkDropped"] = link.dropped
    all["linkTripMs"] = link.medianTrip
    all["memFreeMB"] = Int(os_proc_available_memory() / 1_048_576)
    CallDiag.counts(all)
    if phase == .connecting && Date().timeIntervalSince(startedAt) > Self.connectLimit {
      return fail("Jeff antwortet nicht. Läuft Jeff auf dem iPhone?", why: "keine Verbindung")
    }
    if Date().timeIntervalSince(heardAt) > Self.silentLimit { return fail("Die Verbindung zum iPhone ist abgerissen.", why: "iPhone still") }
    // The engine must run (a stopped one is started again; if that fails, `troubled` ends the call).
    if !audio.check() { CallDiag.mark("engine not running at tick") }
    // His words came, his voice did not play.
    if let w = wordsAt {
      if c.heard > w.heard { wordsAt = nil }
      else if Date().timeIntervalSince(w.date) > Self.voiceLimit {
        let arrived = c.kept > w.kept
        return fail(arrived
          ? "Jeffs Stimme kommt an, aber die Uhr spielt sie nicht ab."
          : "Jeffs Worte kommen an, seine Stimme nicht: die Verbindung zum iPhone ist zu langsam.", why: arrived ? "Stimme nicht abgespielt" : "Stimme kam nicht an")
      }
    }
  }

  /// The sound broke (CallAudio could not bring it back).
  private func troubled(_ c: UInt32, _ msg: String) {
    guard c == call, phase.live else { return }
    fail(msg, why: "Ton ausgefallen")
  }

  func fail(_ msg: String, tell: Bool = true, why: String = "Fehler") {
    close(nil, tell: tell, why: "Fehler: \(why)")
    phase = .failed(msg)
    #if DEBUG
    CallDebug.log.notice("failed: \(msg, privacy: .public)")
    #endif
  }

  /// Ends the call on this side (and on the iPhone's and server's when `tell`). Idempotent. `why`: a short code
  /// for the logs (who ended it and why).
  private func close(_ reason: String?, tell: Bool, why: String) {
    let was = phase.live
    ticker?.cancel(); ticker = nil
    observers.forEach(NotificationCenter.default.removeObserver)
    observers = []
    let counts = audio.stats
    audio.stop()
    // The hang-up says who and why, and carries how the link held up (counts only), for the server's log.
    if was && tell && call != 0 {
      let link = (try? JSONSerialization.jsonObject(with: CallLink.pipe.report)) ?? [:]
      let body = (try? JSONSerialization.data(withJSONObject: ["by": "watch", "why": why, "link": link], options: .sortedKeys)) ?? Data()
      CallLink.send(CallFrame(.hangup, call: call, payload: body))
    }
    CallInbox.open(0)
    #if DEBUG
    CallDebug.end()
    #endif
    voice = 0; mic = 0; playing = false; wordsAt = nil
    if was {
      phase = .ended(reason)
      var all = counts.dict
      all["linkMessages"] = CallLink.pipe.stats.messages
      all["linkDropped"] = CallLink.pipe.stats.dropped
      all["linkTripMs"] = CallLink.pipe.stats.medianTrip
      CallDiag.counts(all)
      CallDiag.end(tell ? "Uhr: \(why)" : why)
      CallReports.flush()
    }
  }

  /// A phone call or Siri takes the audio: hang up. Headphones come or go: CallAudio carries on over the new route
  /// (its own configuration-change handling); here only the log hears of it. The media server reset: hang up.
  private func watchAudioSession() {
    let c = NotificationCenter.default
    observers.append(c.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { n in
      let type = (n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init(rawValue:))
      CallDiag.mark("interruption \(type == .began ? "began" : "ended")")
      guard type == .began else { return }
      MainActor.assumeIsolated { CallModel.shared.close("Unterbrochen, z. B. durch einen Anruf.", tell: true, why: "Unterbrechung") }
    })
    observers.append(c.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: nil) { n in
      let reason = n.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt ?? 0
      let out = AVAudioSession.sharedInstance().currentRoute.outputs.map(\.portType.rawValue).joined(separator: "+")
      CallDiag.mark("route change \(reason) → \(out)")
    })
    observers.append(c.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { _ in
      CallDiag.mark("media services reset")
      MainActor.assumeIsolated { CallModel.shared.fail("Der Ton der Uhr wurde vom System zurückgesetzt.", why: "media reset") }
    })
  }

  #if DEBUG
  /// Screenshots: a call in a fixed state, no sound, no iPhone.
  func demo(_ p: Phase, line: String = "", muted: Bool = false, voice: Double = 0) {
    phase = p; self.line = line; self.muted = muted; self.voice = voice; mic = p == .listening ? voice : 0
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
        if m.phase.live { m.fail(PhoneLink.away, tell: false, why: "iPhone weg (Senden)") }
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
    if f.kind == .cutAt, f.payload.count >= 2 {
      CallAudio.shared.cutFrom(UInt16(f.payload[f.payload.startIndex]) | UInt16(f.payload[f.payload.startIndex + 1]) << 8)
      return
    }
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

/// Call reports (CallDiag) to the server's log through the iPhone: after each call, at launch (a crash's report) and
/// when the iPhone comes back. A report goes once the iPhone confirmed it.
@MainActor enum CallReports {
  private static var busy = false

  static func flush() {
    guard !busy else { return }
    let list = CallDiag.pending()
    guard !list.isEmpty else { return }
    busy = true
    Task { @MainActor in
      defer { busy = false }
      for r in list {
        if case .ok = await PhoneLink.shared.send(.callReport(call: r.call, report: CallDiag.json(r))) { CallDiag.delivered(r.call) }
        else { return }
      }
    }
  }
}
