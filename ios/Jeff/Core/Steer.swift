// Steuern on the phone: Alex tells Jeff right in an Eingang card what to change about a draft (DESIGN.md
// "Steuern"). The pure part, mirrored from the web: the item's conversation with Jeff (web/src/ui/eingang/store.ts
// Fx), what Jeff's answer does (web/src/lib/steer.ts readSteer, undoFrom, when) and the draft's small HTML both
// ways (web/src/lib/richtext.ts toPlain, fromMarkdown). Change both together.
import SwiftUI

/// One line of the item's conversation with Jeff, shared with the Mac's Fokus.
struct FMsg: Decodable, Sendable {
  /// "u" (Alex) or "j" (Jeff).
  let r: String
  let t: String
  /// The change (index into `Fx.ch`) this answer made.
  let chg: Int?
  let err: Bool?
  /// ms
  let at: Double?
  let steer: Bool?
}

/// One change Fokus or a steer made to an item (undo restores `before`).
struct FChange: Decodable, Sendable {
  let label: String?
  let undone: Bool?
}

/// The item's conversation with Jeff. Lenient: a field the phone does not know or cannot read never breaks the
/// whole Eingang state.
struct Fx: Decodable, Sendable {
  var chat: String?
  var msgs: [FMsg] = []
  var ch: [FChange] = []
  var busy = false

  private enum K: String, CodingKey { case chat, msgs, ch, busy }
  private struct Lossy<V: Decodable>: Decodable {
    let v: V?
    init(from d: Decoder) throws { v = try? V(from: d) }
  }
  init(from d: Decoder) throws {
    guard let c = try? d.container(keyedBy: K.self) else { return }
    chat = try? c.decode(String.self, forKey: .chat)
    msgs = ((try? c.decode([Lossy<FMsg>].self, forKey: .msgs)) ?? []).compactMap(\.v)
    ch = ((try? c.decode([Lossy<FChange>].self, forKey: .ch)) ?? []).compactMap(\.v)
    busy = (try? c.decode(Bool.self, forKey: .busy)) ?? false
  }
}

enum Steer {
  static let placeholder = "Sag Jeff, was er ändern soll …"
  /// Older than this, a `busy` flag is a leftover (an app that went away mid-answer), not Jeff at work.
  static let staleBusy: Double = 4 * 60 * 1000

  /// Jeff's answer: a new draft between <entwurf> tags replaces the old one (only where there is one), the rest
  /// is his note; without a draft the whole answer is a comment and the draft stays.
  static func read(_ out: String, hasDraft: Bool) -> (draft: String?, note: String) {
    if hasDraft, let m = out.range(of: #"<entwurf>([\s\S]*?)</entwurf>"#, options: [.regularExpression, .caseInsensitive]) {
      let inner = out[m].replacingOccurrences(of: #"^<entwurf>|</entwurf>$"#, with: "", options: [.regularExpression, .caseInsensitive])
      var rest = out
      rest.removeSubrange(m)
      let note = rest.trimmingCharacters(in: .whitespacesAndNewlines)
      return (inner.trimmingCharacters(in: .whitespacesAndNewlines), note.isEmpty ? "Entwurf angepasst." : note)
    }
    let note = out.trimmingCharacters(in: .whitespacesAndNewlines)
    return (nil, note.isEmpty ? "Dazu habe ich nichts weiter." : note)
  }

  /// Undo change i and every later one on the item's raw state (text, ticket fields, option), marking them undone.
  static func undo(_ v: inout [String: Any], from i: Int) {
    var fx = v["fx"] as? [String: Any] ?? [:]
    var ch = fx["ch"] as? [[String: Any]] ?? []
    guard i >= 0, i < ch.count else { return }
    var rows = v["rows"] as? [String: Any] ?? [:]
    for k in stride(from: ch.count - 1, through: i, by: -1) {
      var c = ch[k]
      if c["undone"] as? Bool == true { continue }
      if let rs = c["rows"] as? [[Any]] {
        for r in rs where r.count >= 2 {
          guard let lab = r[0] as? String else { continue }
          if let before = r[1] as? String { rows[lab] = before } else { rows.removeValue(forKey: lab) }
        }
        v["rows"] = rows
      } else if let o = c["opt"] as? [Any], let first = o.first {
        v["opt"] = first
      } else if c.keys.contains("before") {
        if let b = c["before"] as? String { v["text"] = b } else { v.removeValue(forKey: "text") }
      }
      c["undone"] = true
      ch[k] = c
    }
    fx["ch"] = ch
    v["fx"] = fx
  }

  /// A comment's time: "jetzt" for the first minute, then minutes, then the clock.
  static func when(_ at: Double?, now: Double = Date().timeIntervalSince1970 * 1000) -> String {
    guard let at else { return "" }
    let s = (now - at) / 1000
    if s < 60 { return "jetzt" }
    if s < 3600 { return "vor \(Int(s / 60)) Min." }
    let f = DateFormatter()
    f.dateFormat = "HH:mm"
    return f.string(from: Date(timeIntervalSince1970: at / 1000))
  }
}

// MARK: - The draft's small HTML (b, i, s, code, a, ul/ol/li, p, div, br, span.rd-vtint)

enum RichText {
  private struct Run {
    var text: String
    var b = false, i = false, s = false, code = false, tint = false
    var link: Int?
  }

  private static let entities = ["amp": "&", "lt": "<", "gt": ">", "quot": "\"", "apos": "'", "nbsp": " ", "#39": "'"]

  static func decode(_ s: String) -> String {
    guard s.contains("&") else { return s }
    return replace(s, #"&(#x?[0-9a-fA-F]+|\w+);"#) { g in
      let e = g[1] ?? ""
      if e.hasPrefix("#") {
        let hex = e.dropFirst().first.map { $0 == "x" || $0 == "X" } ?? false
        let n = UInt32(hex ? String(e.dropFirst(2)) : String(e.dropFirst()), radix: hex ? 16 : 10)
        return n.flatMap { Unicode.Scalar($0) }.map { String(Character($0)) } ?? g[0]!
      }
      return entities[e.lowercased()] ?? g[0]!
    }
  }
  /// Plain text (Jeff's reply draft as the server keeps it) as the draft's small HTML, like the Mac's textHtml.
  static func fromText(_ t: String) -> String { escText(t).replacingOccurrences(of: "\n", with: "<br>") }
  static func escText(_ s: String) -> String {
    s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;")
  }
  static func escAttr(_ s: String) -> String { escText(s).replacingOccurrences(of: "\"", with: "&quot;") }
  static func safeHref(_ h: String) -> Bool { h.trimmingCharacters(in: .whitespaces).range(of: #"^(https?:|mailto:)"#, options: [.regularExpression, .caseInsensitive]) != nil }

  /// Regex replace with a closure over the groups (nil = group did not take part).
  static func replace(_ s: String, _ pattern: String, _ f: ([String?]) -> String) -> String {
    guard let re = try? NSRegularExpression(pattern: pattern) else { return s }
    let ns = s as NSString
    var out = ""
    var last = 0
    for m in re.matches(in: s, range: NSRange(location: 0, length: ns.length)) {
      out += ns.substring(with: NSRange(location: last, length: m.range.location - last))
      let groups = (0..<m.numberOfRanges).map { m.range(at: $0).location == NSNotFound ? nil : ns.substring(with: m.range(at: $0)) }
      out += f(groups)
      last = m.range.location + m.range.length
    }
    return out + ns.substring(from: last)
  }

  /// The HTML as styled runs plus the links' addresses (like richtext.ts render(), without a DOM).
  private static func runs(_ html: String) -> (runs: [Run], links: [String]) {
    guard let re = try? NSRegularExpression(pattern: #"<(/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>|<!--[\s\S]*?-->|([^<]+|<)"#) else { return ([], []) }
    let ns = html as NSString
    var out: [Run] = []
    var links: [String] = []
    let cur = Run(text: "")
    var bN = 0, iN = 0, sN = 0, codeN = 0
    var spans: [Bool] = []
    var linkStack: [Int?] = []
    var lists: [Int?] = []
    func endsWithNewline() -> Bool {
      for r in out.reversed() where !r.text.isEmpty { return r.text.hasSuffix("\n") }
      return true
    }
    func push(_ t: String) {
      var r = cur
      r.text = t
      r.b = bN > 0; r.i = iN > 0; r.s = sN > 0; r.code = codeN > 0
      r.tint = spans.contains(true)
      r.link = linkStack.last ?? nil
      out.append(r)
    }
    func nl() { if !endsWithNewline() { push("\n") } }
    for m in re.matches(in: html, range: NSRange(location: 0, length: ns.length)) {
      if m.range(at: 4).location != NSNotFound {
        push(decode(ns.substring(with: m.range(at: 4))).replacingOccurrences(of: "\u{00a0}", with: " "))
        continue
      }
      guard m.range(at: 2).location != NSNotFound else { continue }
      let tag = ns.substring(with: m.range(at: 2)).lowercased()
      let close = m.range(at: 1).length > 0
      let attrs = ns.substring(with: m.range(at: 3))
      let d = close ? -1 : 1
      switch tag {
      case "br": push("\n")
      case "b", "strong": bN = max(0, bN + d)
      case "i", "em": iN = max(0, iN + d)
      case "s", "strike", "del": sN = max(0, sN + d)
      case "code": codeN = max(0, codeN + d)
      case "span":
        if close { _ = spans.popLast() } else { spans.append(attrs.contains("rd-vtint")) }
      case "a":
        if close { _ = linkStack.popLast() } else {
          let h = hrefOf(attrs)
          if h.isEmpty { linkStack.append(nil) } else { links.append(h); linkStack.append(links.count - 1) }
        }
      case "p", "div", "ul", "ol", "li":
        nl()
        if tag == "ul" || tag == "ol" {
          if close { _ = lists.popLast() } else { lists.append(tag == "ol" ? 0 : nil) }
        } else if tag == "li" && !close {
          var n: Int?
          if let top = lists.indices.last, let k = lists[top] { n = k + 1; lists[top] = n }
          let saved = (bN, iN, sN, codeN, spans, linkStack)
          bN = 0; iN = 0; sN = 0; codeN = 0; spans = []; linkStack = []
          push(String(repeating: "  ", count: max(0, lists.count - 1)) + (n.map { "\($0). " } ?? "• "))
          (bN, iN, sN, codeN, spans, linkStack) = saved
        }
      default: break
      }
    }
    return (out, links)
  }

  private static func hrefOf(_ attrs: String) -> String {
    guard let re = try? NSRegularExpression(pattern: #"\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"#, options: .caseInsensitive),
          let m = re.firstMatch(in: attrs, range: NSRange(location: 0, length: (attrs as NSString).length)) else { return "" }
    for g in 1...3 where m.range(at: g).location != NSNotFound { return decode((attrs as NSString).substring(with: m.range(at: g))) }
    return ""
  }

  /// Plain text: lists as "•", links as "text (address)". What Jeff reads as the draft.
  static func toPlain(_ html: String) -> String {
    let (rs, links) = runs(html)
    var out = ""
    var k = 0
    while k < rs.count {
      if let l = rs[k].link {
        var text = ""
        while k < rs.count, rs[k].link == l { text += rs[k].text; k += 1 }
        let href = links[l]
        let addr = href.replacingOccurrences(of: #"^mailto:"#, with: "", options: [.regularExpression, .caseInsensitive])
        out += text.isEmpty || text == href || text == addr ? addr : "\(text) (\(addr))"
      } else { out += rs[k].text; k += 1 }
    }
    return tidy(out)
  }

  private static func tidy(_ s: String) -> String {
    s.replacingOccurrences(of: #"[ \t]+\n"#, with: "\n", options: .regularExpression)
      .replacingOccurrences(of: #"\n{3,}"#, with: "\n\n", options: .regularExpression)
      .trimmingCharacters(in: .whitespacesAndNewlines)
  }

  /// The draft for reading: bold, italic, strikethrough, inline code, links, lists, and Jeff's proposed parts tinted.
  static func attributed(_ html: String) -> AttributedString {
    let (rs, links) = runs(html)
    // The same tidying as the plain text, on the runs: no spaces before a line end, at most one empty line, trimmed.
    var parts = rs
    for k in parts.indices { parts[k].text = parts[k].text.replacingOccurrences(of: #"[ \t]+\n"#, with: "\n", options: .regularExpression) }
    var a = AttributedString()
    var newlines = 0
    var started = false
    for r in parts {
      for ch in r.text {
        if ch == "\n" { if started { newlines += 1 }; continue }
        if !started && ch.isWhitespace { continue }
        if newlines > 0 { a += AttributedString(String(repeating: "\n", count: min(newlines, 2))); newlines = 0 }
        started = true
        var piece = AttributedString(String(ch))
        var intent: InlinePresentationIntent = []
        if r.b { intent.insert(.stronglyEmphasized) }
        if r.i { intent.insert(.emphasized) }
        if r.code { intent.insert(.code) }
        if !intent.isEmpty { piece.inlinePresentationIntent = intent }
        if r.s { piece.strikethroughStyle = .single }
        if r.tint { piece.backgroundColor = T.tint }
        if let l = r.link, safeHref(links[l]), let u = URL(string: links[l].trimmingCharacters(in: .whitespaces)) {
          piece.link = u
          piece.underlineStyle = .single
        }
        a += piece
      }
    }
    while let last = a.characters.last, last.isWhitespace { a.characters.removeLast() }
    return a
  }

  /// Markdown from Jeff back into the draft's HTML: bold, italic, strike, code, links and "- " / "1. " lists.
  static func fromMarkdown(_ md: String) -> String {
    func inline(_ s: String) -> String {
      var codes: [String] = []
      var h = replace(escText(s), "`([^`]+)`") { g in codes.append(g[1] ?? ""); return "\u{0}\(codes.count - 1)\u{0}" }
      h = replace(h, #"\[([^\]]+)\]\(([^)\s]+)\)"#) { g in
        let u = decode(g[2] ?? "")
        return safeHref(u) ? "<a href=\"\(escAttr(u))\">\(g[1] ?? "")</a>" : g[0]!
      }
      h = replace(h, #"\*\*([^*]+)\*\*"#) { "<b>\($0[1] ?? "")</b>" }
      h = replace(h, "~~([^~]+)~~") { "<s>\($0[1] ?? "")</s>" }
      h = replace(h, #"(^|[^\w*])\*([^*\s][^*]*?)\*(?=[^\w*]|$)"#) { "\($0[1] ?? "")<i>\($0[2] ?? "")</i>" }
      h = replace(h, #"(^|\W)_([^_\s][^_]*?)_(?=\W|$)"#) { "\($0[1] ?? "")<i>\($0[2] ?? "")</i>" }
      return replace(h, "\u{0}(\\d+)\u{0}") { g in Int(g[1] ?? "").flatMap { codes.indices.contains($0) ? "<code>\(codes[$0])</code>" : nil } ?? "" }
    }
    var out: [String] = []
    var text: [String] = []
    var list: (tag: String, items: [String])?
    // A blank line next to a list is the list's own margin: dropped, or it would show as one more empty line.
    func flushText(beforeList: Bool = false) {
      if let last = out.last, last.hasSuffix("</ul>") || last.hasSuffix("</ol>") { while let f = text.first, f.trimmingCharacters(in: .whitespaces).isEmpty { text.removeFirst() } }
      if beforeList { while let l = text.last, l.trimmingCharacters(in: .whitespaces).isEmpty { text.removeLast() } }
      if !text.isEmpty { out.append(text.map(inline).joined(separator: "<br>")) }
      text = []
    }
    func flushList() {
      if let l = list { out.append("<\(l.tag)>" + l.items.map { "<li>\(inline($0))</li>" }.joined() + "</\(l.tag)>") }
      list = nil
    }
    let lineRe = try? NSRegularExpression(pattern: #"^\s*(?:([-*•])|(\d+)[.)])\s+(.*)$"#)
    for line in md.replacingOccurrences(of: "\r", with: "").trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: "\n") {
      let ns = line as NSString
      if let m = lineRe?.firstMatch(in: line, range: NSRange(location: 0, length: ns.length)) {
        let tag = m.range(at: 1).location != NSNotFound ? "ul" : "ol"
        flushText(beforeList: true)
        if let l = list, l.tag != tag { flushList() }
        if list == nil { list = (tag, []) }
        list?.items.append(ns.substring(with: m.range(at: 3)))
      } else {
        if list != nil && line.trimmingCharacters(in: .whitespaces).isEmpty { continue }
        flushList()
        text.append(line)
      }
    }
    flushText()
    flushList()
    return out.joined()
  }
}
