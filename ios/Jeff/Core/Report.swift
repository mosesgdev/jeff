// What the Jeff app sends into a parent session on its own (server/sessions/index.ts reportText and noteToParent,
// server/projects/coordinator.ts launch): a child's report, a child's note, a queued start that failed. In the chat
// they are one short line with the session's name and a tap there, not the raw block (Alex, 22 Dec).
// Web twin: web/src/lib/reports.ts.
import Foundation

struct Report: Equatable, Sendable {
  enum Kind: Sendable { case report, note, queue }
  let kind: Kind
  let title: String
  let id: String?
  let what: String

  static func parse(_ text: String) -> Report? {
    let t = text.drop { $0 == " " || $0 == "\n" }
    let heads: [(String, Kind)] = [("[Rückmeldung aus Unter-Session]", .report), ("[Hinweis aus Unter-Session]", .note), ("[Hinweis aus der Warteschlange]", .queue)]
    guard let (head, kind) = heads.first(where: { t.hasPrefix($0.0) }) else { return nil }
    let first = t.dropFirst(head.count).prefix { $0 != "\n" }
    guard let open = first.firstIndex(of: "„"), let close = first[open...].firstIndex(of: "“") else { return nil }
    let title = String(first[first.index(after: open)..<close])
    var rest = first[first.index(after: close)...].trimmingCharacters(in: .whitespaces)
    if rest.hasPrefix(":") { rest = String(rest.dropFirst()).trimmingCharacters(in: .whitespaces) }
    if rest.hasSuffix(".") { rest = String(rest.dropLast()) }
    var id: String? = nil
    if let r = t.range(of: "Session-Id: ") {
      let tail = t[r.upperBound...].prefix { !$0.isWhitespace }
      id = tail.hasSuffix(".") ? String(tail.dropLast()) : String(tail)
    }
    let what = kind == .queue ? "konnte nicht starten" : kind == .note ? rest : (rest.isEmpty ? "hat sich gemeldet" : rest)
    return Report(kind: kind, title: title, id: id, what: what)
  }
}
