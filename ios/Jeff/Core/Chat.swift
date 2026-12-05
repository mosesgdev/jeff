// Talking to Jeff from the home screen: one Hermes session without a Bereich (Jeff's own list), like the
// "Jeff" page on the Mac. The first message starts it, the next ones continue it, "Neu" starts over.
// Private: nothing of it goes to Buzz.
import Foundation
import Observation

struct ChatLine: Identifiable, Hashable, Sendable {
  enum Role: String, Sendable { case me, jeff }
  let id: String
  let role: Role
  let text: String
}

@MainActor @Observable
final class Chat {
  private(set) var sessionId: String? = UserDefaults.standard.string(forKey: "jeffChat")
  var lines: [ChatLine] = []
  var error: String?
  var sending = false

  func open(_ id: String?) {
    sessionId = id
    UserDefaults.standard.set(id, forKey: "jeffChat")
    lines = []
    error = nil
    if id != nil { Task { await reload() } }
  }

  func reload() async {
    guard let id = sessionId else { lines = []; return }
    do {
      let stored = try await Chat.messages(id) ?? []
      // Keep what Alex just sent until Hermes has it stored.
      let pending = lines.filter { p in p.id.hasPrefix("pending:") && !stored.contains(where: { $0.role == .me && $0.text == p.text }) }
      lines = stored + pending
    } catch {
      if (error as? APIError)?.message == "unknown session" { open(nil) }
    }
  }

  /// A session's turns (Hermes); nil when the harness has no transcript for the phone yet (T3).
  static func messages(_ id: String) async throws -> [ChatLine]? {
    struct M: Decodable { let role: String; let text: String }
    struct R: Decodable { let messages: [M]? }
    let r = try await API.get("/api/sessions/\(API.esc(id))/messages", as: R.self)
    return r.messages?.enumerated().map { ChatLine(id: "\(id)#\($0.offset)", role: $0.element.role == "user" ? .me : .jeff, text: $0.element.text) }
  }

  func send(_ text: String, store: Store) async {
    let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !t.isEmpty else { return }
    sending = true; error = nil
    lines.append(ChatLine(id: "pending:\(UUID().uuidString)", role: .me, text: t))
    do {
      if let id = sessionId, let s = store.sessions.first(where: { $0.id == id }) {
        try await store.send(s, t)
      } else {
        let data = try await API.post("/api/sessions/start", ["area": NSNull(), "title": String(t.prefix(60)), "prompt": t])
        let s = try JSONDecoder().decode(Session.self, from: data)
        store.upsert(s)
        sessionId = s.id
        UserDefaults.standard.set(s.id, forKey: "jeffChat")
      }
    } catch {
      self.error = error.localizedDescription
    }
    sending = false
  }
}
