// The folded line over a finished answer (DESIGN.md "Zwischenstände"; web/src/lib/turnSum.ts is the twin): how long the
// agent worked and how often it said where it stands ("2:40 gearbeitet · 5 Zwischenstände"). Zwischenstände are its own
// texts between the steps. No time is invented: a turn whose start is not known says only "Gearbeitet".
import Foundation

/// One turn of the agent, as items in order (T3's own, or a Hermes answer's from server/sessions/turns.ts).
struct AgentRun: Identifiable, Hashable, Sendable {
  let id: String
  var items: [T3Item]
  /// Seconds it worked; nil = its start is not known.
  var took: Double? = nil
  /// T3 sends only a long thread's last items: the turn's beginning is not loaded.
  var cut = false
  /// Its words, for copying and quoting.
  var words: String { items.compactMap { $0.kind == "assistant" ? $0.text : nil }.filter { !$0.isEmpty }.joined(separator: "\n\n") }
}

struct TurnParts {
  /// Every step and what was said between them; `answer`: the text after the last step.
  var way: [T3Item] = [], answer: [T3Item] = [], updates: [T3Item] = [], steps: [T3Item] = []
  var failed: Bool { steps.contains(where: \.failed) }
}

enum TurnSum {
  static func split(_ items: [T3Item], live: Bool = false) -> TurnParts {
    let parts = items.filter { $0.kind != "assistant" || !($0.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    let cut = (parts.lastIndex { $0.kind != "assistant" } ?? -1) + 1
    var p = TurnParts()
    p.way = Array(parts[..<cut])
    p.answer = Array(parts[cut...])
    p.updates = p.way.filter { $0.kind == "assistant" }
    p.steps = p.way.filter { $0.kind != "assistant" }
    // A turn that ended on a step (a question, an interruption) still shows its last words, and only there.
    if !live, p.answer.isEmpty, let last = p.updates.popLast() { p.answer = [last] }
    return p
  }

  /// "40 s", "2:40", "1 h 05 min".
  static func workDur(_ s: Double) -> String {
    let n = max(1, Int(s.rounded()))
    if n < 60 { return "\(n) s" }
    if n < 3600 { return "\(n / 60):" + String(format: "%02d", n % 60) }
    let min = Int((Double(n) / 60).rounded())
    return "\(min / 60) h " + String(format: "%02d", min % 60) + " min"
  }

  static func summary(took: Double?, updates n: Int, cut: Bool = false) -> String {
    let time = took.map { $0 >= 1 && !cut } == true ? "\(workDur(took!)) gearbeitet" : "Gearbeitet"
    if n == 0 { return time }
    let many = n == 1 ? "1 Zwischenstand" : "\(n) Zwischenstände"
    return "\(time) · " + (cut ? (n == 1 ? "letzter Zwischenstand" : "letzte \(many)") : many)
  }

  /// What it did, one level down: "12 Tools · nachgedacht".
  static func stepsLabel(_ steps: [T3Item]) -> String {
    let tools = steps.filter { $0.kind == "tool" || $0.kind == "subagent" }.count
    let thought = steps.contains { $0.kind == "thinking" }
    if tools == 0 { return thought ? "Nachgedacht" : "Freigabe" }
    return "\(tools) \(tools == 1 ? "Tool" : "Tools")" + (thought ? " · nachgedacht" : "")
  }

  /// The first sentence as plain text (Markdown marks gone). Ordinals, times, versions and common abbreviations do not end it.
  static func firstSentence(_ md: String) -> String {
    func sub(_ s: String, _ re: String, _ with: String) -> String { s.replacingOccurrences(of: re, with: with, options: .regularExpression) }
    let open = sub(md, "```[\\s\\S]*?(```|$)", " ")
    // Paragraphs, and list items each for themselves.
    let blocks = sub(open, "\\n\\s*\\n|\\n(?=\\s*(?:[-*+]|\\d+[.)])\\s)", "\u{1}").components(separatedBy: "\u{1}")
    let line = blocks.lazy.map { b in
      var x = sub(b, "^\\s*(?:#{1,6}|>|[-*+]|\\d+[.)])\\s+", "")
      x = sub(x, "!?\\[([^\\]]*)\\]\\([^)]*\\)", "$1")
      x = sub(x, "(\\*\\*|__|`|~~)", "")
      return sub(x, "\\s+", " ").trimmingCharacters(in: .whitespaces)
    }.first { !$0.isEmpty } ?? ""
    var from = line.startIndex
    while let r = line.range(of: "[.!?…](?=\\s+[\"„»(]?[A-ZÄÖÜ0-9])", options: .regularExpression, range: from..<line.endIndex) {
      let head = String(line[..<r.upperBound])
      let short = line[r] == "." && head.range(of: "(?:\\b\\d{1,2}|\\b(?:z\\. ?B|d\\. ?h|u\\. ?a|bzw|ca|Nr|usw|vgl|Dr|e\\.g|i\\.e|inkl|ggf|evtl|z|d|u))\\.$", options: [.regularExpression, .caseInsensitive]) != nil
      if !short { return head }
      from = r.upperBound
    }
    return line
  }

  // ---- T3's items as turns (web/src/lib/t3.ts toMsgs) -------------------------------------------

  enum Row: Identifiable, Hashable {
    case me(T3Item)
    case note(String, String, Bool)
    case run(AgentRun)
    var id: String {
      switch self {
      case .me(let i): i.id
      case .note(let id, _, _): id
      case .run(let r): r.id
      }
    }
  }

  /// A break this long after the agent's own words is waiting (T3 parked the turn until something woke it), not work.
  private static let idle = 120_000.0

  static func rows(_ items: [T3Item]) -> [Row] {
    var out: [Row] = []
    var cur: AgentRun?
    var from: Double?
    var said = false
    func close() { if let c = cur { out.append(.run(c)); cur = nil } }
    func open(_ at: Double?) { close(); from = (at ?? 0) > 0 ? at : nil; said = false }
    func add(_ it: T3Item) {
      if cur == nil { cur = AgentRun(id: "run:\(it.id)", items: [], took: from == nil ? nil : 0, cut: from == nil) }
      if let t = cur!.took, let f = from, let at = it.at, at > f {
        if !(said && at - f > idle) { cur!.took = t + (at - f) / 1000 }
        from = at
      }
      said = it.kind == "assistant"
      cur!.items.append(it)
    }
    for it in items {
      switch it.kind {
      case "user": open(it.at); out.append(.me(it))
      case "notice": open(it.at); out.append(.note(it.id, it.text ?? "", it.level == "error"))
      case "assistant": if !(it.text ?? "").isEmpty { add(it) }
      case "thinking", "subagent": add(it)
      case "tool": if !it.isQuestionTool { add(it) }
      case "question":
        if it.status == "closed", let a = it.answers {
          open(it.at)
          for (q, ans) in a.sorted(by: { $0.key < $1.key }) { out.append(.note("\(it.id):\(q)", "Entschieden: \(ans) · \(q)", false)) }
        }
      case "approval":
        // T3 goes on in the same turn: a decided approval is one of its steps.
        if !it.pending { add(it) }
      default: break
      }
    }
    close()
    return out
  }
}
