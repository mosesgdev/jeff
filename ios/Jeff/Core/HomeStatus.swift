// What a session means for Alex, from its data alone: the iPhone's copy of web/src/lib/homeStatus.ts (same rules,
// same words; PRODUCT.md §8). "Braucht dich" only for what really waits (Freigabe, Frage, Blockiert, else
// "Braucht dich"); replied = "neu" until Alex opens it (seenAt), then "gesehen"; a waiting child makes its parent
// "braucht dich", a running child makes it "läuft".
// RULE (Alex, 15 Dec): opening only takes away "neu"; only Erledigt (closedAt), Archivieren or age (seenMax) take a
// session off Home. Opened ≠ done: sessions that vanished after a visit read as "erledigt". Don't build it back.
import Foundation

enum NeedKind: String, Sendable { case freigabe, frage, blockiert, wartet }

/// A list's order holds still while Alex works in it (web/src/lib/stableOrder.ts, DESIGN.md "Sessionliste:
/// Ordnung"): while `hold`, every list keeps the order it last showed under its key; a new entry comes in at the
/// top, a gone one leaves without moving the rest; status changes in place. Without `hold` the order given, which
/// is remembered for the next hold. Idempotent (a second render changes nothing). Not observed: keep it in @State.
@MainActor final class HeldOrder {
  private var mem: [String: [String]] = [:]
  func arrange<T>(_ key: String, _ items: [T], hold: Bool, id: (T) -> String) -> [T] {
    var out = items
    if hold, let prev = mem[key] {
      let at = Dictionary(prev.enumerated().map { ($1, $0) }, uniquingKeysWith: { a, _ in a })
      let fresh = items.filter { at[id($0)] == nil }
      let kept = items.filter { at[id($0)] != nil }.sorted { at[id($0)]! < at[id($1)]! }
      out = fresh + kept
    }
    mem[key] = out.map(id)
    return out
  }
}

enum HomeKind: Equatable, Sendable {
  case need(NeedKind), run, neu, seen, rest, off
  var rank: Int {
    switch self { case .need: 0; case .run: 1; case .neu: 2; case .seen: 3; case .rest: 4; case .off: 5 }
  }
  var word: String {
    switch self {
    case .need(let k): ["freigabe": "Freigabe", "frage": "Frage", "blockiert": "Blockiert", "wartet": "Braucht dich"][k.rawValue]!
    case .run: "Läuft"
    case .neu, .seen: "Fertig"
    case .rest: "Bereit"
    // One word for finished (Alex, 19 Dec): "Fertig"; "Erledigt" is only the action that closes a session.
    case .off: "Fertig"
    }
  }
}

struct HomeRow: Identifiable, Sendable { let session: Session; let kind: HomeKind; let kids: [Session]; var id: String { session.id } }

struct HomeGroup: Identifiable, Sendable {
  /// The Bereich's id; "" = sessions without one.
  let id: String
  let name: String
  var rows: [HomeRow] = []
  var need = 0, blocked = 0, run = 0, neu = 0
  /// Seen answers: rows of the group (they count for the five rows and "N weitere"), never in "N neu".
  var seen = 0
  var last: Double = 0
  /// "1 braucht dich · 1 blockiert · 3 laufen · 6 neu" (blue: the first two).
  var parts: [(text: String, blue: Bool)] { HomeStatus.parts(need: need, blocked: blocked, run: run, neu: neu) }
}

enum HomeStatus {
  /// A failure counts as "blockiert" for two days (the Eingang's rule).
  static let failFresh: Double = 2 * 86_400_000
  /// A seen answer with no activity for seven days leaves Home (age is the only way out besides Erledigt and
  /// Archivieren; opening never is). Same value as the web's SEEN_MAX_MS.
  static let seenMax: Double = 7 * 86_400_000
  static func now() -> Double { Date().timeIntervalSince1970 * 1000 }
  static func changedAt(_ s: Session) -> Double { s.stateAt ?? s.updatedAt }
  static func activeOf(_ s: Session) -> Double { s.activeAt ?? s.stateAt ?? s.updatedAt }
  /// The list order (web lib/sessionOrder.ts, DESIGN.md "Sessionliste: Ordnung"): a parent counts its children's
  /// activity; main sessions and children newest first.
  static func lastActive(_ s: Session, kids: [Session]) -> Double { max(activeOf(s), kids.map(activeOf).max() ?? 0) }
  /// A side question: always the `btw` badge, never "/btw" in its title (a T3 child started with "/btw …").
  static func btwTitle(_ s: Session) -> (btw: Bool, title: String) {
    guard let r = s.title.range(of: #"^\s*/btw\b[:\s]*"#, options: [.regularExpression, .caseInsensitive]) else { return (s.isSide, s.title) }
    let t = s.title[r.upperBound...].trimmingCharacters(in: .whitespaces)
    return (true, t.isEmpty ? "Nebenfrage" : t)
  }
  static func isNew(_ s: Session) -> Bool { s.homeState == .replied && (s.seenAt ?? 0) < changedAt(s) }

  static func own(_ s: Session, now: Double = now()) -> HomeKind {
    if s.archived == true { return .off }
    // A side question (/btw, a T3 side chat) never needs Alex: it only shows while it runs.
    if s.side == true && s.parent != nil { return s.state == .running ? .run : .off }
    // RULE (Alex, 21 Dec): the state follows only the agent's turn; a server left running is never "läuft",
    // nor is a watcher (Alex, 22 Dec: it only waits; JEFF_WAIT=1 or watch.sh / watch-*.sh / wait-*.sh / *-when-idle.py).
    switch s.homeState {
    case .waiting:
      if (s.preview ?? "").hasPrefix("Freigabe:") { return .need(.freigabe) }
      if !(s.ask?.question ?? "").isEmpty { return .need(.frage) }
      return .need(.wartet)
    case .replied:
      if !(s.ask?.options ?? []).isEmpty { return .need(.frage) }
      if s.closedAt != nil { return .off }
      if isNew(s) { return .neu }
      // Opened: it stays (grey, after the new ones) until Erledigt, Archivieren or a week without activity.
      return now - activeOf(s) < seenMax ? .seen : .off
    case .failed:
      return s.closedAt == nil && now - changedAt(s) < failFresh ? .need(.blockiert) : .off
    case .running: return .run
    case .idle: return .rest
    case .done: return .off
    }
  }

  static func kind(_ s: Session, kids: [Session], now: Double = now()) -> HomeKind {
    let o = own(s, now: now)
    if case .need = o { return o }
    let kn = kids.map { own($0, now: now) }
    if let k = kn.first(where: { if case .need(let n) = $0 { n != .blockiert } else { false } }) { return k }
    if o == .run || kn.contains(.run) { return .run }
    return o
  }

  /// Whether a session sits indented under its parent in one list (web nestedIn). A child stands under its parent
  /// wherever that one is in the same list (`holds`), also from another project or Bereich (a call starts work
  /// everywhere; Alex, 29 Dec); where the parent is not in the list, the child is a row of its own, so it never goes
  /// missing in its own Bereich or project and is never in one list twice. A side question always belongs to its session.
  static func nested(_ s: Session, under parent: Session?, holds: (Session) -> Bool = { _ in true }) -> Bool {
    guard s.branch != true, let parent, parent.archived != true else { return false }
    return s.side == true || holds(parent)
  }

  /// A session's children as Home nests them (not a /branch copy, not archived), newest first.
  static func kids(of s: Session, in sessions: [Session]) -> [Session] {
    guard s.archived != true else { return [] }
    return sessions.filter { $0.parent == s.id && $0.branch != true && $0.archived != true }.sorted { activeOf($0) > activeOf($1) }
  }
  /// What a session's row says, everywhere (Home, Bereich, Projekt): its own state, or its children's (a waiting
  /// child makes it "braucht dich", a running one "läuft"). The one function for every list.
  static func rowKind(_ s: Session, in sessions: [Session], now: Double = now()) -> HomeKind {
    kind(s, kids: kids(of: s, in: sessions), now: now)
  }
  /// The Bereich's counts as Home's group shows them ("as on the Mac"); nil when nothing is open there.
  static func group(_ areaId: String, _ sessions: [Session], areas: [Area], now: Double = now()) -> HomeGroup? {
    groups(sessions, areas: areas, now: now).first { $0.id == areaId }
  }

  static func parts(need: Int, blocked: Int, run: Int, neu: Int) -> [(text: String, blue: Bool)] {
    var out: [(text: String, blue: Bool)] = []
    if need > 0 { out.append(("\(need) \(need == 1 ? "braucht" : "brauchen") dich", true)) }
    if blocked > 0 { out.append(("\(blocked) blockiert", true)) }
    if run > 0 { out.append(("\(run) \(run == 1 ? "läuft" : "laufen")", false)) }
    if neu > 0 { out.append(("\(neu) neu", false)) }
    return out
  }

  /// One group per Bereich with what needs Alex, runs, is new or was opened and not closed (after neu); children under their parent (only waiting or
  /// running ones). Groups with something waiting first, then by last activity.
  static func groups(_ sessions: [Session], areas: [Area], now: Double = now()) -> [HomeGroup] {
    let byId = Dictionary(sessions.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    func nested(_ s: Session) -> Bool { HomeStatus.nested(s, under: s.parent.flatMap { byId[$0] }) }
    var kidsOf: [String: [Session]] = [:]
    for s in sessions where s.archived != true && nested(s) { kidsOf[s.parent!, default: []].append(s) }
    var groups: [String: HomeGroup] = [:]
    for s in sessions where s.archived != true && !nested(s) {
      let kids = (kidsOf[s.id] ?? []).sorted { activeOf($0) > activeOf($1) }
      let k = kind(s, kids: kids, now: now)
      if k == .off { continue }
      let area = areas.first { $0.id == s.area }
      let id = area?.id ?? ""
      var g = groups[id] ?? HomeGroup(id: id, name: area?.label ?? "Ohne Bereich")
      let shown = kids.filter { own($0, now: now).rank <= 1 }
      g.rows.append(HomeRow(session: s, kind: k, kids: shown))
      // The counts are the rows that show the word, child rows included (as on the Mac).
      for x in [k] + shown.map({ own($0, now: now) }) {
        switch x {
        case .need(let n): if n == .blockiert { g.blocked += 1 } else { g.need += 1 }
        case .run: g.run += 1
        case .neu: g.neu += 1
        case .seen: g.seen += 1
        default: break
        }
      }
      g.last = max(g.last, activeOf(s), kids.map(activeOf).max() ?? 0)
      groups[id] = g
    }
    var list = groups.values.filter { $0.need + $0.blocked + $0.run + $0.neu + $0.seen > 0 }
    let lastOf = { (s: Session) in lastActive(s, kids: kidsOf[s.id] ?? []) }
    for i in list.indices { list[i].rows.sort { ($0.kind.rank, -lastOf($0.session)) < ($1.kind.rank, -lastOf($1.session)) } }
    return list.sorted { a, b in
      let wa = a.need + a.blocked > 0, wb = b.need + b.blocked > 0
      return wa != wb ? wa : a.last > b.last
    }
  }
}
