// One store for the app: config, sessions (live), the mail Eingang and what Alex already did with it.
import Foundation
import Observation

@MainActor @Observable
final class Store {
  var config: AppConfig?
  var sessions: [Session] = []
  var mail: [MailThread] = []
  var marks: EingangState?
  var online = false
  /// Bumped on every new or changed Buzz message (live), so open Buzz pages reload.
  var buzzTick = 0
  var error: String?
  private var liveTask: Task<Void, Never>?

  func area(_ id: String?) -> Area? { config?.areas.first { $0.id == id } }

  /// Everything that needs Alex: sessions first (they block work), then people, oldest waiting first.
  var braucht: [Session] { sessions.filter(\.needsYou).sorted { $0.updatedAt > $1.updatedAt } }
  var mailWaiting: [MailThread] { mail.filter { !(marks?.hidden($0.key) ?? false) }.sorted { $0.last_at < $1.last_at } }
  var count: Int { braucht.count + mailWaiting.count }

  func start() {
    guard liveTask == nil else { return }
    Task { await refresh() }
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
    let (cc, ss, mm, kk) = await (c, s, m, k)
    if let cc { config = cc }
    if let ss { sessions = ss.sessions }
    if let mm { mail = mm.items }
    if let kk { marks = kk }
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
    case "mail.changed": mail = (try? await API.get("/api/mail/eingang", as: MailEingang.self))?.items ?? mail
    case "eingang.changed": marks = (try? await API.get("/api/eingang/state", as: EingangState.self)) ?? marks
    case "buzz.msg", "buzz.react", "buzz.read", "buzz.channels": buzzTick += 1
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
