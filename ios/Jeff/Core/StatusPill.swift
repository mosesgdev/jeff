// The status pill above a session's composer (Design/StatusPillView.swift, DESIGN.md "Status-Pille"): what goes on in
// this session, as a list of states with the most urgent first. Only that one stands on the pill, the others are in its
// details. web/src/lib/statusPill.ts is the twin: same order, same words. What Alex has to answer himself (a question,
// an approval) is a card in the chat and never repeated here. Only real data: a source that says nothing gives no state.
import Foundation

/// Something the session waits for: an Unter-Session (`session` opens it) or a subagent inside its turn.
struct PillTask: Identifiable, Hashable, Sendable {
  let id: String
  var session: String? = nil
  let title: String
  var since: Double? = nil
  var need: String? = nil
}

struct PillInput: Equatable, Sendable {
  struct Queued: Identifiable, Hashable, Sendable { let id: String; let run: String; let text: String }
  struct Limit: Equatable, Sendable { let reset: Double?; let text: String }
  struct Branch: Equatable, Sendable { let from: String; let to: String }
  /// A real turn of the agent runs.
  var turn = false
  /// What it does right now: Hermes' live status or T3's running tool ("Befehl · pnpm test").
  var status: String? = nil
  var since: Double? = nil
  /// The turn is over and only waits to be woken (T3 parks it).
  var parked = false
  /// Its last words are finished and no tool runs: with Unter-Sessions still running it waits for those.
  var spoke = false
  var tasks: [PillTask] = []
  var background: [SessionWorker] = []
  var queue: [Queued] = []
  var limit: Limit? = nil
  var branch: Branch? = nil
}

enum PillState: Equatable, Sendable {
  case limit(PillInput.Limit)
  case need([PillTask])
  case work(word: String, on: String?, since: Double?)
  case wait([PillTask], since: Double?)
  case background([SessionWorker], since: Double?)
  case queue([PillInput.Queued])
  case branch(PillInput.Branch)

  /// Since when the pill's state runs (it counts), or nil.
  var since: Double? {
    switch self {
    case .work(_, _, let s), .wait(_, let s), .background(_, let s): s
    default: nil
    }
  }

  func word(now: Double) -> String {
    switch self {
    case .limit(let l):
      guard let r = l.reset else { return "Limit erreicht" }
      return r > now ? "Limit erreicht · Reset \(StatusPill.clock(r, now: now))" : "Limit seit \(StatusPill.clock(r, now: now)) zurückgesetzt"
    case .need(let t): return "\(StatusPill.count(t)) \(t.count == 1 ? "braucht" : "brauchen") dich"
    case .work(let w, _, _): return w
    case .wait(let t, _): return "Wartet auf \(StatusPill.count(t))"
    case .background: return "Arbeitet im Hintergrund"
    case .queue(let m): return m.count == 1 ? "1 Nachricht wartet" : "\(m.count) Nachrichten warten"
    case .branch: return "Branch gewechselt"
    }
  }
}

enum StatusPill {
  /// Every state of the session, the most urgent first; empty = no pill.
  static func states(_ x: PillInput) -> [PillState] {
    let need = x.tasks.filter { $0.need != nil }, runs = x.tasks.filter { $0.need == nil }
    let waits = !runs.isEmpty && (!x.turn || x.parked || x.spoke || waitTool(x.status))
    var out: [PillState] = []
    if let l = x.limit { out.append(.limit(l)) }
    if !need.isEmpty { out.append(.need(need)) }
    if x.turn && !waits && !x.parked {
      let bits = (x.status ?? "").components(separatedBy: " · ")
      let on = bits.dropFirst().joined(separator: " · ")
      out.append(.work(word: Working.word(on.isEmpty ? x.status : bits[0]), on: on.isEmpty ? nil : on, since: x.since))
    }
    if !runs.isEmpty { out.append(.wait(runs, since: runs.compactMap(\.since).min())) }
    if !x.background.isEmpty || (x.turn && x.parked && !waits) { out.append(.background(x.background, since: x.background.compactMap(\.startedAt).filter { $0 > 0 }.min())) }
    if !x.queue.isEmpty { out.append(.queue(x.queue)) }
    if let b = x.branch { out.append(.branch(b)) }
    return out
  }

  /// Tools that only wait for a sub-task: while one runs, the session waits, it does not work.
  private static func waitTool(_ status: String?) -> Bool {
    let name = ((status ?? "").components(separatedBy: " · ").first ?? "").components(separatedBy: "__").last?.trimmingCharacters(in: .whitespaces).lowercased() ?? ""
    return ["delegate_task", "task_status", "t3_thread_wait", "wait_agent", "wait", "agent", "task", "subagent"].contains(name)
  }

  /// "2 Unter-Sessions", "1 Subagent", "2 Unter-Sessions und 1 Subagent".
  static func count(_ t: [PillTask]) -> String {
    let s = t.filter { $0.session != nil }.count, a = t.count - s
    return [s > 0 ? (s == 1 ? "1 Unter-Session" : "\(s) Unter-Sessions") : nil, a > 0 ? (a == 1 ? "1 Subagent" : "\(a) Subagents") : nil].compactMap { $0 }.joined(separator: " und ")
  }

  /// A clock time; with the day in front when it is not today.
  static func clock(_ ms: Double, now: Double) -> String {
    let d = Date(timeIntervalSince1970: ms / 1000)
    let f = DateFormatter(); f.locale = Locale(identifier: "de_DE")
    f.dateFormat = Calendar.current.isDate(d, inSameDayAs: Date(timeIntervalSince1970: now / 1000)) ? "HH:mm" : "dd.MM. HH:mm"
    return f.string(from: d)
  }

  // ---- from the sources -------------------------------------------------------------------------

  /// The Unter-Sessions that run or need Alex, longest first. A side question or a copy is Alex's own, and a failed one
  /// is nothing to wait for.
  static func tasks(_ kids: [Session], now: Double = HomeStatus.now()) -> [PillTask] {
    kids.compactMap { k -> PillTask? in
      if k.side == true || k.branch == true || k.parent == nil { return nil }
      switch HomeStatus.own(k, now: now) {
      case .run: return PillTask(id: k.id, session: k.id, title: k.title, since: k.stateAt)
      case .need(let n) where n != .blockiert: return PillTask(id: k.id, session: k.id, title: k.title, since: k.stateAt, need: HomeKind.need(n).word)
      default: return nil
      }
    }.sorted { ($0.since ?? .infinity) < ($1.since ?? .infinity) }
  }

  private static let day = 86_400_000.0
  /// A usage limit that ended the last turn: T3 names it on the failed thread, Hermes in its error. nil after two days.
  static func limit(error: String?, cls: String? = nil, code: String? = nil, at: Double?, now: Double = HomeStatus.now()) -> PillInput.Limit? {
    let e = error ?? ""
    func has(_ s: String, _ re: String) -> Bool { s.range(of: re, options: [.regularExpression, .caseInsensitive]) != nil }
    guard cls == "usage_limit" || has(code ?? "", "(^|_)429$") || has(e, "rate.?limit|usage.?limit|hit your .{0,20}limit|\\d+-hour limit|weekly limit|Konten am Limit") else { return nil }
    let t = at ?? now
    return now - t > 2 * day ? nil : .init(reset: reset(e, at: t), text: e)
  }

  private static let months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
  /// The reset the text names (agent/limit.ts parseReset, and "Reset 5.1. 09:00" as the agent writes it), or nil.
  static func reset(_ text: String, at: Double) -> Double? {
    func groups(_ re: String) -> [String?]? {
      guard let r = try? NSRegularExpression(pattern: re, options: .caseInsensitive), let m = r.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) else { return nil }
      return (0..<m.numberOfRanges).map { i in Range(m.range(at: i), in: text).map { String(text[$0]) } }
    }
    let cal = Calendar.current, base = Date(timeIntervalSince1970: at / 1000)
    func on(_ month: Int?, _ dayNo: Int?, _ h: Int, _ min: Int) -> Double? {
      guard (0...23).contains(h), (0...59).contains(min) else { return nil }
      var c = cal.dateComponents([.year, .month, .day], from: base)
      if let month, let dayNo { c.month = month; c.day = dayNo }
      c.hour = h; c.minute = min
      guard var d = cal.date(from: c) else { return nil }
      if month != nil { if d.timeIntervalSince(base) < -86_400, let y = cal.date(byAdding: .year, value: 1, to: d) { d = y } }
      else if d <= base, let n = cal.date(byAdding: .day, value: 1, to: d) { d = n }
      return d.timeIntervalSince1970 * 1000
    }
    if let g = groups("Reset (\\d{1,2})\\.(\\d{1,2})\\. (\\d{1,2}):(\\d{2})") { return on(Int(g[2]!), Int(g[1]!), Int(g[3]!)!, Int(g[4]!)!) }
    if let g = groups("\\|\\s*(\\d{10})(?:\\d{3})?\\b"), let s = Double(g[1]!) { return s * 1000 }
    if let g = groups("resets?\\s+(?:at\\s+|on\\s+)?(?:([a-z]{3})[a-z]*\\.?\\s+(\\d{1,2}),?\\s*(?:at\\s+)?)?(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?") {
      var h = Int(g[3]!)!
      let ap = g[5]?.lowercased()
      if ap == "pm" && h < 12 { h += 12 }
      if ap == "am" && h == 12 { h = 0 }
      let m = g[1].flatMap { months.firstIndex(of: $0.lowercased()) }
      return on(m.map { $0 + 1 }, m == nil ? nil : g[2].flatMap { Int($0) }, h, g[4].flatMap { Int($0) } ?? 0)
    }
    if let g = groups("in\\s+(\\d+)\\s*(h|hours?|stunden?|m|min|minutes?|minuten?)\\b"), let n = Double(g[1]!) {
      let u = g[2]!.lowercased()
      return at + n * (u.hasPrefix("h") || u.hasPrefix("s") ? 3_600_000 : 60_000)
    }
    return nil
  }

  /// The checkout T3 gave the thread stands on another branch than T3 noted; only in that same folder.
  static func branch(noted: String?, cwd: String?, now: String?, in folder: String?) -> PillInput.Branch? {
    guard let noted, let now, let cwd, !noted.isEmpty, !now.isEmpty, now != "HEAD", cwd == folder, noted != now else { return nil }
    return .init(from: noted, to: now)
  }

  /// What a T3 thread's items say about its running turn.
  static func t3(_ items: [T3Item], running: Bool) -> PillInput {
    var x = PillInput()
    x.queue = items.filter { $0.kind == "queued" && $0.status == "queued" }.sorted { ($0.position ?? 0) < ($1.position ?? 0) }
      .compactMap { q in q.run.map { .init(id: q.id, run: $0, text: q.text ?? "") } }
    guard running else { return x }
    x.turn = true
    let seen = items.filter { $0.kind != "queued" }
    let start = seen.lastIndex { $0.kind == "user" }
    let turn = seen[(start.map { $0 + 1 } ?? 0)...]
    let tool = turn.last { $0.kind == "tool" && $0.running && !$0.isQuestionTool }
    let agents = turn.filter { $0.kind == "subagent" && $0.running }
    let last = turn.last
    x.spoke = last?.kind == "assistant" && last?.streaming != true && tool == nil
    x.parked = x.spoke && (!agents.isEmpty || turn.contains { $0.kind == "tool" && ($0.name ?? "").range(of: "(background_wait|watch_pull_request|thread_wait|delegate_task)$", options: .regularExpression) != nil })
    if let tool { x.status = [tool.name ?? "", oneLine(tool.input)].filter { !$0.isEmpty }.joined(separator: " · ") }
    else if last?.kind == "subagent", last?.running == true { x.status = "Subagent" }
    else if last?.kind == "assistant", last?.streaming == true { x.status = "schreibt" }
    x.since = start.flatMap { seen[$0].at }.flatMap { $0 > 0 ? $0 : nil }
    x.tasks = agents.map { PillTask(id: $0.id, title: $0.title ?? "Subagent", since: $0.at) }
    return x
  }
}

extension PillInput {
  /// A Hermes session's pill: its turn, what it waits for, workers left running, a limit that ended it.
  @MainActor static func hermes(_ s: Session, store: Store, busy: Bool, kids: Bool = true) -> PillInput {
    var x = PillInput()
    x.turn = (busy || s.agentTurn) && s.state != .waiting
    x.status = store.activity[s.id]
    // The turn began when the session turned to running; right after sending that is not known yet.
    x.since = s.agentTurn ? s.stateAt : nil
    x.tasks = kids ? StatusPill.tasks(s.kids(in: store.sessions)) : []
    x.background = s.agentTurn || s.state == .waiting ? [] : s.batchWorkers
    if s.state == .failed { x.limit = StatusPill.limit(error: s.preview, at: s.stateAt) }
    return x
  }
}
