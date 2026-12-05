// Jeff's answers as Markdown, like the web's session view (web/src/ui/views/chat/Rich.tsx): paragraphs,
// headings, lists, quotes, code blocks and tables as blocks; bold, italics, code and links inline. Never raw
// syntax. Other sessions named as `@session:<profile>/<id>` show as their title.
import SwiftUI

struct MarkdownText: View {
  @Environment(Store.self) private var store
  let text: String

  private func titleOf(_ native: String) -> String? { store.sessions.first { $0.id.hasSuffix("~" + native) }?.title }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      ForEach(Array(Self.blocks(named(text)).enumerated()), id: \.offset) { _, b in block(b) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  enum Block {
    case para(String), heading(String, Int), bullets([String]), numbers([String]), quote(String), code(String), table([[String]])
  }

  private func named(_ t: String) -> String {
    guard let re = try? NSRegularExpression(pattern: #"@session:[\w.-]+/([\w.-]+)"#) else { return t }
    var out = t
    for m in re.matches(in: t, range: NSRange(t.startIndex..., in: t)).reversed() {
      guard let r = Range(m.range, in: out), let n = Range(m.range(at: 1), in: t) else { continue }
      out.replaceSubrange(r, with: "„\(titleOf(String(t[n])) ?? "eine andere Session")“")
    }
    return out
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
      if t.hasPrefix("```") {
        flush()
        var code: [String] = []
        i += 1
        while i < lines.count, !lines[i].trimmingCharacters(in: .whitespaces).hasPrefix("```") { code.append(lines[i]); i += 1 }
        out.append(.code(code.joined(separator: "\n")))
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
      } else if item(t, #"^[-*•]\s+"#) != nil {
        flush()
        var xs: [String] = []
        while i < lines.count, let x = item(lines[i].trimmingCharacters(in: .whitespaces), #"^[-*•]\s+"#) { xs.append(x); i += 1 }
        out.append(.bullets(xs))
        continue
      } else if item(t, #"^\d+[.)]\s+"#) != nil {
        flush()
        var xs: [String] = []
        while i < lines.count, let x = item(lines[i].trimmingCharacters(in: .whitespaces), #"^\d+[.)]\s+"#) { xs.append(x); i += 1 }
        out.append(.numbers(xs))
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

  private func inline(_ s: String) -> AttributedString {
    (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
  }

  @ViewBuilder private func block(_ b: Block) -> some View {
    switch b {
    case .para(let s):
      Text(inline(s)).font(T.body).foregroundStyle(T.ink).textSelection(.enabled)
    case .heading(let s, let level):
      Text(inline(s)).font(.system(size: level <= 2 ? 17 : 15, weight: .semibold)).foregroundStyle(T.ink).padding(.top, 4)
    case .bullets(let xs):
      VStack(alignment: .leading, spacing: 4) {
        ForEach(Array(xs.enumerated()), id: \.offset) { _, x in
          HStack(alignment: .firstTextBaseline, spacing: 8) { Text("•").foregroundStyle(T.ink3); Text(inline(x)) }.font(T.body).foregroundStyle(T.ink)
        }
      }
    case .numbers(let xs):
      VStack(alignment: .leading, spacing: 4) {
        ForEach(Array(xs.enumerated()), id: \.offset) { n, x in
          HStack(alignment: .firstTextBaseline, spacing: 8) { Text("\(n + 1).").monospacedDigit().foregroundStyle(T.ink3); Text(inline(x)) }.font(T.body).foregroundStyle(T.ink)
        }
      }
    case .quote(let s):
      Text(inline(s)).font(T.body).foregroundStyle(T.ink2).padding(.leading, 10)
        .overlay(alignment: .leading) { Rectangle().fill(T.ink3.opacity(0.4)).frame(width: 2) }
    case .code(let s):
      ScrollView(.horizontal, showsIndicators: false) {
        Text(s).font(.system(size: 13, design: .monospaced)).foregroundStyle(T.ink).textSelection(.enabled).padding(10)
      }
      .background(T.field, in: RoundedRectangle(cornerRadius: 10))
    case .table(let rows):
      ScrollView(.horizontal, showsIndicators: false) {
        Grid(alignment: .leading, horizontalSpacing: 14, verticalSpacing: 8) {
          ForEach(Array(rows.enumerated()), id: \.offset) { r, row in
            GridRow {
              ForEach(Array(row.enumerated()), id: \.offset) { _, c in
                Text(inline(c)).font(.system(size: 13, weight: r == 0 ? .semibold : .regular)).foregroundStyle(r == 0 ? T.ink2 : T.ink)
                  .frame(maxWidth: 220, alignment: .leading)
              }
            }
            if r < rows.count - 1 { Divider().gridCellUnsizedAxes(.horizontal) }
          }
        }
        .padding(.vertical, 2)
      }
    }
  }
}
