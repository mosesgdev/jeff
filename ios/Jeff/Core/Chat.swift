// Talking to Jeff from the home screen: one Hermes session without a Bereich (Jeff's own list), like the
// "Jeff" page on the Mac. The first message starts it, the next ones continue it, "Neu" starts over.
// Private: nothing of it goes to Buzz.
import Foundation
import Observation

struct ChatLine: Identifiable, Hashable, Sendable {
  enum Role: String, Sendable { case me, jeff, note }
  let id: String
  let role: Role
  let text: String
  /// note: the slash command it answers (`/usage`), and whether it was refused or failed.
  var cmd: String? = nil
  var bad = false
  /// Pictures sent with the message: server paths (/api/media?…) once stored, local bytes while pending.
  var images: [String] = []
  var local: [Data] = []
  var files: [ChatFile] = []

  /// What Alex just sent, shown until Hermes has it stored.
  static func pending(_ text: String, _ files: [Upload]) -> ChatLine {
    ChatLine(id: "pending:\(UUID().uuidString)", role: .me, text: text, local: files.filter(\.isImage).map(\.data), files: files.filter { !$0.isImage }.map { ChatFile(name: $0.name, size: $0.size) })
  }
}

/// A file sent with a message (not a picture): its name, and once stored its link on mini1 and size.
struct ChatFile: Decodable, Hashable, Sendable {
  let name: String
  var url: String? = nil
  var size: Int? = nil

  /// "84 KB", "1,2 MB".
  var sizeLabel: String? {
    guard let size, size > 0 else { return nil }
    if size < 1_048_576 { return "\(max(1, size / 1024)) KB" }
    let mb = Double(size) / 1_048_576
    return (mb >= 10 ? String(format: "%.0f MB", mb) : String(format: "%.1f MB", mb)).replacingOccurrences(of: ".", with: ",")
  }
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

  /// A new session's title: the first words, or what was attached.
  static func title(_ t: String, _ files: [Upload]) -> String {
    if !t.isEmpty { return String(t.prefix(60)) }
    if files.allSatisfy(\.isImage) { return files.count == 1 ? "Foto" : "\(files.count) Fotos" }
    return files.first?.name ?? "Anhang"
  }

  /// A session's turns (Hermes); nil when the harness has no transcript for the phone yet (T3).
  static func messages(_ id: String) async throws -> [ChatLine]? {
    struct M: Decodable { let role: String; let text: String; let images: [String]?; let files: [String]?; let fileInfo: [ChatFile]?; let cmd: String?; let bad: Bool? }
    struct R: Decodable { let messages: [M]? }
    let r = try await API.get("/api/sessions/\(API.esc(id))/messages", as: R.self)
    return r.messages?.enumerated().map { i, m in
      ChatLine(id: "\(id)#\(i)", role: m.role == "user" ? .me : m.role == "note" ? .note : .jeff, text: m.text, cmd: m.cmd, bad: m.bad ?? false, images: m.images ?? [], files: m.fileInfo ?? (m.files ?? []).map { ChatFile(name: $0) })
    }
  }

  func send(_ text: String, files: [Upload] = [], store: Store) async {
    let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !t.isEmpty || !files.isEmpty else { return }
    sending = true; error = nil
    // A slash command shows as its answer (a note from the server), not as a message of Alex's.
    let command = files.isEmpty && Slash.isCommand(t)
    if !command { lines.append(.pending(t, files)) }
    do {
      if let id = sessionId, let s = store.sessions.first(where: { $0.id == id }) {
        try await store.send(s, t, files: files)
      } else {
        let data = try await API.post("/api/sessions/start", ["area": NSNull(), "title": Chat.title(t, files), "prompt": t, "files": files.map(\.json)])
        let s = try JSONDecoder().decode(Session.self, from: data)
        store.upsert(s)
        sessionId = s.id
        UserDefaults.standard.set(s.id, forKey: "jeffChat")
      }
    } catch {
      self.error = error.localizedDescription
    }
    if command { await reload() }
    sending = false
  }

  /// GPT Live hands Alex's words to Jeff here (the same session as this chat) and waits for his answer:
  /// his last answer in full, his question, or the failure (web: waitAnswer in lib/sessions.ts).
  func ask(_ text: String, store: Store) async throws -> String {
    let t0 = Date.now.timeIntervalSince1970 * 1000
    // Spoken: the server counts it, and a session Alex mostly spoke shows up in Meetings (server/meetings/talk.ts).
    if let id = sessionId, let s = store.sessions.first(where: { $0.id == id }) {
      try await store.send(s, text, voice: true)
    } else {
      // Starting the chat: the spoken words show at once (as a typed first message does in send).
      lines.append(.pending(text, []))
      let data = try await API.post("/api/sessions/start", ["area": NSNull(), "title": "Gespräch mit Jeff", "titleSource": "derived", "prompt": text, "voice": true])
      let s = try JSONDecoder().decode(Session.self, from: data)
      store.upsert(s)
      sessionId = s.id
      UserDefaults.standard.set(s.id, forKey: "jeffChat")
    }
    guard let id = sessionId else { throw APIError(message: "Keine Session für Jeff.") }
    let end = Date.now.addingTimeInterval(15 * 60)
    while Date.now < end {
      try await Task.sleep(for: .milliseconds(800))
      guard let s = store.sessions.first(where: { $0.id == id }) else { continue }
      switch Chat.turn(s, since: t0) {
      case .pending: continue
      case .failed(let m): throw APIError(message: m)
      case .asks(let q): return q
      case .answered:
        await reload()
        let full = try? await Chat.messages(id)?.last(where: { $0.role == .jeff })?.text
        return full ?? s.preview ?? "Jeff hat geantwortet."
      }
    }
    throw APIError(message: "Jeff braucht zu lange.")
  }

  /// Where Jeff's turn stands after Alex spoke at `since` (ms): GPT Live and "Jeff fragen" on the watch.
  enum Turn: Equatable { case pending, failed(String), asks(String), answered }
  nonisolated static func turn(_ s: Session, since: Double) -> Turn {
    guard (s.stateAt ?? s.updatedAt) >= since - 1500 else { return .pending }
    switch s.state {
    case .failed: return .failed(s.preview ?? "Die Session ist hängen geblieben.")
    case .waiting:
      let opts = s.ask?.options.map(\.label) ?? []
      return .asks("Jeff fragt: \(s.ask?.question ?? s.preview ?? "eine Rückfrage")" + (opts.isEmpty ? "" : " (Optionen: \(opts.joined(separator: ", ")))"))
    case .replied, .done: return .answered
    default: return .pending
    }
  }
}
