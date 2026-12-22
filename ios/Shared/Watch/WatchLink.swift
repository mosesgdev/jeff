// What the Apple Watch and the iPhone say to each other (WatchConnectivity). Compiled into the iPhone app, the
// watch app and the tests. The watch never talks to Jeff's server: it asks the iPhone, and the iPhone takes only
// these typed requests (no free paths) and makes the matching /api/* call (Core/WatchBridge.swift). Watch apps
// may not use WebSockets or WebRTC (Apple TN3135) and have no Tailscale, so this is the only way in.
import Foundation

/// One session that waits for Alex, as the watch shows it (the iPhone's rule: HomeStatus "braucht dich").
struct WatchItem: Codable, Hashable, Identifiable, Sendable {
  enum Kind: String, Codable, Sendable { case freigabe, frage, wartet }
  struct Option: Codable, Hashable, Sendable {
    let label: String
    /// What goes to the session (the option's reply, else its label: web Session.tsx).
    let reply: String
  }
  /// The session's id.
  let id: String
  let title: String
  let kind: Kind
  /// Freigabe: the approval's full text, nil when the server does not have it in full (then the watch offers
  /// no "Freigeben", only "Auf dem iPhone öffnen"). Frage: the question. Braucht dich: Jeff's last words.
  let text: String?
  /// Answer options (a question with choices); empty: answer by dictation.
  let options: [Option]
  /// When the session entered this state: a decision goes through only while it is still the same one.
  let stamp: Double

  /// The status word (the iPhone's HomeKind words).
  var word: String {
    switch kind { case .freigabe: "Freigabe"; case .frage: "Frage"; case .wartet: "Braucht dich" }
  }
  /// "Freigeben" only with the whole text on screen above it.
  var canApprove: Bool { kind == .freigabe && !(text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
}

struct WatchSnapshot: Codable, Equatable, Sendable {
  let items: [WatchItem]
  /// When the iPhone read it from the server (ms).
  let at: Double

  /// The list's head: "Nichts offen", "1 braucht dich", "3 brauchen dich".
  static func headline(_ n: Int) -> String { n == 0 ? "Nichts offen" : n == 1 ? "1 braucht dich" : "\(n) brauchen dich" }
}

/// The only things the watch may ask of the iPhone.
enum WatchRequest: Codable, Equatable, Sendable {
  /// What waits for Alex now.
  case snapshot
  /// Freigeben / Ablehnen an approval. `id` is the same for the same tap on the same state (WatchSend.key):
  /// the iPhone runs it once, however often it arrives.
  case decide(id: String, session: String, stamp: Double, allow: Bool)
  /// An answer (an option or dictated text) to a waiting session.
  case reply(id: String, session: String, stamp: Double, text: String)
  /// A recording for "Jeff fragen", in parts (a message is small); the last part transcribes it.
  case audio(id: String, part: Int, of: Int, data: Data)
  /// Alex's words to Jeff (his chat session on the iPhone).
  case ask(id: String, text: String)
  /// Whether Jeff has answered in that session since `since` (ms).
  case askStatus(session: String, since: Double)
  /// An action taken on a notice on the watch (the iPhone's categories JEFF_REPLY / JEFF_APPROVAL).
  case notice(id: String, session: String, action: String, text: String, via: String?)

  /// Changes something on the server: never sent again by itself after an unclear outcome.
  var writes: Bool {
    switch self { case .snapshot, .askStatus, .audio: false; default: true }
  }
}

enum WatchReply: Codable, Equatable, Sendable {
  case snapshot(WatchSnapshot)
  /// The server confirmed it.
  case ok
  /// A recording part arrived; send the next.
  case part
  /// The transcript.
  case text(String)
  /// Sent to Jeff; ask for the answer in this session from `since` on.
  case asked(session: String, since: Double)
  /// Jeff is still at it.
  case pending
  case answer(String)
  /// The session moved on meanwhile (answered elsewhere, new question): nothing was sent.
  case changed
  /// Not done; safe to try again.
  case failed(String)
  /// It may have gone through (a timeout): never repeated by itself.
  case unclear(String)
}

/// The wire format: JSON with a version, as `sendMessageData` payloads.
enum WatchWire {
  static let version = 1
  private struct Envelope<T: Codable>: Codable { let v: Int; let body: T }

  static func encode(_ r: WatchRequest) -> Data { (try? JSONEncoder().encode(Envelope(v: version, body: r))) ?? Data() }
  static func encode(_ r: WatchReply) -> Data { (try? JSONEncoder().encode(Envelope(v: version, body: r))) ?? Data() }
  /// nil: not one of the known requests (or another version): refused.
  static func request(_ d: Data) -> WatchRequest? {
    guard let e = try? JSONDecoder().decode(Envelope<WatchRequest>.self, from: d), e.v == version else { return nil }
    return e.body
  }
  static func reply(_ d: Data) -> WatchReply? {
    guard let e = try? JSONDecoder().decode(Envelope<WatchReply>.self, from: d), e.v == version else { return nil }
    return e.body
  }

  /// A message stays well under WatchConnectivity's size limit; a recording goes in parts of this size.
  static let partSize = 40_000
  static func parts(_ d: Data) -> [Data] {
    guard !d.isEmpty else { return [] }
    return stride(from: 0, to: d.count, by: partSize).map { d.subdata(in: $0..<min($0 + partSize, d.count)) }
  }

  /// The complication's state as `transferCurrentComplicationUserInfo` / application context carries it.
  static func face(_ need: Bool, at: Double) -> [String: Any] { ["need": need, "at": at] }
  static func face(_ info: [String: Any]) -> (need: Bool, at: Double)? {
    guard let n = info["need"] as? Bool else { return nil }
    return (n, info["at"] as? Double ?? 0)
  }
}

/// One decision per tap, sent once. The request id comes from what was decided (session, its state, the choice),
/// so the same tap twice, or a manual retry, is the same request and the iPhone runs it only once.
struct WatchSend: Equatable, Sendable {
  enum State: Equatable, Sendable {
    case idle, sending
    case done(String)
    /// Not done: the same request may be tried again by hand.
    case failed(String)
    /// Maybe done: no retry, only reloading shows what happened.
    case unclear(String)
  }
  private(set) var state: State = .idle

  static func key(session: String, stamp: Double, what: String) -> String {
    "\(session)|\(Int64(stamp))|\(what)"
  }
  /// A stable short hash for a reply's text (FNV-1a), part of its key.
  static func hash(_ s: String) -> String {
    var h: UInt64 = 0xcbf29ce484222325
    for b in s.utf8 { h = (h ^ UInt64(b)) &* 0x100000001b3 }
    return String(h, radix: 36)
  }

  /// Whether a tap may send now: only from rest or after a clear failure. A second tap while one is out, after
  /// success or after an unclear outcome does nothing.
  mutating func begin() -> Bool {
    switch state {
    case .idle, .failed: state = .sending; return true
    default: return false
    }
  }
  mutating func finish(_ r: WatchReply, done: String) {
    switch r {
    case .ok: state = .done(done)
    case .changed: state = .done("Hat sich schon erledigt.")
    case .failed(let m): state = .failed(m)
    case .unclear(let m): state = .unclear(m)
    default: state = .unclear("Unerwartete Antwort vom iPhone.")
    }
  }
  var busy: Bool { state == .sending }
}
