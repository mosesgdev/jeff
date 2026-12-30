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
  /// When it was stored (ms), and whether it answered a question of Jeff's.
  var at: Double? = nil
  var answer = false
  /// Jeff's answer with everything he did on the way (server/sessions/turns.ts); empty = only its words are known.
  var items: [T3Item] = []
  var took: Double? = nil

  /// What Alex just sent, shown until Hermes has it stored.
  static func pending(_ text: String, _ files: [Upload]) -> ChatLine {
    ChatLine(id: "\(pendingPrefix)\(UUID().uuidString)", role: .me, text: text, local: files.filter(\.isImage).map(\.data), files: files.filter { !$0.isImage }.map { ChatFile(name: $0.name, size: $0.size) })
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
  /// Jeff's main chat (the app's one `Chat` in the environment) is remembered across launches; a conversation
  /// opened from a list or started with "Neue Session" under "Alle" is a chat of its own that never replaces it.
  let remember: Bool
  private(set) var sessionId: String?
  /// The stored turns (Core/SentNow.swift); what the page shows is `lines`.
  let history = History()
  /// The first message of a conversation whose session does not exist yet.
  private(set) var opener: ChatLine?
  var error: String?
  var sending = false

  func lines(_ store: Store) -> [ChatLine] {
    guard let id = sessionId else { return opener.map { [$0] } ?? [] }
    return store.shown(id, history.stored)
  }

  /// Where a dictation in this chat belongs (Core/Dictation.swift).
  var place: String { sessionId ?? Self.fresh }
  private static let fresh = "jeff:neu"

  static let key = "jeffChat"
  init(remember: Bool = true) {
    self.remember = remember
    sessionId = remember ? UserDefaults.standard.string(forKey: Self.key) : nil
    history.open(sessionId)
  }

  private func keep(_ id: String?) {
    sessionId = id
    history.open(id)
    if remember { UserDefaults.standard.set(id, forKey: Self.key) }
  }

  func open(_ id: String?, store: Store) {
    keep(id)
    opener = nil
    error = nil
    if id != nil { Task { await reload(store) } }
  }

  func reload(_ store: Store) async {
    do { try await history.read(store) } catch {
      if (error as? APIError)?.message == "unknown session" { open(nil, store: store) }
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
    struct M: Decodable { let role: String; let text: String; let images: [String]?; let files: [String]?; let fileInfo: [ChatFile]?; let cmd: String?; let bad: Bool?; let at: Double?; let answer: Bool?; let items: [T3Item]?; let took: Double? }
    struct R: Decodable { let messages: [M]? }
    let r = try await API.get("/api/sessions/\(API.esc(id))/messages?steps=1", as: R.self)
    let names = ChatNames.of(r.messages?.map { ($0.role == "assistant", $0.cmd ?? $0.text) } ?? [])
    return r.messages?.enumerated().map { i, m in
      ChatLine(id: "\(id)#\(names[i])", role: m.role == "user" ? .me : m.role == "note" ? .note : .jeff, text: m.text, cmd: m.cmd, bad: m.bad ?? false, images: m.images ?? [], files: m.fileInfo ?? (m.files ?? []).map { ChatFile(name: $0) }, at: m.at, answer: m.answer ?? false, items: ChatNames.steps(m.items ?? [], of: names[i]), took: m.took)
    }
  }

  func send(_ text: String, files: [Upload] = [], ghost: Bool = false, store: Store) async {
    let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !t.isEmpty || !files.isEmpty else { return }
    sending = true; error = nil
    // A slash command shows as its answer (a note from the server), not as a message of Alex's.
    let command = files.isEmpty && Slash.isCommand(t)
    let line = ChatLine.pending(t, files)
    do {
      if let id = sessionId, let s = store.sessions.first(where: { $0.id == id }) {
        try await store.send(s, t, files: files, line: line)
      } else {
        if !command { opener = line }
        // Without a Bereich: Jeff sorts it himself after the start (server/projects/triage.ts).
        // A Wegwerf-Chat (Views/Ghost.swift) is never sorted.
        var body: [String: any Sendable] = ["area": NSNull(), "title": Chat.title(t, files), "prompt": t, "files": files.map(\.json), "voice": Spoken.most(of: t)]
        if ghost { body["ghost"] = true } else { body["project"] = NewSessionComposer.auto }
        try await start(body, store)
      }
    } catch {
      opener = nil
      self.error = error.localizedDescription
    }
    if command { await reload(store) }
    sending = false
  }

  /// Makes this conversation's session; the opener shows until the history has it.
  private func start(_ body: [String: any Sendable], _ store: Store) async throws {
    let at = Date().timeIntervalSince1970 * 1000
    let s = try JSONDecoder().decode(Session.self, from: try await API.post("/api/sessions/start", body))
    store.upsert(s)
    if let opener { store.started(s.id, opener, at: at) }
    Dictation.shared.move(from: place, to: s.id)
    keep(s.id)
    opener = nil
  }

  /// GPT Live's still for a running session; none while a question waits (the words are its answer, which takes no picture).
  static func files(_ still: Upload?, for s: Session) -> [Upload] { s.state == .waiting ? [] : still.map { [$0] } ?? [] }

  /// GPT Live hands Alex's words to Jeff here (the same session as this chat) and waits for his answer:
  /// his last answer in full, his question, or the failure (web: waitAnswer in lib/sessions.ts).
  /// `more`: his last sentence goes on. While Jeff works the words reach him in that turn (CallAdd).
  func ask(_ text: String, still: Upload? = nil, more: Bool = false, store: Store) async throws -> String {
    let t0 = Date.now.timeIntervalSince1970 * 1000
    try await calls.run { try await self.hand(text, still: still, more: more, store: store) }
    guard let id = sessionId else { throw APIError(message: "Keine Session für Jeff.") }
    return try await Chat.answer(id, since: t0, store: store) { await self.reload(store) }
  }

  private func hand(_ text: String, still: Upload?, more: Bool, store: Store) async throws {
    // Spoken: the server counts it, and a session Alex mostly spoke shows up in Meetings (server/meetings/talk.ts).
    if let id = sessionId, let s = store.sessions.first(where: { $0.id == id }) {
      if try await CallAdd.send(s, text, more ? [] : Chat.files(still, for: s)) { return }
      try await store.send(s, text, files: Chat.files(still, for: s), voice: true)
    } else {
      // Starting the chat: the spoken words show at once (as a typed first message does in send).
      let files = still.map { [$0] } ?? []
      opener = .pending(text, files)
      do { try await start(["area": NSNull(), "title": "Gespräch mit Jeff", "titleSource": "derived", "prompt": text, "files": files.map(\.json), "voice": true, "call": true], store) }
      catch { opener = nil; throw error }
    }
  }
  @ObservationIgnored private let calls = InOrder()

  /// Waits for Jeff's turn after Alex spoke at `since` (ms): his last answer in full, his question, or the failure.
  static func answer(_ id: String, since t0: Double, store: Store, answered: () async -> Void = {}) async throws -> String {
    let end = Date.now.addingTimeInterval(15 * 60)
    while Date.now < end {
      try await Task.sleep(for: .milliseconds(800))
      guard let s = store.sessions.first(where: { $0.id == id }) else { continue }
      switch Chat.turn(s, since: t0) {
      case .pending: continue
      case .failed(let m): throw APIError(message: m)
      case .asks(let q): return q
      case .answered:
        await answered()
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

/// "Jeff anrufen" (Siri, Kurzbefehle, the Action button): the wish waits here until a window is in front, also on a cold
/// start (JeffApp.swift RootView takes it).
@MainActor @Observable final class CallOrder {
  static let shared = CallOrder()
  private(set) var wanted = false
  func call() { wanted = true }
  /// Once per wish, also with two iPad windows open.
  func take() -> Bool { defer { wanted = false }; return wanted }
}

extension StandSource {
  static func of(_ store: Store, since: Double? = nil, _ session: @escaping @MainActor () -> String?) -> StandSource {
    StandSource(session: session, sessions: { store.sessions }, online: { store.online }, since: since)
  }
}

extension GPTLive {
  /// A call in a new conversation of its own.
  func talk(_ target: NewTarget, _ store: Store) {
    let on = inCall ? nil : NewTalk.goesOn(target, brokeAt: brokeAt, store)
    let talk = on ?? NewTalk(target: target)
    let context = on == nil ? talk.context(store) : "Die Verbindung war abgerissen, dasselbe Gespräch mit Alex geht jetzt weiter. Was davor war, weiß Jeff. \(talk.context(store))"
    let since = on == nil ? nil : brokeAt
    #if DEBUG
    // Debug builds only, `JeffLiveDry YES`: the call's screen with made-up audio instead of a real GPT Live session;
    // the log says where the conversation would start.
    if UserDefaults.standard.bool(forKey: "JeffLiveDry") {
      print("[JeffLiveDry] \(inCall ? "läuft schon" : context) · area \(target.area ?? "-") project \(target.project ?? "-")")
      if !inCall { demo("listen-low") }
      return
    }
    #endif
    guard !inCall else { return }
    NewTalk.last = talk
    Task { await start(context: context, stand: .of(store, since: since) { talk.sessionId }) { text, still, more in try await talk.ask(text, still: still, more: more, store: store) } }
  }
}

/// "Neuer Voice Chat" (the plus menu): GPT Live in a new conversation of its own, in the chosen Bereich or project
/// (Jeff without a Bereich under "Alle"), never in Jeff's main chat (which stays remembered). The session is only
/// made with the first words handed to Jeff, so a call ended at once leaves nothing behind; afterwards it stands in
/// the lists like any other session (spoken: `voice`).
@MainActor final class NewTalk {
  let target: NewTarget
  /// The conversation of the last call.
  static var last: NewTalk?
  /// The last call from here if its line broke in the last 10 minutes: its session goes on, with its Unter-Sessions.
  static func goesOn(_ t: NewTarget, brokeAt: Double?, _ store: Store) -> NewTalk? {
    guard let last, let brokeAt, last.target == t, Date.now.timeIntervalSince1970 * 1000 - brokeAt < 10 * 60_000,
          let id = last.sessionId, let s = store.sessions.first(where: { $0.id == id }), s.archived != true, s.closedAt == nil else { return nil }
    return last
  }
  private(set) var sessionId: String?
  /// Starts the session on the server (replaced in tests).
  let start: @MainActor ([String: any Sendable]) async throws -> Session
  /// Sends a later turn (replaced in tests).
  let send: @MainActor (Session, String, [Upload], Store) async throws -> Void

  /// Into the running turn; false: it goes as the next message (replaced in tests).
  let add: @MainActor (Session, String, [Upload]) async throws -> Bool
  private let calls = InOrder()

  init(target: NewTarget,
       start: @escaping @MainActor ([String: any Sendable]) async throws -> Session = { body in
         try JSONDecoder().decode(Session.self, from: try await API.post("/api/sessions/start", body))
       },
       send: @escaping @MainActor (Session, String, [Upload], Store) async throws -> Void = { s, t, f, store in try await store.send(s, t, files: f, voice: true) },
       add: @escaping @MainActor (Session, String, [Upload]) async throws -> Bool = { s, t, f in try await CallAdd.send(s, t, f) }) {
    self.target = target; self.start = start; self.send = send; self.add = add
  }

  /// The start's body: the place, Alex's first words, spoken.
  static func body(_ text: String, _ t: NewTarget, still: Upload? = nil) -> [String: any Sendable] {
    var b: [String: any Sendable] = ["area": t.area.map { $0 as any Sendable } ?? NSNull(), "title": "Gespräch mit Jeff", "titleSource": "derived", "prompt": text, "voice": true, "call": true]
    if t.area != nil, let p = t.project { b["project"] = p }
    if let still { b["files"] = [still.json] }
    return b
  }

  /// What GPT Live is told is open (server/voice: "Gerade offen: …").
  func context(_ store: Store) -> String {
    guard let a = target.area else { return "Ein neues Gespräch mit Jeff, ohne Bereich" }
    let area = store.area(a)?.label ?? a
    if let p = store.project(a, target.project)?.name { return "Ein neues Gespräch im Projekt \(p) (Bereich \(area))" }
    return "Ein neues Gespräch im Bereich \(area)"
  }

  /// Hands Alex's words to Jeff (the first ones start the session) and waits for his answer.
  func ask(_ text: String, still: Upload? = nil, more: Bool = false, store: Store) async throws -> String {
    let t0 = Date.now.timeIntervalSince1970 * 1000
    try await hand(text, still: still, more: more, store: store)
    guard let id = sessionId else { throw APIError(message: "Keine Session für Jeff.") }
    return try await Chat.answer(id, since: t0, store: store)
  }

  /// The handing over alone (tests check where it goes).
  func hand(_ text: String, still: Upload? = nil, more: Bool = false, store: Store) async throws {
    try await calls.run { try await self.go(text, still: still, more: more, store: store) }
  }
  private func go(_ text: String, still: Upload?, more: Bool, store: Store) async throws {
    if let id = sessionId, let s = store.sessions.first(where: { $0.id == id }) {
      if CallAdd.fits(s), try await add(s, text, more ? [] : Chat.files(still, for: s)) { return }
      try await send(s, text, Chat.files(still, for: s), store)
    } else {
      let at = Date().timeIntervalSince1970 * 1000
      let s = try await start(Self.body(text, target, still: still))
      store.upsert(s)
      store.started(s.id, .pending(text, still.map { [$0] } ?? []), at: at)
      sessionId = s.id
    }
  }
}
