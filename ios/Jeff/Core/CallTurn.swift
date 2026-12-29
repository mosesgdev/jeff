// When Alex's words go to Jeff in a GPT Live call: the twin of web/src/lib/callTurn.ts (same rules and times, the reasons
// stand there). A hand-off waits until he has really stopped, what he says right after it is an addition to the running
// task (`more`), and one answer is said once. Pure, on a clock of the caller's (ms); `tick` returns what is to be done.
import Foundation

struct CallTurn {
  struct HandOff: Equatable {
    let key: Int
    /// The delegation it answers (the last one, when several came for it); nil: the voice model made none.
    let id: String?
    let text: String
    /// Goes on where the last hand-off stopped.
    let more: Bool
  }
  enum Out: Equatable {
    case go(HandOff)
    /// A delegation without new words: nothing goes out. `working`: Jeff has them already.
    case same(String, working: Bool)
  }

  static let floor = 400.0, done = 500.0, open = 1200.0, dangling = 2500.0, cap = 20_000.0
  private static let empty = 1500.0, emptyIdle = 3000.0, more = 4000.0, noise = 4000.0

  private static let last: Set<String> = Set("und oder aber sondern denn weil dass ob wenn als also dann damit bevor nachdem sodass sowie bei mit von zum zur für in im am bis gegen ohne der den dem des ein eine einen einem einer eines mein meine meinen dein deine deinen ihre ich du er wir ähm äh öhm hm and or but because that if when with for to the a of so then".split(separator: " ").map(String.init))
  private static func trim(_ t: String) -> String { t.trimmingCharacters(in: .whitespacesAndNewlines) }
  private static func hit(_ t: String, _ pattern: String) -> Bool { t.range(of: pattern, options: .regularExpression) != nil }
  private static func ended(_ t: String) -> Bool { hit(t, #"[.?!…]["“”»)]*\s*$"#) }
  /// The words cannot be the end of a sentence.
  static func dangles(_ t: String) -> Bool {
    if ended(t) { return false }
    if hit(t, #"[,;:–-]\s*$"#) { return true }
    guard let r = t.range(of: #"\p{L}+(?=[^\p{L}\p{N}]*$)"#, options: .regularExpression) else { return false }
    return last.contains(t[r].lowercased())
  }
  /// How long Alex has to be quiet after these words.
  static func wait(_ t: String) -> Double { dangles(t) ? dangling : ended(t) ? done : open }
  private static func norm(_ t: String) -> String { t.lowercased().replacingOccurrences(of: #"[^\p{L}\p{N}]+"#, with: "", options: .regularExpression) }

  private var buf = ""
  private var wordAt = -Double.infinity, bufAt = 0.0, soundAt = -Double.infinity, micLast = -Double.infinity
  private var micSince: Double?
  private var hold: (id: String, at: Double)?
  private var before: (text: String, wordAt: Double)?
  private var replied = false
  private var n = 0
  private var running: [Int: Double] = [:]
  private var given: [(text: String, at: Double)] = []

  /// Jeff works on a hand-off, or one is about to go.
  var busy: Bool { hold != nil || !running.isEmpty }

  mutating func heard(_ delta: String, _ now: Double) {
    guard !delta.isEmpty else { return }
    if Self.trim(buf).isEmpty { bufAt = now; replied = false }
    buf += delta
    wordAt = now
  }

  /// The voice speaks: words before that were for it, unless it delegates them.
  mutating func spoke(_ now: Double) { if now > wordAt { replied = true } }

  /// true: a hand-off begins; false: the delegation belongs to one that has not gone out yet.
  mutating func delegated(_ id: String, _ now: Double) -> Bool {
    let fresh = hold == nil
    hold = (id, hold?.at ?? now)
    return fresh
  }

  mutating func tick(_ now: Double, mic: Bool = false) -> Out? {
    if mic {
      if micSince == nil { micSince = now }
      micLast = now
      // Louder for long without a word: the room, not Alex.
      if now - max(micSince!, wordAt) < Self.noise { soundAt = now }
    } else if now - micLast > 600 { micSince = nil }
    let text = Self.trim(buf)
    let quiet = now - max(wordAt, soundAt)
    if let h = hold {
      let held = now - h.at
      if text.isEmpty {
        guard held >= (running.isEmpty ? Self.emptyIdle : Self.empty) else { return nil }
        hold = nil
        return .same(h.id, working: !running.isEmpty)
      }
      return (held >= Self.floor && quiet >= Self.wait(text)) || held >= Self.cap ? go(h.id, now) : nil
    }
    return !text.isEmpty && !running.isEmpty && !replied && goesOn(text) && quiet >= Self.dangling ? go(nil, now) : nil
  }

  /// The answer to a hand-off came: whether the voice still has to say it.
  mutating func answered(_ key: Int, _ text: String, _ now: Double) -> Bool {
    let at = running.removeValue(forKey: key) ?? now
    let t = Self.norm(text)
    // Given since this one went out: the two ran as one.
    if given.contains(where: { $0.at >= at && (t.isEmpty || $0.text.contains(t)) }) { return false }
    given = Array((given + [(t, now)]).suffix(10))
    return true
  }

  /// Alex hung up (or the line broke): a finished order still goes, half a sentence never does.
  mutating func close(_ now: Double) -> Out? {
    let text = Self.trim(buf)
    defer { hold = nil; buf = "" }
    guard let h = hold, !text.isEmpty, !Self.dangles(text), Self.ended(text) || now - max(wordAt, soundAt) >= Self.done else { return nil }
    return go(h.id, now)
  }

  private func goesOn(_ text: String) -> Bool {
    guard let before else { return false }
    if Self.hit(text, #"^[,;.…)]"#) { return true }
    return bufAt - before.wordAt < Self.more && (Self.hit(text, #"^\p{Ll}"#) || !Self.ended(before.text))
  }

  private mutating func go(_ id: String?, _ now: Double) -> Out {
    let text = Self.trim(buf)
    let more = !running.isEmpty && goesOn(text)
    before = (text, wordAt)
    buf = ""
    hold = nil
    n += 1
    running[n] = now
    let bare = text.replacingOccurrences(of: #"^[,;.…)\s]+"#, with: "", options: .regularExpression)
    return .go(HandOff(key: n, id: id, text: bare.isEmpty ? text : bare, more: more))
  }

  /// What the voice gets instead of Jeff's answer: silent, except `again`, which it says.
  static let working = "Daran arbeitet Jeff schon, seine Antwort kommt noch."
  static let sameAnswer = "Dazu gibt es keine eigene Antwort: Was Jeff eben gemeldet hat, gilt auch dafür. Wiederhole es nicht."
  static let again = "Dazu sind bei mir keine neuen Worte angekommen. Sag es bitte noch einmal."
}

/// Alex speaks on while Jeff works: his words go into the running turn (server/voice/add.ts). As the next message they
/// would wait behind it, a half sentence nobody understands.
enum CallAdd {
  typealias Post = @MainActor (String, [String: any Sendable]) async throws -> Data
  static func body(_ s: Session, _ text: String, _ files: [Upload]) -> [String: any Sendable] {
    var b: [String: any Sendable] = ["session": s.id, "text": text]
    if !files.isEmpty { b["files"] = files.map(\.json) }
    return b
  }
  /// true: Jeff has it. false: nothing took it, so it goes as the next message. Throws when nobody knows (never sent twice).
  static func took(_ reply: Result<Data, Error>) throws -> Bool {
    struct R: Decodable { let status: String }
    let unknown = APIError(message: "Es ist unklar, ob der Nachtrag bei Jeff angekommen ist.", unclear: true)
    switch reply {
    case .success(let d):
      switch (try? JSONDecoder().decode(R.self, from: d))?.status {
      case "steered": return true
      case "idle": return false
      default: throw unknown
      }
    case .failure(let e):
      if (e as? APIError)?.unclear == true || e is CancellationError { throw unknown }
      return false
    }
  }
  static func fits(_ s: Session) -> Bool { s.state == .running && !s.isT3 }
  @MainActor static func send(_ s: Session, _ text: String, _ files: [Upload], post: Post = { try await API.post($0, $1) }) async throws -> Bool {
    guard fits(s) else { return false }
    let r: Result<Data, Error>
    do { r = .success(try await post("/api/voice/add", body(s, text, files))) } catch { r = .failure(error) }
    return try took(r)
  }
}

/// One hand-over after the other, in the order he spoke: the second never overtakes the first or starts a session of its own.
@MainActor final class InOrder {
  private var last: Task<Void, Never>?
  func run<T: Sendable>(_ f: @escaping @MainActor () async throws -> T) async throws -> T {
    let before = last
    let t = Task { @MainActor in
      await before?.value
      return try await f()
    }
    last = Task { _ = try? await t.value }
    return try await t.value
  }
}
