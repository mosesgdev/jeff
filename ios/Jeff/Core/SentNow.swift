// What Alex just sent and Hermes (or T3) has not stored yet: one rule for every chat (Sessions, Jeff's chat, side
// questions, T3). Hermes stores a message seconds later, or minutes later when a turn is still running (it waits in
// the queue), so a history read in between lacks it. Nothing here ends by time: a sent message only leaves the chat
// when its stored twin takes its place, or when sending failed. Web twin: web/src/lib/sentNow.ts.
import Foundation
import Observation

struct Sent: Sendable {
  let line: ChatLine
  /// When it was sent (ms).
  let at: Double
  /// Alex's stored messages at that moment; nil = the chat had not been read yet.
  var users: Int? = nil
  /// It answers a waiting question: stored as that question's answer, perhaps in other words.
  var answer = false
  /// The session was at rest: what Jeff says after `at` answers this message.
  var idle = false
  /// Its stored twin has been read: from then on the history alone decides whether it shows.
  var stored = false
}

enum SentNow {
  /// Clocks of phone and server, for a chat that was not read before sending.
  static let skew = 30_000.0
  /// With a known count the time only rules out what is clearly older (sent on the Mac since the last read).
  static let older = 300_000.0

  /// A text's paragraphs, white space evened out.
  static func paragraphs(_ s: String) -> [String] {
    var out = [""]
    for l in s.components(separatedBy: "\n") {
      let w = l.split(whereSeparator: \.isWhitespace).joined(separator: " ")
      if w.isEmpty { out.append("") } else { out[out.count - 1] += (out[out.count - 1].isEmpty ? "" : " ") + w }
    }
    return out.filter { !$0.isEmpty }
  }

  /// For each sent message the row of its stored twin. A row serves one message; one that holds several (Hermes joins
  /// what waits in its queue with blank lines) serves each part once.
  static func twins(_ rows: [ChatLine], _ sent: [Sent]) -> [Int?] {
    let mine = rows.indices.filter { rows[$0].role == .me }
    // Paragraphs still free in each row; nil = the row is taken as a whole.
    var free: [Int: [String]?] = [:]
    for i in mine { free[i] = .some(paragraphs(rows[i].text)) }
    return sent.map { s in
      let known = s.users.map { $0 <= mine.count } ?? false
      let from = known ? s.users! : 0
      let want = paragraphs(s.line.text)
      for (n, i) in mine.enumerated() where n >= from {
        let row = rows[i]
        guard let left = free[i] ?? nil else { continue }
        if let at = row.at, at < s.at - (known ? older : skew) { continue }
        // Without a count and without times only the end of the chat can be it.
        if !known, row.at == nil, n < mine.count - 3 { continue }
        if s.answer && row.answer { free[i] = .some(nil); return i }
        if want.isEmpty {
          if left.isEmpty, !row.images.isEmpty || !row.files.isEmpty { free[i] = .some(nil); return i }
          continue
        }
        guard left.count >= want.count, let k = (0...(left.count - want.count)).first(where: { Array(left[$0..<($0 + want.count)]) == want }) else { continue }
        let rest = Array(left[..<k] + left[(k + want.count)...])
        free[i] = .some(rest.isEmpty ? nil : rest)
        return i
      }
      return nil
    }
  }

  /// The chat as Alex sees it: the history, with what he sent and it lacks. A stored message keeps the look and the
  /// identity of the bubble it replaces (its own picture, no reload, no jump).
  static func show(_ stored: [ChatLine]?, _ sent: [Sent]) -> [ChatLine] {
    guard !sent.isEmpty else { return stored ?? [] }
    var rows = stored ?? []
    let twin = twins(rows, sent)
    for (s, i) in zip(sent, twin) {
      guard let i, !rows[i].id.hasPrefix(ChatLine.pendingPrefix) else { continue }
      rows[i] = rows[i].taking(s.line)
    }
    var at: [Int: [ChatLine]] = [:]
    for (k, s) in sent.enumerated() where twin[k] == nil && !s.stored {
      // Before the next one that is stored already; before the answer to it; else at the end.
      let next = twin[(k + 1)...].compactMap { $0 }.min()
      let reply = s.idle ? rows.firstIndex { $0.role == .jeff && ($0.at ?? 0) > s.at } : nil
      at[min(next ?? rows.count, reply ?? rows.count), default: []].append(s.line)
    }
    guard !at.isEmpty else { return rows }
    return (0...rows.count).flatMap { i in (at[i] ?? []) + (i < rows.count ? [rows[i]] : []) }
  }

  /// Seconds until the history is read again while a message is missing.
  static func pause(_ age: Double) -> Double { age < 30_000 ? 2 : age < 300_000 ? 5 : 20 }
}

extension ChatLine {
  static let pendingPrefix = "pending:"
  /// This stored line in the place of the bubble Alex already sees.
  func taking(_ p: ChatLine) -> ChatLine {
    var l = ChatLine(id: p.id, role: role, text: text, cmd: cmd, bad: bad, images: images, local: [], files: files, at: at, answer: answer)
    // As many pictures as he sent: his own stay on screen (a tap opens the stored ones).
    if !p.local.isEmpty, p.local.count == images.count { l.local = p.local }
    return l
  }
}

extension Store {
  /// Alex sent this: it shows from now on. Its id, for `unsent`.
  @discardableResult
  func sentNow(_ s: Session, _ line: ChatLine, now: Double = Date().timeIntervalSince1970 * 1000) -> String {
    note(s.id, Sent(line: line, at: now, users: storedUsers[s.id], answer: s.state == .waiting && !s.isApproval && !s.isT3, idle: s.state != .running && s.state != .waiting))
    return line.id
  }
  /// A session just started with this message: nothing of his was stored before it.
  func started(_ id: String, _ line: ChatLine, at: Double) { note(id, Sent(line: line, at: at, idle: true)) }
  private func note(_ id: String, _ s: Sent) { sent[id, default: []].append(s) }
  /// Sending failed: the bubble goes (its words go back into the composer).
  func unsent(_ id: String, _ line: String) {
    sent[id]?.removeAll { $0.line.id == line }
    if sent[id]?.isEmpty == true { sent[id] = nil }
  }

  /// The session's transcript with what he just sent; `stored` nil = not read yet.
  func shown(_ id: String, _ stored: [ChatLine]?) -> [ChatLine] { SentNow.show(stored, sent[id] ?? []) }
  /// The oldest message the stored history still lacks.
  func missing(_ id: String) -> Sent? { sent[id]?.first { !$0.stored } }

  /// A history read came in: whose twin is in it is stored from now on. `fresh`: the first read of a page just
  /// opened; what was stored before is the history's alone.
  func settle(_ id: String, _ stored: [ChatLine], fresh: Bool = false) {
    storedUsers[id] = stored.count { $0.role == .me }
    guard var list = sent[id] else { return }
    if fresh { list.removeAll(where: \.stored) }
    for (k, i) in SentNow.twins(stored, list).enumerated() where i != nil { list[k].stored = true }
    sent[id] = list.isEmpty ? nil : list
  }
}

/// One open transcript: its stored turns, read in order, and read again while something he sent is missing.
@MainActor @Observable final class History {
  private(set) var id: String?
  private(set) var stored: [ChatLine]?
  @ObservationIgnored private var asked = 0
  @ObservationIgnored private var taken = 0

  func open(_ id: String?) { self.id = id; stored = nil; asked += 1; taken = asked }

  /// Reads the history. An answer that a newer read has overtaken is dropped. `quiet`: a read that only looks for the
  /// missing message changes nothing on the page until it is there (Alex may be reading further up).
  func read(_ store: Store, quiet: Bool = false) async throws {
    guard let id else { return }
    asked += 1
    let n = asked
    guard let got = try await Chat.messages(id), n > taken, self.id == id else { return }
    if quiet {
      let list = store.sent[id] ?? []
      let new = zip(list, SentNow.twins(got, list)).contains { !$0.stored && $1 != nil }
      guard new else { return }
    }
    let first = stored == nil
    taken = n
    stored = got
    store.settle(id, got, fresh: first)
  }

  /// Until every sent message is stored. Runs in the page's `.task`, so it ends with the page.
  func follow(_ id: String?, _ store: Store) async {
    guard let id else { return }
    if self.id != id { open(id) }
    while self.id == id, let s = store.missing(id) {
      try? await Task.sleep(for: .seconds(SentNow.pause(Date().timeIntervalSince1970 * 1000 - s.at)))
      if Task.isCancelled { return }
      if store.missing(id) != nil { try? await read(store, quiet: true) }
    }
  }
}
