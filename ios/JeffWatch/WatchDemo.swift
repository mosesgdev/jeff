// Debug builds only: made-up data and fixed states for Simulator screenshots, without an iPhone or a server.
// `defaults write dev.mosesgdev.jeff.watchkitapp JeffWatchDemo <state>` (or the launch argument -JeffWatchDemo <state>):
// list0 | list1 | list3 | away | approve | approve-bottom | approve-missing | question | waiting | call-connect |
// call-listen | call-think | call-speak | call-mute | call-cut | call-error | call-ended | faces. Never real sessions
// (the repo is public).
// `JeffWatchAutoplay <decide|reply|call>` drives the real path once (the Simulator cannot tap the watch from a
// script): after the list came from the iPhone it opens the first approval and taps Freigeben, the first question
// and taps its first option, or starts a call. Only for a mock server or an own test session.
// A call can speak from files instead of the mic (CallDebug): `-JeffWatchInject a.pcm,!b.pcm` (16 kHz mono s16le;
// `!` = start talking 1.5 s into Jeff's answer, to interrupt him), then it hangs up.
#if DEBUG
import Foundation
import os

enum WatchDemo {
  static var state: String? {
    let s = UserDefaults.standard.string(forKey: "JeffWatchDemo") ?? ""
    return s.isEmpty ? nil : s
  }

  static let approval = WatchItem(
    id: "demo~1", title: "Release-Notizen 2.4 ans Team schicken", kind: .freigabe,
    text: """
    Als Jeff in #team senden?

    Hallo zusammen, Version 2.4 ist ab morgen 9 Uhr live. Was neu ist:
    - Rechnungen lassen sich als PDF und als E-Rechnung exportieren
    - Die Suche findet jetzt auch Notizen und Anhänge
    - Der Kalender zeigt Feiertage für alle Bundesländer
    - Termine aus geteilten Kalendern erscheinen ohne Verzögerung

    Bekannte Grenzen: Der Export großer Rechnungen (über 200 Seiten) dauert noch bis zu einer Minute. Wir arbeiten daran.

    Fragen bitte bis Freitag hier im Kanal, ich sammle sie für die Sprechstunde am Montag. Danke an alle, die getestet haben!

    — Jeff (Agent) für Alex
    """,
    options: [], stamp: 1_766_400_000_000)
  static let question = WatchItem(
    id: "demo~2", title: "Neue Startseite für den Blog entwerfen und mit dem Kunden abstimmen", kind: .frage,
    text: "Welche Variante soll ich ausbauen?",
    options: [.init(label: "Variante A, ruhig", reply: "A"), .init(label: "Variante B, mit Bildern", reply: "B")], stamp: 1_766_399_000_000)
  static let waiting = WatchItem(
    id: "demo~3", title: "Rechnungsvorlage überarbeiten", kind: .wartet,
    text: "Mir fehlt noch die Steuernummer für die Fußzeile. Schickst du sie mir?", options: [], stamp: 1_766_398_000_000)
  static let missing = WatchItem(id: "demo~4", title: "Datenbank-Backup auf den neuen Server kopieren", kind: .freigabe, text: nil, options: [], stamp: 1_766_397_000_000)

  static var items: [WatchItem] {
    switch state {
    case "list0": []
    case "list1": [question]
    case "approve-missing": [missing, question, waiting]
    default: [approval, question, waiting]
    }
  }

  static func reply(_ r: WatchRequest) -> WatchReply? {
    guard let s = state else { return nil }
    if s == "away" { return .failed(PhoneLink.away) }
    switch r {
    case .snapshot: return .snapshot(WatchSnapshot(items: items, at: Date().timeIntervalSince1970 * 1000))
    default: return .ok
    }
  }

  @MainActor static func startPath() -> [Route] {
    switch state {
    case "approve", "approve-bottom": [.item(approval)]
    case "approve-missing": [.item(missing)]
    case "question": [.item(question)]
    case "waiting": [.item(waiting)]
    case "faces": [.faces]
    case let s? where s.hasPrefix("call-"): [.call]
    default: []
    }
  }

  /// The autoplay step, taken once per launch.
  @MainActor static var autoplay: String? = {
    let s = UserDefaults.standard.string(forKey: "JeffWatchAutoplay") ?? ""
    return s.isEmpty ? nil : s
  }()
  @MainActor static func take(_ what: String) -> Bool {
    guard autoplay == what else { return false }
    autoplay = nil
    return true
  }
  @MainActor private static var pathed = false
  @MainActor static func autoPath(_ items: [WatchItem]) -> [Route]? {
    guard !pathed, !items.isEmpty || autoplay == "call" else { return nil }
    defer { pathed = true }
    switch autoplay {
    case "decide": return items.first { $0.kind == .freigabe }.map { [.item($0)] }
    case "reply": return items.first { $0.kind == .frage }.map { [.item($0)] }
    case "call": return [.call]
    default: return nil
    }
  }

  /// A call screen in a fixed state (no sound, no iPhone).
  @MainActor static func callDemo(_ m: CallModel) -> Bool {
    let said = " Zwei Sessions warten auf dich: die Startseite und die Rechnungsvorlage."
    switch state {
    case "call-connect": m.demo(.connecting)
    case "call-listen": m.demo(.listening, voice: 0.5)
    case "call-think": m.demo(.thinking)
    case "call-speak": m.demo(.speaking, line: said, voice: 0.7)
    case "call-mute": m.demo(.listening, muted: true)
    case "call-cut": m.demo(.speaking, voice: 0.5)
    case "call-error": m.demo(.failed("Jeff ist gerade nicht erreichbar."))
    case "call-ended": m.demo(.ended("Die Uhr ist nicht mehr verbunden."))
    default: return false
    }
    return true
  }
}

/// Debug runs: a call that speaks from files instead of the mic, with timings in the log (category "call"):
/// when each utterance ended, when Jeff's voice came back, when an interruption silenced him.
enum CallDebug {
  private static let lock = NSLock()
  nonisolated(unsafe) private static var endedAt: Date?
  nonisolated(unsafe) private static var task: Task<Void, Never>?
  static let log = Logger(subsystem: "dev.mosesgdev.jeff.watchkitapp", category: "call")

  nonisolated(unsafe) private static var lastVoice: Date?
  nonisolated(unsafe) private static var voices = 0
  nonisolated(unsafe) private static var gaps = 0
  nonisolated(unsafe) private static var maxGap = 0.0

  nonisolated(unsafe) private static var sentFrames = 0
  nonisolated static func sent() { lock.lock(); sentFrames += 1; lock.unlock() }

  nonisolated static func voice() {
    let now = Date()
    lock.lock()
    let t = endedAt
    if t != nil { endedAt = nil }
    // Gaps inside a turn (under 2 s): how evenly Jeff's frames arrive over WatchConnectivity.
    if let l = lastVoice { let g = now.timeIntervalSince(l); if g < 2 { maxGap = max(maxGap, g); if g > 0.25 { gaps += 1 } } }
    lastVoice = now; voices += 1
    lock.unlock()
    if let t { log.notice("voice back \(Int(Date().timeIntervalSince(t) * 1000)) ms after the utterance ended") }
  }

  @MainActor private static func wait(_ ok: @MainActor () -> Bool, _ s: Double) async {
    let end = Date().addingTimeInterval(s)
    while !ok() && Date() < end { try? await Task.sleep(for: .milliseconds(100)) }
  }

  @MainActor static func begin(_ call: UInt32) {
    let list = (UserDefaults.standard.string(forKey: "JeffWatchInject") ?? "").split(separator: ",").map(String.init)
    guard !list.isEmpty else { return }
    let audio = CallAudio.shared
    audio.injecting = true
    task = Task { @MainActor in
      let silence = Flag()
      // Silence goes on between utterances (GPT Live hears the pause), at the mic's pace.
      let feeder = Task.detached {
        let clock = ContinuousClock()
        var next = clock.now
        while !Task.isCancelled {
          if silence.on { audio.feed([Int16](repeating: 0, count: 1600)) }
          next += .milliseconds(100)
          try? await clock.sleep(until: next)
        }
      }
      defer { feeder.cancel() }
      let m = CallModel.shared
      await wait({ m.phase == .listening }, 20)
      try? await Task.sleep(for: .seconds(1))
      for item in list {
        let barge = item.hasPrefix("!")
        let path = barge ? String(item.dropFirst()) : item
        guard let d = FileManager.default.contents(atPath: path) else { log.error("no file \(path, privacy: .public)"); continue }
        // Over Jeff: a tap on him first (half duplex), then the words.
        if barge { await wait({ m.phase == .speaking }, 30); try? await Task.sleep(for: .milliseconds(1200)); m.cutJeff() }
        else { await wait({ m.phase == .listening }, 60); try? await Task.sleep(for: .seconds(1)) }
        guard m.phase.live else { return }
        let pcm = d.withUnsafeBytes { Array($0.bindMemory(to: Int16.self)) }
        log.notice("say \(path.split(separator: "/").last ?? "", privacy: .public) (\(pcm.count / 16) ms)\(barge ? " over Jeff" : "", privacy: .public)")
        silence.on = false
        var i = 0
        let clock = ContinuousClock()
        var next = clock.now
        while i < pcm.count && m.phase.live {
          audio.feed(Array(pcm[i..<min(i + 1600, pcm.count)]))
          i += 1600
          next += .milliseconds(100)
          try? await clock.sleep(until: next)
        }
        silence.on = true
        mark()
        log.notice("utterance ended")
      }
      await wait({ m.phase == .speaking }, 30)
      await wait({ m.phase == .listening }, 60)
      try? await Task.sleep(for: .seconds(2))
      log.notice("hanging up")
      m.hangUp()
    }
  }

  nonisolated private static func mark() { lock.lock(); endedAt = Date(); lock.unlock() }

  private final class Flag: @unchecked Sendable { var on = true }

  @MainActor static func end() {
    lock.lock()
    let st = CallLink.pipe.stats
    log.notice("audio frames sent to the iPhone: \(sentFrames) in \(st.messages) messages (round trip \(st.medianTrip) ms), \(st.dropped) dropped (link too slow)")
    sentFrames = 0
    if voices > 0 { log.notice("voice frames \(voices), gaps over 250 ms inside a turn: \(gaps), longest \(Int(maxGap * 1000)) ms") }
    voices = 0; gaps = 0; maxGap = 0; lastVoice = nil
    lock.unlock()
    task?.cancel(); task = nil
    CallAudio.shared.injecting = false
  }
}
#endif
