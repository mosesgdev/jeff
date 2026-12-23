// Kalender on the iPhone: the same server as the web page (server/calendar, server/plan), never Google directly.
// Read a range (events, Jeff's suggestions), create / change / move / delete with the event's etag, optimistic with
// rollback and a toast; an event with other people on it changes only after Alex confirmed (428 → ask); delete has an
// undo window. Planen: focus blocks (GET/POST/PATCH/DELETE /api/plan…) and the free stretches of the working day.
// Times are Europe/Berlin, like the server and the web (lib/cal/logic.ts).
import Foundation
import Observation

// MARK: - Models (server/calendar/map.ts CalEvent, server/plan/model.ts PlanBlock)

struct CalAttendee: Decodable, Hashable, Sendable {
  let email: String
  let name: String?
  let response: String?
  let isSelf: Bool
  let organizer: Bool
  enum CodingKeys: String, CodingKey { case email, name, response, isSelf = "self", organizer }
}

struct CalMark: Decodable, Hashable, Sendable {
  let area: String?
  let kind: String?
  let ref: String?
}

struct CalEvent: Decodable, Identifiable, Hashable, Sendable {
  let key: String
  let id: String
  let calendarId: String
  var title: String
  var start: Double
  var end: Double
  var allDay: Bool
  var location: String?
  var description: String?
  var meetLink: String?
  var attendees: [CalAttendee]
  var recurring: Bool
  var recurrence: [String]?
  var recurringEventId: String?
  var htmlLink: String?
  var etag: String
  var status: String
  var canEdit: Bool
  var readOnlyReason: String?
  var area: String?
  var jeff: CalMark?
  var project: String?

  var s: Date { Date(timeIntervalSince1970: start / 1000) }
  var e: Date { Date(timeIntervalSince1970: end / 1000) }
  var guests: [CalAttendee] { attendees.filter { !$0.isSelf } }
  var temp: Bool { id.hasPrefix("tmp-") }
  var displayTitle: String { title.isEmpty ? "(Ohne Titel)" : title }
}

struct CalInfo: Decodable, Hashable, Sendable {
  let id: String
  let name: String
  let color: String?
  let primary: Bool
  let role: String
  let area: String?
  var writable: Bool { role == "owner" || role == "writer" }
}

struct CalInput: Hashable, Sendable {
  var title: String?
  var start: Double?
  var end: Double?
  var allDay: Bool?
  var location: String?
  var description: String?
  var meet: Bool?
  var recurrence: [String]??
  /// The JSON the server takes (only the fields that are set; `recurrence: null` clears it).
  var json: [String: Any] {
    var d: [String: Any] = [:]
    if let title { d["title"] = title }
    if let start, let end { d["start"] = start; d["end"] = end; d["allDay"] = allDay ?? false }
    if let location { d["location"] = location }
    if let description { d["description"] = description }
    if let meet { d["meet"] = meet }
    if let r = recurrence { d["recurrence"] = r.map { $0 as Any } ?? NSNull() }
    return d
  }
  var isEmpty: Bool { json.isEmpty }
}

struct CalProposal: Decodable, Identifiable, Hashable, Sendable {
  struct Input: Decodable, Hashable, Sendable { let title: String?; let start: Double?; let end: Double?; let allDay: Bool? }
  let id: String
  let agent: String
  let calendarId: String
  let input: Input
  let reason: String
}

struct PlanBlock: Decodable, Identifiable, Hashable, Sendable {
  let id: String
  var title: String
  var area: String?
  var kind: String?
  var ref: String?
  var s: Double
  var e: Double
  var remind: Bool
}
struct PlanTask: Decodable, Identifiable, Hashable, Sendable { let id: String; let title: String; let area: String? }
struct Plan: Decodable, Sendable {
  var blocks: [PlanBlock]
  var tasks: [PlanTask]
  var work: [Double]
}

/// Something to plan (web Planen "Work"): a session that needs Alex, a project, a free task.
struct PlanWork: Identifiable, Hashable, Sendable {
  let id: String
  let kind: String
  let title: String
  let area: String?
  let minutes: Double
  let ref: String?
}

// MARK: - Berlin time

enum Berlin {
  static let zone = TimeZone(identifier: "Europe/Berlin")!
  static let cal: Calendar = {
    var c = Calendar(identifier: .gregorian)
    c.timeZone = zone
    c.firstWeekday = 2
    c.locale = Locale(identifier: "de_DE")
    return c
  }()
  static func day(_ d: Date) -> Date { cal.startOfDay(for: d) }
  static func add(_ d: Date, days n: Int) -> Date { cal.date(byAdding: .day, value: n, to: d)! }
  static func monday(_ d: Date) -> Date { cal.dateInterval(of: .weekOfYear, for: d)!.start }
  static func same(_ a: Date, _ b: Date) -> Bool { cal.isDate(a, inSameDayAs: b) }
  static func minutes(_ d: Date) -> Double { Double(cal.component(.hour, from: d) * 60 + cal.component(.minute, from: d)) }
  static func at(_ day: Date, minutes m: Double) -> Date { cal.date(bySettingHour: Int(m) / 60, minute: Int(m) % 60, second: 0, of: day) ?? day.addingTimeInterval(m * 60) }
  static func fmt(_ f: String) -> DateFormatter {
    let d = DateFormatter()
    d.locale = Locale(identifier: "de_DE")
    d.timeZone = zone
    d.setLocalizedDateFormatFromTemplate(f)
    return d
  }
  static let hm: DateFormatter = { let d = DateFormatter(); d.locale = Locale(identifier: "de_DE"); d.timeZone = zone; d.dateFormat = "HH:mm"; return d }()
  static let weekday = fmt("EEE")
  static let dayLong = fmt("EEEEdMMMM")
  static let dayShort = fmt("EEEdMMM")
  static let dayMonth = fmt("dMMM")
  static let month = fmt("MMMMyyyy")
  static func time(_ d: Date) -> String { hm.string(from: d) }
  /// "Heute, 09:00–10:00" · "Mi., 23. Dez., 09:00–10:00" · "Mittwoch, 23. Dezember · ganztägig".
  static func when(_ e: CalEvent, now: Date = Date()) -> String {
    if e.allDay {
      let last = add(e.e, days: -1)
      return same(e.s, last) || last < e.s ? "\(dayLong.string(from: e.s)) · ganztägig" : "\(dayShort.string(from: e.s)) – \(dayShort.string(from: last)) · ganztägig"
    }
    let word = same(e.s, now) ? "Heute" : same(e.s, add(now, days: 1)) ? "Morgen" : dayShort.string(from: e.s)
    return same(e.s, e.e.addingTimeInterval(-1)) ? "\(word), \(time(e.s))–\(time(e.e))" : "\(dayShort.string(from: e.s)) \(time(e.s)) – \(dayShort.string(from: e.e)) \(time(e.e))"
  }
  /// "45 min", "1 h", "1 h 30".
  static func dur(_ seconds: Double) -> String {
    let m = Int((seconds / 60).rounded())
    let h = m / 60
    return h > 0 ? (m % 60 > 0 ? "\(h) h \(m % 60)" : "\(h) h") : "\(m) min"
  }
}

// MARK: - Planen arithmetic (web/src/lib/planTime.ts)

enum PlanTime {
  static let snap: Double = 15 * 60
  static func snapped(_ t: Double) -> Double { (t / snap).rounded() * snap }
  /// Free stretches (seconds since 1970) of at least `min` inside the working hours of `day`, between `busy`.
  static func freeGaps(day: Date, busy: [(Double, Double)], work: [Double], min: Double = 30 * 60) -> [(Double, Double)] {
    let a = Berlin.at(day, minutes: (work.first ?? 8) * 60).timeIntervalSince1970
    let b = Berlin.at(day, minutes: (work.count > 1 ? work[1] : 19) * 60).timeIntervalSince1970
    var out: [(Double, Double)] = []
    var t = a
    for x in busy.filter({ $0.1 > a && $0.0 < b }).sorted(by: { $0.0 < $1.0 }) {
      if x.0 > t { out.append((t, Swift.min(x.0, b))) }
      t = Swift.max(t, x.1)
    }
    if t < b { out.append((t, b)) }
    return out.filter { $0.1 - $0.0 >= min }
  }
}

// MARK: - Model

enum CalView: String, CaseIterable, Sendable { case day, week, list }

@MainActor @Observable final class KalenderModel {
  var view: CalView = CalView(rawValue: UserDefaults.standard.string(forKey: "jeff.cal.view") ?? "") ?? .day { didSet { UserDefaults.standard.set(view.rawValue, forKey: "jeff.cal.view"); Task { await load() } } }
  var anchor = Berlin.day(Date()) { didSet { Task { await load() } } }
  var planning = UserDefaults.standard.bool(forKey: "jeff.cal.planning") { didSet { UserDefaults.standard.set(planning, forKey: "jeff.cal.planning"); Task { await loadPlan() } } }
  var calendars: [CalInfo] = []
  var events: [CalEvent] = []
  var proposals: [CalProposal] = []
  var plan: Plan?
  var loaded = false
  var loading = false
  /// A session opened from inside (Zur Session): the whole Kalender closes so it shows.
  var closeAll = false
  /// Work being written into Google as a block (a second tap waits for the first; Composio takes a few seconds).
  var placing = Set<String>()
  var error: String?
  var toast: (text: String, undo: (() -> Void)?, n: Int)?
  /// An event with guests about to change: the view asks, the answer resumes the write.
  var ask: (title: String, guests: Int, delete: Bool, answer: (Bool) -> Void)?
  private var pending = Set<String>()
  /// Deleted here, the undo window or the request still open: no answer brings them back.
  private var removed = Set<String>()
  /// A change made while the one before it is still on its way (a drag right after "Sichern"), as on the web
  /// (lib/cal/data.ts): writes to one event go out one after the other, the screen shows Google's last answer plus
  /// everything not answered yet. The later one started from the etag before the first: `became` leads from there to the
  /// etag our own write made. Only our own writes are in it, so a change made in Google still ends in a conflict.
  private final class Queue { var google: CalEvent; var open: [CalInput] = []; var last: Task<Outcome, Never>?; init(_ g: CalEvent) { google = g } }
  private var queues: [String: Queue] = [:]
  private var became: [String: String] = [:]
  /// Tests answer in the server's place, and shorten the undo window.
  @ObservationIgnored var transport: (@MainActor (String, String, [String: Any]) async -> (Int, Data))?
  @ObservationIgnored var undoWindow = 6.0
  private var seq = 0

  /// The days the view shows: one day, Monday to Friday (the weekend when something is on it or it is today), or the
  /// week for the list.
  var days: [Date] {
    switch view {
    case .day: return [anchor]
    case .week, .list:
      let m = Berlin.monday(anchor)
      return (0..<7).map { Berlin.add(m, days: $0) }.enumerated().filter { i, d in
        i < 5 || Berlin.same(d, Date()) || events.contains { $0.s < Berlin.add(d, days: 1) && $0.e > d } || (plan?.blocks ?? []).contains { Berlin.same(Date(timeIntervalSince1970: $0.s / 1000), d) }
      }.map(\.1)
    }
  }
  var range: (Date, Date) {
    view == .day ? (anchor, Berlin.add(anchor, days: 1)) : (Berlin.monday(anchor), Berlin.add(Berlin.monday(anchor), days: 7))
  }
  var writable: CalInfo? { calendars.first { $0.primary && $0.writable } ?? calendars.first { $0.writable } }

  func step(_ n: Int) { anchor = Berlin.add(anchor, days: view == .day ? n : 7 * n) }
  func today() { anchor = Berlin.day(Date()) }

  func show(_ text: String, undo: (() -> Void)? = nil) {
    let n = (toast?.n ?? 0) + 1
    toast = (text, undo, n)
    Task { try? await Task.sleep(nanoseconds: undo == nil ? 3_500_000_000 : 6_000_000_000); if toast?.n == n { toast = nil } }
  }

  // MARK: load

  func load() async {
    seq += 1
    let my = seq
    let (from, to) = range
    loading = true
    struct R: Decodable { let calendars: [CalInfo]; let events: [CalEvent]; let proposals: [CalProposal]?; let googleError: String? }
    do {
      let r = try await API.get("/api/calendar/events?from=\(Int(from.timeIntervalSince1970 * 1000))&to=\(Int(to.timeIntervalSince1970 * 1000))", as: R.self)
      guard my == seq else { return }
      let keep = events.filter { pending.contains($0.key) || $0.temp }
      calendars = r.calendars
      events = merge(r.events, keep).filter { !removed.contains($0.key) }
      proposals = r.proposals ?? []
      error = r.googleError.map { "Google Kalender nicht erreichbar: \($0)" }
    } catch {
      guard my == seq else { return }
      self.error = error.localizedDescription
    }
    loaded = true
    loading = false
    if planning { await loadPlan() }
  }
  func loadPlan() async {
    guard planning else { return }
    plan = (try? await API.get("/api/plan", as: Plan.self)) ?? plan
  }

  private func merge(_ list: [CalEvent], _ changes: [CalEvent]) -> [CalEvent] {
    var m: [String: CalEvent] = [:]
    for e in list { m[e.key] = e }
    for c in changes { if c.status == "cancelled" { m[c.key] = nil } else { m[c.key] = c } }
    return m.values.sorted { $0.start < $1.start || ($0.start == $1.start && $0.key < $1.key) }
  }
  private func replace(_ key: String, _ next: CalEvent?) { events = merge(events.filter { $0.key != key }, next.map { [$0] } ?? []) }

  // MARK: http with status (409 / 410 / 428 carry data)

  private func send(_ method: String, _ path: String, _ body: [String: Any]) async -> (Int, [String: Any], Data) {
    if let transport {
      let (code, data) = await transport(method, path, body)
      return (code, (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:], data)
    }
    var r = URLRequest(url: API.url(path))
    r.httpMethod = method
    r.setValue("application/json", forHTTPHeaderField: "Content-Type")
    r.timeoutInterval = 90 // Composio: a write is a get, the write and a readback
    r.httpBody = try? JSONSerialization.data(withJSONObject: body)
    guard let (data, res) = try? await API.session.data(for: r) else { return (0, ["error": "Jeff ist gerade nicht erreichbar."], Data()) }
    let obj = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    return ((res as? HTTPURLResponse)?.statusCode ?? 0, obj, data)
  }
  private func decodeEvent(_ data: Data, _ field: String = "event") -> CalEvent? {
    struct R: Decodable { let event: CalEvent?; let current: CalEvent? }
    let r = try? JSONDecoder().decode(R.self, from: data)
    return field == "event" ? r?.event : r?.current
  }
  private func confirm(_ e: CalEvent, delete: Bool) async -> Bool {
    await withCheckedContinuation { c in ask = (e.displayTitle, e.guests.count, delete, { ok in self.ask = nil; c.resume(returning: ok) }) }
  }
  private static func clientId() -> String { "i" + UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(20).lowercased() }

  // MARK: writes (only from a tap, a save or a drop)

  @discardableResult
  func create(_ input: CalInput) async -> CalEvent? {
    guard let cal = writable else { show("Kein beschreibbarer Kalender."); return nil }
    let cid = Self.clientId()
    let temp = CalEvent(key: "\(cal.id)/tmp-\(cid)", id: "tmp-\(cid)", calendarId: cal.id, title: input.title ?? "", start: (input.start ?? 0) * 1000, end: (input.end ?? 0) * 1000, allDay: input.allDay ?? false, location: input.location, description: input.description, meetLink: nil, attendees: [], recurring: false, recurrence: nil, recurringEventId: nil, htmlLink: nil, etag: "", status: "confirmed", canEdit: true, readOnlyReason: nil, area: cal.area, jeff: nil, project: nil)
    events = merge(events, [temp])
    pending.insert(temp.key)
    let (code, obj, data) = await send("POST", "/api/calendar/events", ["clientId": cid, "calendarId": cal.id, "input": msInput(input)])
    pending.remove(temp.key)
    guard (200..<300).contains(code), let ev = decodeEvent(data) else {
      replace(temp.key, nil)
      show("Nicht angelegt: \(obj["error"] as? String ?? "Fehler \(code)")")
      return nil
    }
    events = merge(events.filter { $0.key != temp.key }, [ev])
    show("„\(ev.displayTitle)“ angelegt")
    readback(obj)
    return ev
  }

  enum Outcome { case ok(CalEvent), conflict, gone, error, cancelled }
  private func etagNow(_ key: String, _ etag: String) -> String {
    var e = etag
    while let next = became["\(key) \(e)"] { e = next }
    return e
  }
  private func applied(_ input: CalInput, to e: CalEvent) -> CalEvent {
    var e = e
    if let t = input.title { e.title = t }
    if let s = input.start, let end = input.end { e.start = s * 1000; e.end = end * 1000; e.allDay = input.allDay ?? e.allDay }
    if let l = input.location { e.location = l.isEmpty ? nil : l }
    if let d = input.description { e.description = d.isEmpty ? nil : d }
    return e
  }
  /// Google's version (nil: gone) with everything still on its way on top.
  private func show(_ google: CalEvent?, _ q: Queue) {
    if let google { q.google = google }
    if !removed.contains(q.google.key) { replace(q.google.key, google.map { q.open.reduce($0) { applied($1, to: $0) } }) }
  }

  @discardableResult
  func update(_ ev: CalEvent, _ input: CalInput, baseEtag: String? = nil, quiet: Bool = false) async -> Outcome {
    let key = ev.key
    let before = events.first { $0.key == key } ?? ev
    let confirmed = !before.guests.isEmpty
    if confirmed, !(await confirm(before, delete: false)) { return .cancelled }
    let q = queues[key] ?? Queue(events.first { $0.key == key } ?? ev)
    queues[key] = q
    pending.insert(key)
    q.open.append(input)
    show(q.google, q)
    let earlier = q.last
    let mine = Task { _ = await earlier?.value; return await write(ev, input, baseEtag, quiet, confirmed, before, q) }
    q.last = mine
    let out = await mine.value
    if q.last == mine {
      queues[key] = nil
      if !removed.contains(key) { pending.remove(key) }
    }
    return out
  }

  /// One write and its answer.
  private func write(_ ev: CalEvent, _ input: CalInput, _ base: String?, _ quiet: Bool, _ confirmed: Bool, _ before: CalEvent, _ q: Queue) async -> Outcome {
    let baseEtag = etagNow(ev.key, base ?? ev.etag)
    var body: [String: Any] = ["clientId": Self.clientId(), "key": ev.key, "baseEtag": baseEtag, "input": msInput(input), "confirmGuests": confirmed]
    var (code, obj, data) = await send("PATCH", "/api/calendar/events", body)
    if code == 428, await confirm(before, delete: false) {
      body["confirmGuests"] = true
      body["clientId"] = Self.clientId()
      (code, obj, data) = await send("PATCH", "/api/calendar/events", body)
    }
    q.open.removeFirst()
    if (200..<300).contains(code), let next = decodeEvent(data) {
      if next.etag != baseEtag { became["\(ev.key) \(baseEtag)"] = next.etag }
      show(next, q)
      if !quiet { show("Gespeichert") }
      readback(obj)
      return .ok(next)
    }
    if code == 409, let cur = decodeEvent(data, "current") { show(cur, q); show("In Google geändert, die aktuelle Fassung ist geladen"); return .conflict }
    if code == 410 { show(nil, q); show("In Google gelöscht"); return .gone }
    show(q.google, q)
    if code != 428 { show("Nicht gespeichert: \(obj["error"] as? String ?? "Fehler \(code)")") }
    return code == 428 ? .cancelled : .error
  }

  /// A drag on the grid: the times only, with a toast that moves it back.
  func move(_ ev: CalEvent, to start: Date) async {
    let len = ev.end - ev.start
    let s = start.timeIntervalSince1970
    guard abs(s * 1000 - ev.start) >= 60_000 else { return }
    if case .ok(let after) = await update(ev, CalInput(start: s, end: s + len / 1000, allDay: false), quiet: true) {
      show("„\(after.displayTitle)“ verschoben auf \(Berlin.dayShort.string(from: after.s)), \(Berlin.time(after.s))") { [weak self] in
        Task { await self?.update(after, CalInput(start: ev.start / 1000, end: ev.end / 1000, allDay: false), quiet: true) }
      }
    }
  }
  func resize(_ ev: CalEvent, end: Date) async {
    let e = max(end.timeIntervalSince1970, ev.start / 1000 + 15 * 60)
    guard abs(e * 1000 - ev.end) >= 60_000 else { return }
    await update(ev, CalInput(start: ev.start / 1000, end: e, allDay: false))
  }

  /// Delete with an undo window: gone at once, the request goes out after six seconds unless Alex undoes it.
  func delete(_ ev: CalEvent) async {
    let guests = !ev.guests.isEmpty
    if guests, !(await confirm(ev, delete: true)) { return }
    pending.insert(ev.key)
    removed.insert(ev.key)
    replace(ev.key, nil)
    var undone = false
    show("„\(ev.displayTitle)“ gelöscht") { [weak self] in
      undone = true
      self?.restore(ev)
    }
    try? await Task.sleep(nanoseconds: UInt64(undoWindow * 1e9))
    if undone { return }
    _ = await queues[ev.key]?.last?.value // a save still on its way lands first
    let (code, obj, data) = await send("DELETE", "/api/calendar/events", ["key": ev.key, "baseEtag": etagNow(ev.key, ev.etag), "confirmGuests": guests])
    pending.remove(ev.key)
    removed.remove(ev.key)
    if (200..<300).contains(code) { return }
    if code == 409, let cur = decodeEvent(data, "current") { events = merge(events, [cur]); show("In Google geändert, die aktuelle Fassung ist geladen"); return }
    restore(ev)
    show("Nicht gelöscht: \(obj["error"] as? String ?? "Fehler \(code)")")
  }
  private func restore(_ ev: CalEvent) {
    removed.remove(ev.key)
    if queues[ev.key] == nil { pending.remove(ev.key) }
    events = merge(events, [ev])
  }

  func decide(_ p: CalProposal, approve: Bool) async {
    let (code, obj, data) = await send("POST", "/api/calendar/proposals/decide", ["id": p.id, "decision": approve ? "approve" : "reject"])
    guard (200..<300).contains(code) else { show("Vorschlag nicht verarbeitet: \(obj["error"] as? String ?? "Fehler \(code)")"); return }
    proposals.removeAll { $0.id == p.id }
    if approve, let ev = decodeEvent(data) { events = merge(events, [ev]); show("„\(ev.displayTitle)“ angelegt") } else { show("Vorschlag abgelehnt") }
  }

  func setProject(_ ev: CalEvent, _ project: String?) async {
    let before = events
    events = events.map { e in var e = e; if e.key == ev.key || (ev.recurringEventId != nil && e.recurringEventId == ev.recurringEventId) { e.project = project }; return e }
    let series: Any = ev.recurringEventId.map { "\(ev.calendarId)/\($0)" } ?? NSNull()
    let (code, obj, _) = await send("POST", "/api/calendar/project", ["key": ev.key, "project": project ?? NSNull(), "series": series])
    if !(200..<300).contains(code) { events = before; show("Projekt nicht zugeordnet: \(obj["error"] as? String ?? "Fehler \(code)")") }
  }

  /// "Mit Jeff besprechen": a session in the event's Bereich (and project) that starts with the event.
  func discuss(_ ev: CalEvent) async -> String? {
    let who = ev.attendees.isEmpty ? "" : " · " + ev.attendees.map { $0.name ?? $0.email }.joined(separator: ", ")
    let prompt = "Zu meinem Termin „\(ev.displayTitle)“, \(Berlin.when(ev))\(ev.location.map { " · \($0)" } ?? "")\(who):"
    var body: [String: any Sendable] = ["title": ev.displayTitle, "titleSource": "derived", "prompt": prompt]
    body["area"] = ev.area
    if let p = ev.project?.split(separator: "/").last { body["project"] = String(p) }
    do {
      let data = try await API.post("/api/sessions/start", body)
      struct R: Decodable { let id: String }
      return try JSONDecoder().decode(R.self, from: data).id
    } catch { show(error.localizedDescription); return nil }
  }

  private func readback(_ obj: [String: Any]) {
    if let f = obj["readback"] as? [String], !f.isEmpty { show("Google hat abweichend gespeichert: \(f.joined(separator: ", "))") }
  }
  /// The input with times in ms (the view works in seconds).
  private func msInput(_ i: CalInput) -> [String: Any] {
    var d = i.json
    if let s = i.start, let e = i.end { d["start"] = Int(s * 1000); d["end"] = Int(e * 1000) }
    return d
  }

  // MARK: Planen

  func placeBlock(_ w: PlanWork, at start: Double) async {
    guard !placing.contains(w.id) else { return }
    placing.insert(w.id)
    defer { placing.remove(w.id) }
    show("„\(w.title)“ wird eingeplant …")
    let body: [String: Any] = ["title": w.title, "area": w.area ?? NSNull(), "kind": w.kind, "ref": w.ref ?? NSNull(), "s": Int(start * 1000), "e": Int((start + w.minutes * 60) * 1000), "remind": true]
    let (code, obj, _) = await send("POST", "/api/plan/blocks", body)
    if (200..<300).contains(code) { show("„\(w.title)“ eingeplant um \(Berlin.time(Date(timeIntervalSince1970: start)))"); await loadPlan(); await load() }
    else { show(obj["error"] as? String ?? "Nicht eingeplant") }
  }
  /// Without a drag: the first free stretch that fits, from now on, in the shown days.
  func placeFirst(_ w: PlanWork) async {
    let now = PlanTime.snapped(Date().timeIntervalSince1970 + 7.5 * 60)
    for d in days {
      let busy = timed(on: d).map { ($0.start / 1000, $0.end / 1000) } + (plan?.blocks ?? []).map { ($0.s / 1000, $0.e / 1000) }
      if let g = PlanTime.freeGaps(day: d, busy: busy, work: plan?.work ?? [8, 19], min: w.minutes * 60).first(where: { $0.1 - max($0.0, now) >= w.minutes * 60 }) {
        await placeBlock(w, at: max(g.0, now))
        return
      }
    }
    show(view == .day ? "Heute ist keine Lücke mehr frei, die passt." : "Diese Woche ist keine Lücke mehr frei, die passt.")
  }
  func moveBlock(_ b: PlanBlock, to start: Double) async {
    let len = b.e - b.s
    let s = PlanTime.snapped(start)
    guard abs(s * 1000 - b.s) >= 60_000 else { return }
    let (code, obj, _) = await send("PATCH", "/api/plan/blocks/\(API.esc(b.id))", ["s": Int(s * 1000), "e": Int(s * 1000 + len)])
    if !(200..<300).contains(code) { show(obj["error"] as? String ?? "Nicht verschoben") }
    await loadPlan(); await load()
  }
  func deleteBlock(_ b: PlanBlock) async {
    plan?.blocks.removeAll { $0.id == b.id }
    let (code, obj, _) = await send("DELETE", "/api/plan/blocks/\(API.esc(b.id))", [:])
    if !(200..<300).contains(code) { show(obj["error"] as? String ?? "Nicht gelöscht") }
    await loadPlan(); await load()
  }
  func addTask(_ title: String) async {
    _ = await send("POST", "/api/plan/tasks", ["title": title])
    await loadPlan()
  }

  // MARK: helpers for the views

  func timed(on day: Date) -> [CalEvent] {
    let next = Berlin.add(day, days: 1)
    return events.filter { !$0.allDay && $0.s < next && $0.e > day && !(planning && $0.jeff != nil) }
  }
  func allDay(on day: Date) -> [CalEvent] {
    let next = Berlin.add(day, days: 1)
    return events.filter { $0.allDay && $0.s < next && $0.e > day }
  }
  func blocks(on day: Date) -> [PlanBlock] { (plan?.blocks ?? []).filter { Berlin.same(Date(timeIntervalSince1970: $0.s / 1000), day) } }
  /// The next timed event from now (the empty inspector of the web page).
  var next: CalEvent? { events.filter { !$0.allDay && $0.e > Date() && !$0.temp }.min { $0.start < $1.start } }
}

/// Overlapping items of one day share the width (web lib/cal/logic.ts packCollisions).
enum Pack {
  static func columns(_ items: [(id: String, s: Double, e: Double)]) -> [String: (col: Int, of: Int)] {
    let sorted = items.sorted { $0.s < $1.s || ($0.s == $1.s && $0.e < $1.e) }
    var out: [String: (Int, Int)] = [:]
    var i = 0
    while i < sorted.count {
      var cluster: [(id: String, s: Double, e: Double)] = []
      var end = sorted[i].s
      while i < sorted.count, cluster.isEmpty || sorted[i].s < end {
        cluster.append(sorted[i]); end = max(end, max(sorted[i].e, sorted[i].s + 30 * 60)); i += 1
      }
      var ends: [Double] = []
      var cols: [(String, Int)] = []
      for it in cluster {
        let ve = max(it.e, it.s + 30 * 60)
        if let free = ends.firstIndex(where: { $0 <= it.s }) { ends[free] = ve; cols.append((it.id, free)) } else { ends.append(ve); cols.append((it.id, ends.count - 1)) }
      }
      for (id, c) in cols { out[id] = (c, max(1, ends.count)) }
    }
    return out
  }
}
