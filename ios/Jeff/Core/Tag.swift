// What today asks of Alex, for the start page and its sheet "Heute" (DESIGN.md §12 "Startseite"): the Zusagen
// (server/zusagen), today's calendar and the working hours. The arithmetic is the web's (web/src/lib/heute.ts,
// web/src/ui/views/Heute.tsx): 1 h buffer, 15/45/90 minutes per Zusage, focus time as an offer, the evening from 90
// minutes before the end of the working day. Change both together. Nothing here sends a message to anyone.
import Foundation
import Observation

// MARK: - Shapes (server/zusagen)

/// One promise of Alex's: to whom, until when.
struct Zusage: Decodable, Identifiable, Hashable, Sendable {
  struct Source: Decodable, Hashable, Sendable { let title: String; let at: Double }
  struct Log: Decodable, Hashable, Sendable { let at: Double; let by: String; let what: String }
  let id: String
  let text: String
  let to: [String]
  let area: String?
  let source: Source
  let due: Double?
  var status: String
  /// Alex's own time in minutes.
  let effort: Double
  let log: [Log]
  let updatedAt: Double
  let overdue: Bool
  var open: Bool { status == "offen" }
}

struct ZusagenView: Decodable, Sendable {
  struct Brief: Decodable, Sendable {
    struct Meeting: Decodable, Sendable { let title: String; let start: Double }
    let meeting: Meeting
    let count: Int
    let with: String
  }
  /// Open ones first, the most binding on top (the server's order).
  var list: [Zusage]
  let brief: Brief?
}

/// One timed thing of today.
struct TagEvent: Identifiable, Hashable, Sendable {
  let id: String
  let title: String
  let s: Double
  let e: Double
  var focus = false
  var area: String?
}

// MARK: - Rules

enum Tag {
  static let hour = 3_600_000.0
  static let buffer = hour
  static let deliver = 3

  struct Capacity: Equatable { let left: Double; let fits: [String] }

  /// Alex's free time from now to the end of the working day minus the buffer, and which of `items` (most binding first)
  /// still fit into it. One that does not fit takes no time.
  static func capacity(now: Double, work: [Double], busy: [(Double, Double)], items: [(id: String, effort: Double)]) -> Capacity {
    let day = date(now)
    let gaps = PlanTime.freeGaps(day: Berlin.day(day), busy: busy.map { ($0.0 / 1000, $0.1 / 1000) }, work: work, min: 15 * 60)
    let free = gaps.reduce(0.0) { $0 + max(0, $1.1 * 1000 - max($1.0 * 1000, now)) }
    let left = (max(0, free - buffer) / 300_000).rounded(.down) * 300_000
    var used = 0.0, fits: [String] = []
    for it in items where used + it.effort * 60_000 <= left { used += it.effort * 60_000; fits.append(it.id) }
    return Capacity(left: left, fits: fits)
  }

  /// "Beide Zusagen passen." / "2 von 3 Zusagen passen." / "Eine Zusage ist überfällig."
  static func fitLine(_ open: [Zusage], _ c: Capacity) -> String {
    let late = open.filter(\.overdue).count
    if late > 0 { return late == 1 ? "Eine Zusage ist überfällig." : "\(late) Zusagen sind überfällig." }
    let n = min(open.count, deliver), k = c.fits.count
    if n == 0 { return "Heute ist keine Zusage offen." }
    if k == n { return n == 1 ? "Die Zusage passt." : n == 2 ? "Beide Zusagen passen." : "Alle \(n) Zusagen passen." }
    return k == 0 ? "Heute passt keine Zusage mehr." : "\(k) von \(n) Zusagen passen."
  }

  /// "1 h 15", "45 Min".
  static func minutes(_ ms: Double) -> String {
    let m = max(0, Int((ms / 60_000).rounded())), h = m / 60
    return h > 0 ? (m % 60 > 0 ? "\(h) h \(m % 60)" : "\(h) h") : "\(m) Min"
  }

  /// A free hour for a side project: from the next quarter hour, 15 min to the next thing, outside the buffer.
  static func focusSlot(now: Double, busy: [(Double, Double)], end: Double) -> (s: Double, e: Double)? {
    let q = 15 * 60_000.0
    var s = ((now + q) / q).rounded(.up) * q
    while s + hour <= end - buffer {
      let e = s + hour
      if !busy.contains(where: { $0.0 < e + q && $0.1 > s - q }) { return (s, e) }
      s += q
    }
    return nil
  }

  /// "Anna und Ben".
  static func firstNames(_ to: [String]) -> String {
    var seen = Set<String>()
    let n = to.compactMap { $0.split(separator: " ").first.map(String.init) }.filter { seen.insert($0).inserted }
    return n.count > 2 ? "\(n.dropLast().joined(separator: ", ")) und \(n.last!)" : n.joined(separator: " und ")
  }

  /// Two days on, never on a weekend: "Mittwoch".
  static func proposeDay(_ now: Double) -> String {
    var d = Berlin.add(date(now), days: 2)
    while [1, 7].contains(Berlin.cal.component(.weekday, from: d)) { d = Berlin.add(d, days: 1) }
    return ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"][Berlin.cal.component(.weekday, from: d) - 1]
  }

  static func core(_ text: String) -> String { text.replacingOccurrences(of: "^(Den|Die|Das|Der) ", with: "", options: .regularExpression) }

  /// A draft to agree a new date. Jeff never sends it.
  static func renegotiation(_ z: Zusage, now: Double) -> String {
    let names = firstNames(z.to)
    let hi = names.isEmpty ? "Hi," : "Hi \(names),"
    return "\(hi) „\(core(z.text))“ habe ich nicht wie zugesagt geschafft. Ich schlage \(proposeDay(now)) vor. Passt das für \(z.to.count == 1 ? "dich" : "euch")?"
  }

  /// "seit 15.12." (overdue), "bis 20.12.", nil without a date.
  static func due(_ z: Zusage) -> String? {
    guard let d = z.due else { return nil }
    let c = Berlin.cal.dateComponents([.day, .month], from: date(d))
    return "\(z.overdue ? "seit" : "bis") \(c.day!).\(c.month!)."
  }

  static func greeting(_ now: Double, _ name: String) -> String {
    let h = Berlin.cal.component(.hour, from: date(now))
    let word = h < 4 || h >= 18 ? "Guten Abend" : h < 11 ? "Guten Morgen" : "Guten Tag"
    let first = name.split(separator: " ").first.map(String.init) ?? ""
    return first.isEmpty ? word : "\(word), \(first)"
  }

  static func date(_ ms: Double) -> Date { Date(timeIntervalSince1970: ms / 1000) }
  static func hm(_ ms: Double) -> String { Berlin.time(date(ms)) }
  static func dayEnd(_ now: Double, _ work: [Double]) -> Double { Berlin.at(Berlin.day(date(now)), minutes: (work.count > 1 ? work[1] : 19) * 60).timeIntervalSince1970 * 1000 }
  /// The time for "Wie war dein Tag?": from 90 minutes before the end of the working day, for four hours after it.
  static func evening(_ now: Double, _ work: [Double]) -> Bool {
    let end = dayEnd(now, work)
    return now >= end - 1.5 * hour && now < end + 4 * hour
  }
  static func key(_ now: Double) -> String {
    let c = Berlin.cal.dateComponents([.year, .month, .day], from: date(now))
    return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
  }

  // MARK: The one block

  /// What counts right now: a session that waits for Alex, then an appointment, then a Zusage; at most one.
  enum Block: Equatable {
    case need(session: String, more: Int)
    case event(TagEvent, live: Bool)
    case evening
    case zusage(String)
  }

  /// `need`: the session that has waited longest, and how much else the Eingang holds. An appointment counts now from an
  /// hour before it; later ones only when no Zusage is due.
  static func block(need: String?, more: Int, events: [TagEvent], open: [Zusage], now: Double, evening: Bool) -> Block? {
    if let need { return .need(session: need, more: more) }
    let live = events.filter { $0.s <= now && $0.e > now && !$0.focus }.max { $0.s < $1.s }
    if let live { return .event(live, live: true) }
    let next = events.filter { $0.s > now }.min { $0.s < $1.s }
    if let next, next.s - now <= hour { return .event(next, live: false) }
    if evening { return .evening }
    let end = Berlin.add(Berlin.day(date(now)), days: 1).timeIntervalSince1970 * 1000
    if let z = open.first(where: { $0.overdue }) ?? open.first(where: { ($0.due ?? .infinity) < end }) { return .zusage(z.id) }
    return next.map { .event($0, live: false) }
  }

  static func eventLabel(_ e: TagEvent, live: Bool, now: Double) -> String {
    if live { return "Jetzt" }
    let m = Int(((e.s - now) / 60_000).rounded(.up))
    return m <= 60 ? "In \(m) Min" : "Um \(hm(e.s))"
  }
  /// "bis 09:30, danach ist dein Kalender frei" / "bis 09:30, danach um 10:45 Videocall".
  static func eventLine(_ e: TagEvent, events: [TagEvent]) -> String {
    let next = events.filter { $0.s >= e.e && $0.id != e.id }.min { $0.s < $1.s }
    return "bis \(hm(e.e)), danach " + (next.map { "um \(hm($0.s)) \($0.title)" } ?? "ist dein Kalender frei")
  }

  /// The value of the row "Heute": an overdue Zusage says so at once.
  static func row(open: [Zusage], events: [TagEvent], now: Double) -> (text: String, late: Bool) {
    let late = open.filter(\.overdue).count
    if late > 0 { return (late == 1 ? "1 Zusage überfällig" : "\(late) Zusagen überfällig", true) }
    if !open.isEmpty { return (open.count == 1 ? "1 Zusage" : "\(open.count) Zusagen", false) }
    let n = events.filter { $0.e > now }.count
    return (n == 0 ? "Nichts mehr" : n == 1 ? "1 Termin" : "\(n) Termine", false)
  }

  /// The words "Anhören" reads aloud.
  static func spoken(open: [Zusage], capacity c: Capacity, events: [TagEvent], waiting: Int, fresh: Int, now: Double, name: String) -> String {
    let coming = events.filter { $0.e > now }
    var s = ["\(greeting(now, name))."]
    s.append(coming.isEmpty ? "Heute steht nichts mehr im Kalender." : "Im Kalender: " + coming.prefix(6).map { $0.s <= now ? "gerade \($0.title)" : "um \(hm($0.s)) \($0.title)" }.joined(separator: ", ") + ".")
    if !open.isEmpty { s.append("\(minutes(c.left)) sind nach einer Stunde Puffer frei. \(fitLine(open, c))") }
    if let z = open.first(where: \.overdue) { s.append("Überfällig: \(z.text), an \(firstNames(z.to)).") }
    if fresh > 0 { s.append(fresh == 1 ? "Eine Session ist neu fertig." : "\(fresh) Sessions sind neu fertig.") }
    s.append(waiting == 0 ? "Auf dich wartet keine Session." : waiting == 1 ? "Eine Session wartet auf dich." : "\(waiting) Sessions warten auf dich.")
    return s.joined(separator: " ")
  }

  /// What the evening's session gets: the web's words (Heute.tsx Evening.finish).
  static func eveningPrompt(_ text: String, path: String, open: [Zusage], now: Double) -> String {
    let list = open.map { z in "- \(z.text) · an \(z.to.joined(separator: ", "))" + (z.due.map { " · Frist \(day($0))\(z.overdue ? " (überfällig)" : "")" } ?? "") + " · aus „\(z.source.title)“" }.joined(separator: "\n")
    return "Abend-Dump von Alex (\(Berlin.dayLong.string(from: date(now)))), gesprochen:\n\n\"\"\"\n\(text)\n\"\"\"\n\nDie Notiz liegt schon im Vault: \(path)\n\nOffene Zusagen (Heute):\n\(list.isEmpty ? "- keine" : list)\n\nBitte sortieren, nach diesen Regeln:\n1. Zusagen an andere verschiebst du nie still. Ist eine nicht zu schaffen, schreib einen Vorschlag zur Neuverhandlung als Entwurf (nicht senden).\n2. Meine eigenen Aufgaben ohne Empfänger darfst du auf morgen legen.\n3. Was laut Dump erledigt ist: frag mich einmal gesammelt, bevor es abgehakt wird.\n4. Neue Zusagen aus dem Dump: nenne sie mit Empfänger und Frist.\nKurz, ohne Rückfragen zu Kleinigkeiten."
  }
  static func day(_ ms: Double) -> String { let c = Berlin.cal.dateComponents([.day, .month], from: date(ms)); return "\(c.day!).\(c.month!)." }
}

// MARK: - Loaded

@MainActor @Observable final class TagModel {
  /// nil until the server said it.
  var zusagen: ZusagenView?
  var events: [TagEvent]?
  var work: [Double] = [8, 19]
  /// "Heute nicht" (or told already), per device and day.
  private(set) var eveningOff = UserDefaults.standard.string(forKey: TagModel.eveningKey) ?? ""
  static let eveningKey = "jeff.heute.abend"
  var error: String?
  /// What Alex has told of his day so far (kept when he closes the sheet).
  var told = ""
  /// Ticked here, the undo still on offer.
  var ticked: Zusage?
  /// Asked at least once: what is still missing then could not be loaded.
  private var tried = false
  var missing: String { tried ? "Gerade nicht zu laden." : "Lädt …" }
  @ObservationIgnored private var seq = 0

  var open: [Zusage] { (zusagen?.list ?? []).filter(\.open) }
  /// What Jeff ticked by himself since yesterday; Alex can take each back.
  func byJeff(_ now: Double) -> [Zusage] {
    let since = Berlin.day(Tag.date(now)).timeIntervalSince1970 * 1000 - 24 * Tag.hour
    return (zusagen?.list ?? []).filter { $0.status == "erledigt" && $0.log.last?.by == "jeff" && $0.updatedAt >= since }
  }
  func evening(_ now: Double) -> Bool { Tag.evening(now, work) && eveningOff != Tag.key(now) }
  func skipEvening(_ now: Double) { eveningOff = Tag.key(now); UserDefaults.standard.set(eveningOff, forKey: Self.eveningKey) }

  func load() async { async let a: Void = loadZusagen(); async let b: Void = loadDay(); _ = await (a, b); tried = true }

  func loadZusagen() async {
    seq += 1; let my = seq
    if let v = try? await API.get("/api/zusagen", as: ZusagenView.self), my == seq { zusagen = v }
  }
  func loadDay(_ now: Date = .now) async {
    struct R: Decodable { let events: [CalEvent] }
    let from = Berlin.day(now), to = Berlin.add(from, days: 1)
    async let plan = try? API.get("/api/plan", as: Plan.self)
    if let r = try? await API.get("/api/calendar/events?from=\(Int(from.timeIntervalSince1970 * 1000))&to=\(Int(to.timeIntervalSince1970 * 1000))", as: R.self) { events = Self.of(r.events) }
    if let p = await plan, p.work.count > 1 { work = p.work }
  }
  /// The timed ones Alex has not declined, in order.
  nonisolated static func of(_ list: [CalEvent]) -> [TagEvent] {
    list.filter { e in !e.allDay && e.status != "cancelled" && !e.attendees.contains { $0.isSelf && $0.response == "declined" } }
      .map { TagEvent(id: $0.key, title: $0.displayTitle, s: $0.start, e: $0.end, focus: $0.jeff != nil || $0.title.range(of: "fokus", options: .caseInsensitive) != nil, area: $0.jeff?.area ?? $0.area) }
      .sorted { $0.s < $1.s }
  }

  /// Ticked off (or open again): shown at once, the server's list follows.
  func set(_ z: Zusage, _ status: String) async {
    error = nil
    put(z.id, status); seq += 1
    do { try await API.post("/api/zusagen/\(API.esc(z.id))", ["status": status]); await loadZusagen() }
    catch { put(z.id, z.status); self.error = error.localizedDescription }
  }
  private func put(_ id: String, _ status: String) { if let i = zusagen?.list.firstIndex(where: { $0.id == id }) { zusagen?.list[i].status = status } }

  /// Focus time for a side project, written into the calendar only on Alex's tap.
  func protect(_ area: Area, _ slot: (s: Double, e: Double)) async {
    error = nil
    do {
      try await API.post("/api/plan/blocks", ["title": "\(area.label) – Fokusblock", "area": area.id, "kind": NSNull(), "ref": NSNull(), "s": Int(slot.s), "e": Int(slot.e), "remind": true])
      await loadDay()
    } catch { self.error = error.localizedDescription }
  }

  /// "Wie war dein Tag?": the note goes into the vault, a session of Jeff's sorts it. Returns that session.
  func tell(_ text: String, _ store: Store, now: Double) async throws -> Session? {
    struct P: Decodable { let path: String }
    let path = try JSONDecoder().decode(P.self, from: try await API.post("/api/heute/abend", ["text": text])).path
    skipEvening(now)
    var body: [String: any Sendable] = ["area": NSNull(), "title": "Abend-Dump \(Tag.day(now))", "titleSource": "user", "prompt": Tag.eveningPrompt(text, path: path, open: open, now: now), "voice": Spoken.most(of: text)]
    if store.area("personal") != nil { body["area"] = "personal" }
    // The note is safe already: a start that fails says nothing worse than "no session".
    guard let d = try? await API.post("/api/sessions/start", body), let s = try? JSONDecoder().decode(Session.self, from: d) else { return nil }
    store.upsert(s)
    return s
  }
}
