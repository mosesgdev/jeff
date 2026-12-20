// Jeff's answers as Markdown blocks, parsed once for both apps: the iPhone (Design/Markdown.swift) and the Mac
// launcher (mac/, MarkdownBlocks.swift) draw these blocks their own way. Foundation only, so both targets share it.
import Foundation

enum MarkdownParse {
  enum Block {
    case para(String), heading(String, Int), list([ListItem]), quote(String), table([[String]])
    /// A fenced block and its language (```bash → "bash", "" without one).
    case code(String, lang: String)
    /// `MEDIA:/abs/path`: a file Hermes made (Hermes' convention, like the web's Rich.tsx). Never shown as text.
    case media(String)
  }

  /// One list entry: its depth, and for numbered lists the number to show (counted on per depth).
  struct ListItem { var level: Int; var number: Int?; var text: String }

  /// "  2. text" → (indent, number, text); "- text" → (indent, nil, text).
  static func listLine(_ l: String) -> (indent: Int, number: Int?, ordered: Bool, text: String)? {
    let indent = l.prefix { $0 == " " || $0 == "\t" }.reduce(0) { $0 + ($1 == "\t" ? 4 : 1) }
    let t = l.trimmingCharacters(in: .whitespaces)
    if let r = t.range(of: #"^[-*•+]\s+"#, options: .regularExpression) { return (indent, nil, false, String(t[r.upperBound...])) }
    if let r = t.range(of: #"^\d{1,3}[.)]\s+"#, options: .regularExpression) {
      return (indent, Int(t[r].filter(\.isNumber)), true, String(t[r.upperBound...]))
    }
    return nil
  }

  /// A list runs on through nested items, indented continuation lines and blank lines between items.
  static func parseList(_ lines: [String], _ i: inout Int) -> [ListItem] {
    var items: [ListItem] = []
    var indents: [Int] = []
    var counters: [Int: Int] = [:]
    while i < lines.count {
      let l = lines[i]
      if let m = listLine(l) {
        while let top = indents.last, m.indent < top { indents.removeLast() }
        if indents.isEmpty || m.indent > indents.last! + 1 { indents.append(m.indent) }
        let level = min(indents.count - 1, 4)
        for k in counters.keys where k > level { counters[k] = nil }
        var n: Int? = nil
        if m.ordered {
          n = counters[level].map { $0 + 1 } ?? (m.number ?? 1)
          counters[level] = n
        } else { counters[level] = nil }
        items.append(ListItem(level: level, number: n, text: m.text))
        i += 1
      } else if l.trimmingCharacters(in: .whitespaces).isEmpty {
        // A blank line ends the list unless the next text is another item or belongs to the last one.
        var j = i + 1
        while j < lines.count, lines[j].trimmingCharacters(in: .whitespaces).isEmpty { j += 1 }
        guard j < lines.count, listLine(lines[j]) != nil || lines[j].hasPrefix("  ") else { return items }
        i = j
      } else if !items.isEmpty, l.hasPrefix("  ") || l.hasPrefix("\t") {
        items[items.count - 1].text += " " + l.trimmingCharacters(in: .whitespaces)
        i += 1
      } else {
        return items
      }
    }
    return items
  }

  static func blocks(_ text: String) -> [Block] {
    var out: [Block] = []
    var para: [String] = []
    let lines = text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
    var i = 0
    func flush() {
      if !para.isEmpty { out.append(.para(para.joined(separator: "\n"))) }
      para = []
    }
    func isRow(_ l: String) -> Bool { l.trimmingCharacters(in: .whitespaces).hasPrefix("|") }
    func cells(_ l: String) -> [String] {
      var t = l.trimmingCharacters(in: .whitespaces)
      if t.hasPrefix("|") { t.removeFirst() }
      if t.hasSuffix("|") { t.removeLast() }
      return t.components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces) }
    }
    func isRule(_ l: String) -> Bool { cells(l).allSatisfy { !$0.isEmpty && $0.allSatisfy { "-: ".contains($0) } } }
    func item(_ l: String, _ re: String) -> String? {
      guard let r = l.range(of: re, options: .regularExpression) else { return nil }
      return String(l[r.upperBound...])
    }
    while i < lines.count {
      let l = lines[i]
      let t = l.trimmingCharacters(in: .whitespaces)
      if t.hasPrefix("MEDIA:"), let path = Optional(t.dropFirst(6).trimmingCharacters(in: .whitespaces)), path.hasPrefix("/") {
        flush()
        out.append(.media(path))
        i += 1
        continue
      }
      // A Markdown image of a local file on its own line (![alt](/abs/path)) shows like a MEDIA file.
      if let m = t.firstMatch(of: #/^!\[[^\]]*\]\(\s*(?:<(\/[^>]+)>|(\/[^\s)]+))(?:\s+"[^"]*")?\s*\)$/#) {
        flush()
        out.append(.media(String(m.output.1 ?? m.output.2 ?? "")))
        i += 1
        continue
      }
      if t.hasPrefix("```") || t.hasPrefix("~~~") {
        // A fence closes only on a line of at least as many of the same marks (CommonMark), so a
        // ````markdown block may hold ``` blocks.
        flush()
        let mark = t.first!
        let n = t.prefix { $0 == mark }.count
        let lang = t.dropFirst(n).trimmingCharacters(in: .whitespaces).split(separator: " ").first.map(String.init) ?? ""
        var code: [String] = []
        i += 1
        while i < lines.count {
          let c = lines[i].trimmingCharacters(in: .whitespaces)
          if c.prefix(while: { $0 == mark }).count >= n, c.allSatisfy({ $0 == mark }) { break }
          code.append(lines[i]); i += 1
        }
        out.append(.code(code.joined(separator: "\n"), lang: lang))
      } else if isRow(t), i + 1 < lines.count, isRow(lines[i + 1]), isRule(lines[i + 1]) {
        flush()
        var rows = [cells(t)]
        i += 2
        while i < lines.count, isRow(lines[i]) { rows.append(cells(lines[i])); i += 1 }
        out.append(.table(rows))
        continue
      } else if t.isEmpty {
        flush()
      } else if let h = t.range(of: #"^#{1,6}\s+"#, options: .regularExpression) {
        flush()
        out.append(.heading(String(t[h.upperBound...]), t[h].filter { $0 == "#" }.count))
      } else if listLine(l) != nil {
        flush()
        out.append(.list(parseList(lines, &i)))
        continue
      } else if t.hasPrefix(">") {
        flush()
        var q: [String] = []
        while i < lines.count, lines[i].trimmingCharacters(in: .whitespaces).hasPrefix(">") {
          q.append(String(lines[i].trimmingCharacters(in: .whitespaces).dropFirst()).trimmingCharacters(in: .whitespaces)); i += 1
        }
        out.append(.quote(q.joined(separator: "\n")))
        continue
      } else {
        para.append(t)
      }
      i += 1
    }
    flush()
    return out
  }


  static func named(_ t0: String, title titleOf: (String) -> String?) -> String {
    // Jeff's ::browser{url="…" title="…"} (opens a tab on the Mac) is a link here.
    var t = t0
    if let br = try? NSRegularExpression(pattern: #"::browser\{([^}]*)\}"#) {
      for m in br.matches(in: t, range: NSRange(t.startIndex..., in: t)).reversed() {
        guard let r = Range(m.range, in: t), let a = Range(m.range(at: 1), in: t) else { continue }
        let attrs = String(t[a])
        func attr(_ k: String) -> String? {
          guard let r = attrs.range(of: k + #"="([^"]*)""#, options: .regularExpression) else { return nil }
          return String(attrs[r].dropFirst(k.count + 2).dropLast())
        }
        guard let url = attr("url") else { continue }
        t.replaceSubrange(r, with: "↗ [\(attr("title") ?? url)](\(url))")
      }
    }
    guard let re = try? NSRegularExpression(pattern: #"@session:[\w.-]+/([\w.-]+)"#) else { return t }
    var out = t
    for m in re.matches(in: t, range: NSRange(t.startIndex..., in: t)).reversed() {
      guard let r = Range(m.range, in: out), let n = Range(m.range(at: 1), in: t) else { continue }
      out.replaceSubrange(r, with: "„\(titleOf(String(t[n])) ?? "eine andere Session")“")
    }
    return out
  }

}
