// Debug builds only: made-up data and fixed states for Simulator screenshots, without an iPhone or a server.
// `defaults write dev.mosesgdev.jeff.watchkitapp JeffWatchDemo <state>` (or the launch argument -JeffWatchDemo <state>):
// list0 | list1 | list3 | away | approve | approve-bottom | approve-missing | question | waiting | ask-listen | ask-think |
// ask-answer | ask-later | ask-error | faces. Never real sessions (the repo is public).
// `JeffWatchAutoplay <decide|reply|ask>` drives the real path once (the Simulator cannot tap the watch from a
// script): after the list came from the iPhone it opens the first approval and taps Freigeben, the first question
// and taps its first option, or Jeff fragen and stops the recording after 2 s. Only for a mock server.
#if DEBUG
import Foundation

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
    if s == "away" || s == "ask-error" { return .failed(PhoneLink.away) }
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
    case let s? where s.hasPrefix("ask-"): [.ask]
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
    guard !pathed, !items.isEmpty || autoplay == "ask" else { return nil }
    defer { pathed = true }
    switch autoplay {
    case "decide": return items.first { $0.kind == .freigabe }.map { [.item($0)] }
    case "reply": return items.first { $0.kind == .frage }.map { [.item($0)] }
    case "ask": return [.ask]
    default: return nil
    }
  }

  @MainActor static func askPhase(_ f: AskFlow) -> Bool {
    let heard = "Was läuft gerade bei den Sessions?"
    switch state {
    case "ask-listen": f.phase = .listening; f.level = 0.55
    case "ask-think": f.phase = .thinking(heard: heard)
    case "ask-answer": f.phase = .answer("Drei Sessions laufen: die Release-Notizen, die Startseite und die Rechnungsvorlage. Bei der Startseite wartet eine Frage auf dich.")
    case "ask-later": f.phase = .later(heard: heard)
    case "ask-error": f.phase = .failed(PhoneLink.away)
    default: return false
    }
    return true
  }
}
#endif
