// Jeff's side of the launcher: config, sessions (live over /api/live) and the answer to what Alex asked, through the
// same server routes as the iPhone (shared Core: API, Models, HomeStatus, Live). Nothing here talks to Hermes, Buzz
// or Gmail directly; the turn streams through the server's /api/gw like the web app's (Gateway.swift).
import AppKit
import Observation

/// One turn in the answer screen.
struct Turn: Identifiable, Equatable, Sendable {
  enum Role: Sendable { case me, jeff, note }
  let id: String
  let role: Role
  var text: String
}

/// A "Jeff fragen" chat (server/asks) that is no session yet: found only by typing, by person or channel and by what
/// Alex asked. Opening it in Jeff makes it a session.
struct AskChat: Decodable, Equatable, Sendable {
  let session: Session
  let text: String
  private enum Key: String, CodingKey { case text }
  init(session: Session, text: String) { self.session = session; self.text = text }
  init(from d: Decoder) throws {
    session = try Session(from: d)
    text = try d.container(keyedBy: Key.self).decode(String.self, forKey: .text)
  }
}
struct AskList: Decodable { let chats: [AskChat] }

@MainActor @Observable
final class JeffStore {
  var config: AppConfig?
  var sessions: [Session] = []
  var asks: [AskChat] = []
  var online = false
  /// The subscriptions' usage (Usage.swift); before the first answer nothing is available.
  var usage: [UsageAccount] = UsageAccount.unknown
  var error: String?
  /// What a running turn does right now (session.activity: a tool name, "denkt nach", "schreibt"), by session id.
  var activity: [String: String] = [:]
  /// The asked session's transcript; the last Jeff turn grows while it streams.
  var turns: [Turn] = []
  /// The question that is being started (before the server returned the session).
  var asking: String?
  /// A short line in the panel's footer ("Gesendet.", "Hat nicht geklappt: …").
  var notice: String?
  @ObservationIgnored private var liveTask: Task<Void, Never>?
  @ObservationIgnored private var usageTask: Task<Void, Never>?
  @ObservationIgnored var fetchUsage: () async -> [UsageAccount]? = { try? await API.get("/api/usage", as: UsageList.self).accounts }
  @ObservationIgnored private var followed: String?
  var followedId: String? { followed }
  @ObservationIgnored private var gateway: Gateway?
  @ObservationIgnored private var noticeTask: Task<Void, Never>?

  var agent: String { config?.agent.name ?? "Jeff" }
  func area(_ id: String?) -> Area? { config?.areas.first { $0.id == id } }
  func session(_ id: String?) -> Session? { sessions.first { $0.id == id } }

  func start() {
    guard liveTask == nil else { return }
    Task { await refresh() }
    liveTask = Task { [weak self] in
      for await e in Live.events(online: { ok in Task { @MainActor in
        self?.online = ok
        if ok { await self?.refresh(); await self?.loadUsage() }
      } }) {
        self?.handle(e)
      }
    }
  }

  func refresh() async {
    async let c = try? API.get("/api/config", as: AppConfig.self)
    async let s = try? API.get("/api/sessions", as: SessionList.self)
    let (cc, ss) = await (c, s)
    if let cc { config = cc }
    if let ss { sessions = ss.sessions }
    error = cc == nil ? "Jeff ist gerade nicht erreichbar." : nil
  }

  func loadAsks() async {
    if let l = try? await API.get("/api/ask/chats", as: AskList.self) { asks = l.chats }
  }

  /// The strip is in sight or gone. The server refreshes when asked and says so (`usage.changed`). A question can cost a
  /// model call that starts a five-hour window (agent/usage.ts), so nothing is asked while the strip is not in sight.
  func showUsage(_ on: Bool) {
    usageTask?.cancel()
    usageTask = on ? Task { [weak self] in
      while !Task.isCancelled {
        await self?.loadUsage()
        try? await Task.sleep(for: .seconds(300))
      }
    } : nil
  }

  func loadUsage() async {
    guard usageTask != nil else { return }
    if let u = await fetchUsage(), !u.isEmpty { usage = u }
  }

  private func handle(_ e: LiveEvent) {
    struct One: Decodable { let session: Session }
    struct Many: Decodable { let sessions: [Session] }
    struct Gone: Decodable { let id: String }
    struct Act: Decodable { let id: String; let status: String? }
    switch e.type {
    case "session.list": if let v = try? JSONDecoder().decode(Many.self, from: e.data) { sessions = v.sessions }
    case "session.changed":
      guard let v = try? JSONDecoder().decode(One.self, from: e.data) else { return }
      sessions.removeAll { $0.id == v.session.id }
      sessions.insert(v.session, at: 0)
      // The asked session finished a turn: the stored transcript is the truth.
      if v.session.id == followed, v.session.state != .running { Task { await loadTurns() } }
    case "session.removed": if let v = try? JSONDecoder().decode(Gone.self, from: e.data) { sessions.removeAll { $0.id == v.id } }
    case "session.activity": if let a = try? JSONDecoder().decode(Act.self, from: e.data) { activity[a.id] = a.status }
    case "usage.changed": Task { await loadUsage() }
    case "config.changed": Task { config = (try? await API.get("/api/config", as: AppConfig.self)) ?? config }
    default: break
    }
  }

  func say(_ text: String) {
    notice = text
    noticeTask?.cancel()
    noticeTask = Task { [weak self] in
      try? await Task.sleep(for: .seconds(4))
      if !Task.isCancelled { self?.notice = nil }
    }
  }

  // MARK: Asking Jeff (⇥)

  /// A new Hermes session without a Bereich, like the web Spotlight (POST /api/sessions/start). Returns its id.
  func ask(_ text: String, title given: String? = nil) async -> String? {
    asking = text
    follow(nil)
    turns = [Turn(id: "ask", role: .me, text: text)]
    defer { asking = nil }
    do {
      let title = given ?? String(text.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression).prefix(60))
      let data = try await API.post("/api/sessions/start", ["area": NSNull(), "title": title, "titleSource": "derived", "prompt": text])
      let s = try JSONDecoder().decode(Session.self, from: data)
      sessions.removeAll { $0.id == s.id }
      sessions.insert(s, at: 0)
      follow(s.id)
      return s.id
    } catch {
      say("Hat nicht geklappt: \(error.localizedDescription)")
      turns = []
      return nil
    }
  }

  /// A follow-up in the asked session (POST /api/sessions/:id/send), shown at once.
  func followUp(_ id: String, _ text: String) async {
    turns.append(Turn(id: "pending:\(UUID().uuidString)", role: .me, text: text))
    do { try await API.post("/api/sessions/\(API.esc(id))/send", ["text": text]) } catch {
      say("Hat nicht geklappt: \(error.localizedDescription)")
    }
  }

  /// Shows this session's transcript in the answer screen and follows its turns live.
  func follow(_ id: String?) {
    guard followed != id else { return }
    followed = id
    gateway?.stop()
    gateway = nil
    guard let id else { turns = []; return }
    Task { await loadTurns() }
    guard let s = session(id), s.harness == "hermes", let native = s.native else { return }
    let g = Gateway(profile: s.profile ?? "default", native: native)
    g.onDelta = { [weak self] text in self?.streamed(id, text) }
    g.onEnd = { [weak self] in Task { await self?.loadTurns() } }
    gateway = g
    g.start()
  }

  /// A piece of Jeff's answer while it streams: grows the last Jeff turn (a new one after Alex's last message).
  private func streamed(_ id: String, _ text: String) {
    guard followed == id else { return }
    if let last = turns.last, last.role == .jeff, last.id.hasPrefix("live:") {
      turns[turns.count - 1].text += text
    } else {
      turns.append(Turn(id: "live:\(UUID().uuidString)", role: .jeff, text: text))
    }
    activity[id] = "schreibt"
  }

  func loadTurns() async {
    guard let id = followed else { return }
    struct M: Decodable { let role: String; let text: String }
    struct R: Decodable { let messages: [M]? }
    guard let r = try? await API.get("/api/sessions/\(API.esc(id))/messages", as: R.self), let ms = r.messages, followed == id else { return }
    let stored = ms.enumerated().map { i, m in Turn(id: "\(id)#\(i)", role: m.role == "user" ? .me : m.role == "note" ? .note : .jeff, text: m.text) }
    // Keep what is still streaming or just sent until the stored transcript has it.
    let running = session(id)?.state == .running
    let tail = turns.filter { t in
      (t.id.hasPrefix("pending:") && !stored.contains { $0.role == .me && $0.text == t.text }) || (running && t.id.hasPrefix("live:") && stored.last?.role != .jeff)
    }
    // Before Hermes stored the first message, keep the question on screen.
    if stored.isEmpty, let first = turns.first, first.id == "ask" { return }
    turns = stored + tail
  }

  /// Off Jeff's lists (Archivieren): a quick action's session once its text was taken or dropped.
  func archive(_ id: String) async {
    _ = try? await API.post("/api/sessions/\(API.esc(id))/archive", ["archived": true])
  }

  // MARK: Quick answers (web QuickAnswer.tsx: the same routes)

  func allow(_ s: Session, _ yes: Bool) async {
    await act(s, "answer", ["choice": yes ? "once" : "deny"], done: yes ? "Erlaubt." : "Abgelehnt.")
  }

  /// An answer to a waiting question, or the next message to a session that only answered.
  func reply(_ s: Session, _ text: String) async {
    await act(s, s.state == .waiting ? "answer" : "send", ["text": text], done: "Gesendet.")
  }

  private func act(_ s: Session, _ what: String, _ body: [String: any Sendable], done: String) async {
    do {
      try await API.post("/api/sessions/\(API.esc(s.id))/\(what)", body)
      say(done)
    } catch { say("Hat nicht geklappt: \(error.localizedDescription)") }
  }
}
