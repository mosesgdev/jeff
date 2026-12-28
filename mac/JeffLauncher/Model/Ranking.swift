// What the launcher finds for what Alex typed: apps (start, or switch to when running), open windows (switch),
// Jeff's sessions and Bereiche, and the launcher's own commands. Pure, so the order is tested without a window
// (RankingTests). The match rule is the web Spotlight's (web/src/lib/spotlight.ts score), plus initials for apps.
import Foundation

enum Match {
  /// Lower case without accents: "Ä" matches "a", "É" matches "e".
  static func fold(_ s: String) -> String { s.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "de_DE")) }

  /// How well `title` matches `q`: 3 = starts with it, 2 = a word starts with it (or the initials do), 1 = contains
  /// it, 0 = no. Every word of the query must be found; the weakest word decides.
  static func score(_ title: String, _ q: String) -> Int {
    let t = fold(title)
    let words = fold(q).split(whereSeparator: \.isWhitespace).map(String.init)
    guard !words.isEmpty else { return 0 }
    var best = 3
    for w in words {
      guard let r = t.range(of: w) else {
        // "vsc" → "Visual Studio Code": a one-word query may match the title's initials.
        if words.count == 1, w.count >= 2, initials(t).hasPrefix(w) { return 2 }
        return 0
      }
      let s: Int
      if r.lowerBound == t.startIndex { s = 3 } else if wordStart(t, w) { s = 2 } else { s = 1 }
      best = min(best, s)
    }
    return best
  }

  private static func wordStart(_ t: String, _ w: String) -> Bool {
    var i = t.startIndex
    while let r = t.range(of: w, range: i..<t.endIndex) {
      if r.lowerBound == t.startIndex { return true }
      let prev = t[t.index(before: r.lowerBound)]
      if !(prev.isLetter || prev.isNumber) { return true }
      i = t.index(after: r.lowerBound)
    }
    return false
  }

  static func initials(_ t: String) -> String {
    String(t.split(whereSeparator: { !($0.isLetter || $0.isNumber) }).compactMap(\.first))
  }
}

/// An installed app.
struct AppEntry: Hashable, Sendable {
  let name: String
  let path: String
  let bundleID: String?
}

/// An open window of a running app (Accessibility gives the titles; without it the switcher lists apps).
struct WindowEntry: Hashable, Sendable {
  let pid: Int32
  let app: String
  let title: String
  /// Its place in the app's AX window list, to find it again when switching.
  let index: Int
  var minimized = false
  var key: String { "\(pid):\(index)" }
}

/// The launcher's own commands.
enum Command: String, CaseIterable, Sendable {
  case call, clipboard, switcher, textActions, colorPicker, mainWindow, settings
  var title: String {
    switch self {
    case .call: "Jeff anrufen"
    case .clipboard: "Zwischenablage-Verlauf"
    case .textActions: "Markierten Text bearbeiten"
    case .colorPicker: "Farbe aufnehmen"
    case .switcher: "Fenster wechseln"
    case .mainWindow: "Jeff öffnen"
    case .settings: "Jeff Launcher Einstellungen"
    }
  }
  /// While a call runs the phone hangs up (one call at most).
  func title(calling: Bool) -> String { self == .call && calling ? "Auflegen" : title }
  func symbol(calling: Bool) -> String { self == .call && calling ? "phone.down" : symbol }
  /// Other words it is found by.
  var keywords: [String] {
    switch self {
    case .call: ["Telefon", "Voice", "Sprechen", "Auflegen", "Anruf"]
    case .clipboard: ["Clipboard", "Kopiert", "Einfügen"]
    case .textActions: ["Umschreiben", "Übersetzen", "Kürzer", "Zusammenfassen", "Grammatik", "Quick Actions"]
    case .colorPicker: ["Color Picker", "Pipette", "Farbwähler", "Hex"]
    case .switcher: ["App-Switcher", "Apps wechseln", "Windows"]
    case .mainWindow: ["Hauptfenster", "Eingang"]
    case .settings: ["Einstellungen", "Kürzel", "Preferences"]
    }
  }
  var symbol: String {
    switch self {
    case .call: "phone"
    case .clipboard: "list.clipboard"
    case .textActions: "text.quote"
    case .colorPicker: "eyedropper"
    case .switcher: "rectangle.on.rectangle"
    case .mainWindow: "macwindow"
    case .settings: "gearshape"
    }
  }
}

struct Hit: Identifiable, Equatable, Sendable {
  enum Kind: Int, Sendable { case app, window, command, session, area }
  enum Target: Equatable, Sendable {
    case app(AppEntry, running: Bool)
    case window(WindowEntry)
    case command(Command)
    case session(Session)
    case area(Area)
  }
  let target: Target
  let title: String
  var sub: String? = nil
  let score: Int
  var kind: Kind {
    switch target {
    case .app: .app
    case .window: .window
    case .command: .command
    case .session: .session
    case .area: .area
    }
  }
  var id: String {
    switch target {
    case .app(let a, _): "app:\(a.path)"
    case .window(let w): "win:\(w.key)"
    case .command(let c): "cmd:\(c.rawValue)"
    case .session(let s): "ses:\(s.id)"
    case .area(let a): "area:\(a.id)"
    }
  }
}

enum Ranking {
  /// At most this many of each kind, and of all together.
  static let caps: [Hit.Kind: Int] = [.app: 6, .window: 4, .command: 3, .session: 6, .area: 3]
  static let maxRows = 12

  struct Data {
    var apps: [AppEntry] = []
    /// Bundle paths of running apps.
    var running: Set<String> = []
    var windows: [WindowEntry] = []
    var sessions: [Session] = []
    var asks: [AskChat] = []
    var areas: [Area] = []
    /// How often Alex opened a hit (by id): breaks ties, so the app he always starts comes first.
    var usage: [String: Int] = [:]
    /// A call with Jeff runs (CallLink).
    var calling = false
  }

  /// Best match first, then grouped by kind; within one match quality the kinds in a fixed order (apps, windows, commands, sessions,
  /// Bereiche), then what Alex uses most, then the most recent session, then the shorter title.
  static func hits(_ q: String, _ d: Data) -> [Hit] {
    guard !q.trimmingCharacters(in: .whitespaces).isEmpty else { return [] }
    var out: [(hit: Hit, tie: Double)] = []
    for a in d.apps {
      let s = Match.score(a.name, q)
      if s > 0 { out.append((Hit(target: .app(a, running: d.running.contains(a.path)), title: a.name, score: s), 0)) }
    }
    for w in d.windows where !w.title.isEmpty {
      let s = Match.score(w.title, q)
      if s > 0 { out.append((Hit(target: .window(w), title: w.title, sub: w.app, score: s), 0)) }
    }
    for c in Command.allCases {
      // A command only by a word start: "ter" must not bring up "Fenster wechseln".
      let s = ([c.title] + c.keywords).map { Match.score($0, q) }.max() ?? 0
      if s >= 2 { out.append((Hit(target: .command(c), title: c.title(calling: d.calling), score: s), 0)) }
    }
    for x in d.sessions where x.side != true {
      let s = Match.score(x.title, q)
      // Archived sessions come after every live one with the same match.
      if s > 0 { out.append((Hit(target: .session(x), title: x.title, sub: x.archived == true ? "Archiviert" : nil, score: s), (x.archived == true ? 0 : 1e13) + HomeStatus.activeOf(x))) }
    }
    // "Jeff fragen" chats: by their title, else by the person and Alex's questions; after the sessions they match like.
    let open = Set(d.sessions.map(\.id))
    for c in d.asks where !open.contains(c.session.id) {
      let s = max(Match.score(c.session.title, q), min(1, Match.score(c.text, q)))
      if s > 0 { out.append((Hit(target: .session(c.session), title: c.session.title, sub: "Jeff fragen", score: s), HomeStatus.activeOf(c.session))) }
    }
    for a in d.areas {
      let s = Match.score(a.label, q)
      if s > 0 { out.append((Hit(target: .area(a), title: a.label, sub: "Bereich", score: s), 0)) }
    }
    let sorted = out.sorted { l, r in
      if l.hit.score != r.hit.score { return l.hit.score > r.hit.score }
      if l.hit.kind != r.hit.kind { return l.hit.kind.rawValue < r.hit.kind.rawValue }
      let ul = d.usage[l.hit.id] ?? 0, ur = d.usage[r.hit.id] ?? 0
      if ul != ur { return ul > ur }
      if l.tie != r.tie { return l.tie > r.tie }
      if l.hit.title.count != r.hit.title.count { return l.hit.title.count < r.hit.title.count }
      return l.hit.title < r.hit.title
    }
    var taken: [Hit.Kind: Int] = [:]
    var result: [Hit] = []
    for (h, _) in sorted {
      let n = taken[h.kind, default: 0]
      guard n < caps[h.kind, default: 3] else { continue }
      taken[h.kind] = n + 1
      result.append(h)
      if result.count == maxRows { break }
    }
    // Grouped (one section per kind), the groups in the order of their best hit: best first, grouped.
    var order: [Hit.Kind] = []
    for h in result where !order.contains(h.kind) { order.append(h.kind) }
    return order.flatMap { k in result.filter { $0.kind == k } }
  }
}

/// Without a query: "Braucht dich" and "Zuletzt" (web/src/lib/spotlight.ts needRows / recentRows, same rules).
enum Home {
  static let maxRows = 5

  private static func nested(_ s: Session, _ byId: [String: Session]) -> Bool {
    guard s.branch != true, let p = s.parent else { return false }
    return byId[p] != nil
  }

  /// Sessions that wait for Alex (a question, an approval, a fresh failure), newest first.
  static func need(_ sessions: [Session], now: Double = HomeStatus.now()) -> [Session] {
    let byId = Dictionary(sessions.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    return sessions
      .filter { s in
        guard s.archived != true, !nested(s, byId) else { return false }
        let kids = sessions.filter { $0.parent == s.id && $0.branch != true }
        if case .need = HomeStatus.kind(s, kids: kids, now: now) { return true }
        return false
      }
      .sorted { HomeStatus.activeOf($0) > HomeStatus.activeOf($1) }
      .prefix(maxRows).map { $0 }
  }

  /// The last sessions Alex or Jeff touched, without the ones already under "Braucht dich".
  static func recent(_ sessions: [Session], skip: [Session]) -> [Session] {
    let byId = Dictionary(sessions.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    let ids = Set(skip.map(\.id))
    return sessions
      .filter { $0.archived != true && !nested($0, byId) && !ids.contains($0.id) && $0.side != true }
      .sorted { HomeStatus.activeOf($0) > HomeStatus.activeOf($1) }
      .prefix(maxRows).map { $0 }
  }

  /// What a session that waits offers to answer right in the row: Erlauben/Ablehnen for an approval, Jeff's
  /// choices (the question's options, else "A oder B" from the preview like web/src/lib/preview.ts choicesOf).
  enum Quick: Equatable, Sendable {
    case allow, deny
    case option(label: String, reply: String)
  }

  static func quick(_ s: Session) -> [Quick] {
    if s.isApproval { return [.allow, .deny] }
    if let opts = s.ask?.options, !opts.isEmpty { return opts.prefix(6).map { .option(label: $0.label, reply: $0.reply ?? $0.label) } }
    return choices(s.preview).map { .option(label: $0, reply: $0) }
  }

  /// "(Option A oder Option B)" or "ob X oder Y" in Jeff's question → the two choices.
  static func choices(_ preview: String?) -> [String] {
    let x = preview ?? ""
    let patterns = [#"\(([^()]{1,40}?) oder ([^()]{1,40}?)\)"#,
                    #"\b(?:ob|lieber|entweder)\s+([\wäöüÄÖÜß-]{2,25}(?:\s[\wäöüÄÖÜß-]{2,25})?)\s+oder\s+([\wäöüÄÖÜß-]{2,25}(?:\s[\wäöüÄÖÜß-]{2,25})?)"#]
    for p in patterns {
      guard let re = try? NSRegularExpression(pattern: p), let m = re.firstMatch(in: x, range: NSRange(x.startIndex..., in: x)),
            let a = Range(m.range(at: 1), in: x), let b = Range(m.range(at: 2), in: x) else { continue }
      let c = [x[a], x[b]].map { $0.trimmingCharacters(in: .whitespaces).trimmingCharacters(in: CharacterSet(charactersIn: "?.!,")) }
      guard c.allSatisfy({ !$0.isEmpty && $0.split(separator: " ").count <= 4 }) else { return [] }
      return c.map { $0.prefix(1).uppercased() + $0.dropFirst() }
    }
    return []
  }
}
