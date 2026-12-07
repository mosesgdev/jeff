// One store for the app: config, sessions (live), the mail Eingang and what Alex already did with it.
import Foundation
import Observation

@MainActor @Observable
final class Store {
  var config: AppConfig?
  var sessions: [Session] = []
  var mail: [MailThread] = []
  /// Mail that came in without anything to do (the Mac's "N weitere ohne Handlungsbedarf").
  var quiet = 0
  private var waAt = 0.0
  var marks: EingangState?
  var ein: [String: EinMark] = [:]
  var buzzInbox: [BuzzInboxEntry] = []
  var wa: [WaChat] = []
  var reminders: [Reminder] = []
  var ops: OpsLearned?
  /// Ticks every 30 s so due reminders and fresh failures come and go like on the Mac.
  var clock = Date().timeIntervalSince1970 * 1000
  var online = false
  /// Bumped on every new or changed Buzz message (live), so open Buzz pages reload.
  var buzzTick = 0
  var error: String?
  private var liveTask: Task<Void, Never>?

  func area(_ id: String?) -> Area? { config?.areas.first { $0.id == id } }

  /// The Eingang exactly as the Mac counts it (Core/Eingang.swift).
  var eingang: [EinItem] {
    Eingang.need(sessions: sessions, mail: mail, buzz: buzzInbox, wa: wa, reminders: reminders, ops: ops, marks: ein, now: clock)
  }
  var mailWaiting: [MailThread] { mail.filter { !(marks?.hidden($0.key) ?? false) }.sorted { $0.last_at < $1.last_at } }
  var count: Int { eingang.count }

  func start() {
    guard liveTask == nil else { return }
    Task { await refresh() }
    Task { [weak self] in
      while !Task.isCancelled {
        try? await Task.sleep(nanoseconds: 30_000_000_000)
        self?.clock = Date().timeIntervalSince1970 * 1000
      }
    }
    liveTask = Task { [weak self] in
      for await e in Live.events(online: { ok in Task { @MainActor in self?.online = ok } }) {
        await self?.handle(e)
      }
    }
  }

  func refresh() async {
    async let c = try? API.get("/api/config", as: AppConfig.self)
    async let s = try? API.get("/api/sessions", as: SessionList.self)
    async let m = try? API.get("/api/mail/eingang", as: MailEingang.self)
    async let k = try? API.get("/api/eingang/state", as: EingangState.self)
    async let e = try? API.get("/api/eingang/state", as: EinState.self)
    async let b = try? API.get("/api/buzz/inbox", as: [BuzzInboxEntry].self)
    async let w = try? API.get("/api/wa/chats", as: WaState.self)
    async let r = try? API.get("/api/reminders", as: [Reminder].self)
    async let o = try? API.get("/api/ops/learned", as: OpsLearned.self)
    let (cc, ss, mm, kk, ee, bb, ww, rr, oo) = await (c, s, m, k, e, b, w, r, o)
    if let cc { config = cc }
    if let ss { sessions = ss.sessions }
    if let mm { mail = mm.items; quiet = mm.quiet ?? 0 }
    if let kk { marks = kk }
    if let ee { ein = ee.items }
    if let bb { buzzInbox = bb }
    if let ww { wa = ww.chats }
    if let rr { reminders = rr }
    if let oo { ops = oo }
    clock = Date().timeIntervalSince1970 * 1000
    error = cc == nil ? "Jeff ist gerade nicht erreichbar." : nil
  }

  private func handle(_ e: LiveEvent) async {
    struct One: Decodable { let session: Session }
    struct Many: Decodable { let sessions: [Session] }
    struct Gone: Decodable { let id: String }
    switch e.type {
    case "session.list": if let v = try? JSONDecoder().decode(Many.self, from: e.data) { sessions = v.sessions }
    case "session.changed": if let v = try? JSONDecoder().decode(One.self, from: e.data) { upsert(v.session) }
    case "session.removed": if let v = try? JSONDecoder().decode(Gone.self, from: e.data) { sessions.removeAll { $0.id == v.id } }
    case "mail.changed":
      if let m = try? await API.get("/api/mail/eingang", as: MailEingang.self) { mail = m.items; quiet = m.quiet ?? 0 }
    case "eingang.changed":
      marks = (try? await API.get("/api/eingang/state", as: EingangState.self)) ?? marks
      ein = (try? await API.get("/api/eingang/state", as: EinState.self))?.items ?? ein
    case "wa.chats", "wa.chat":
      // WhatsApp groups can be busy: at most one reload every 5 s.
      let t = Date().timeIntervalSince1970
      guard t - waAt > 5 else { break }
      waAt = t
      wa = (try? await API.get("/api/wa/chats", as: WaState.self))?.chats ?? wa
    case "reminders.changed": reminders = (try? await API.get("/api/reminders", as: [Reminder].self)) ?? reminders
    case "ops.changed": ops = (try? await API.get("/api/ops/learned", as: OpsLearned.self)) ?? ops
    case "buzz.msg", "buzz.react", "buzz.read", "buzz.channels":
      buzzTick += 1
      buzzInbox = (try? await API.get("/api/buzz/inbox", as: [BuzzInboxEntry].self)) ?? buzzInbox
    case "config.changed": config = (try? await API.get("/api/config", as: AppConfig.self)) ?? config
    default: break
    }
  }

  func upsert(_ s: Session) {
    sessions.removeAll { $0.id == s.id }
    sessions.insert(s, at: 0)
  }

  // Session actions (server/sessions/index.ts). The state comes back on the live stream.
  private func act(_ id: String, _ what: String, _ body: [String: any Sendable] = [:]) async throws {
    try await API.post("/api/sessions/\(API.esc(id))/\(what)", body)
  }
  func send(_ s: Session, _ text: String, files: [Upload] = []) async throws {
    // A waiting question is answered; anything else is the next message. Attachments always go as a message.
    if files.isEmpty && s.state == .waiting && !s.isApproval && !s.isT3 { try await act(s.id, "answer", ["text": text]) }
    else if files.isEmpty { try await act(s.id, "send", ["text": text]) }
    else { try await act(s.id, "send", ["text": text, "files": files.map(\.json)]) }
  }
  func decide(_ s: Session, allow: Bool) async throws { try await act(s.id, "answer", ["choice": allow ? "once" : "deny"]) }
  func close(_ s: Session) async throws { try await act(s.id, "close") }
  func stop(_ s: Session) async throws { try await act(s.id, "stop") }
}
