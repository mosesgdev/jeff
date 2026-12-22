// Jeff's answers as Markdown, the blocks the iPhone draws (shared parser ios/Jeff/Core/MarkdownParse.swift, same
// rules as ios/Jeff/Design/Markdown.swift): paragraphs, headings, lists, quotes, code and tables as blocks; bold,
// italics, code and links inline; never raw syntax. Mac sizes (13 body). A file Hermes made shows as its name.
import SwiftUI

struct MarkdownBlocks: View {
  let text: String
  /// Names other sessions (`@session:<profile>/<id>`) by their title.
  var title: (String) -> String? = { _ in nil }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      ForEach(Array(MarkdownParse.blocks(MarkdownParse.named(text, title: title)).enumerated()), id: \.offset) { _, b in block(b) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .textSelection(.enabled)
  }

  /// Inline Markdown; links underlined in ink (blue stays for "Braucht dich"), bare URLs made clickable.
  static func inline(_ s: String) -> AttributedString {
    var a = (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
    let plain = String(a.characters)
    if let det = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) {
      for m in det.matches(in: plain, range: NSRange(plain.startIndex..., in: plain)) {
        guard let url = m.url, let r = Range(m.range, in: plain),
              let lo = AttributedString.Index(r.lowerBound, within: a), let hi = AttributedString.Index(r.upperBound, within: a) else { continue }
        if a[lo..<hi].link == nil { a[lo..<hi].link = url }
      }
    }
    for run in a.runs where run.link != nil {
      a[run.range].underlineStyle = .single
      a[run.range].foregroundColor = M.ink
    }
    for run in a.runs where run.inlinePresentationIntent?.contains(.code) == true {
      a[run.range].font = .system(size: 12, design: .monospaced)
      a[run.range].backgroundColor = M.field
    }
    return a
  }

  @ViewBuilder private func block(_ b: MarkdownParse.Block) -> some View {
    switch b {
    case .para(let s):
      Text(Self.inline(s)).font(M.body).foregroundStyle(M.ink).lineSpacing(2).fixedSize(horizontal: false, vertical: true)
    case .heading(let s, let level):
      Text(Self.inline(s)).font(.system(size: level <= 2 ? 14 : 13, weight: .semibold)).foregroundStyle(M.ink).padding(.top, 2)
    case .list(let xs):
      VStack(alignment: .leading, spacing: 4) {
        ForEach(Array(xs.enumerated()), id: \.offset) { _, x in
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Group { if let n = x.number { Text("\(n).").monospacedDigit() } else { Text(x.level == 0 ? "•" : "◦") } }
              .foregroundStyle(M.ink3)
              .frame(width: 18, alignment: x.number == nil ? .center : .trailing)
            Text(Self.inline(x.text)).foregroundStyle(M.ink).fixedSize(horizontal: false, vertical: true)
          }
          .font(M.body)
          .padding(.leading, CGFloat(x.level) * 18)
        }
      }
    case .quote(let s):
      Text(Self.inline(s)).font(M.body).foregroundStyle(M.ink2).padding(.leading, 10)
        .overlay(alignment: .leading) { Rectangle().fill(M.ink3.opacity(0.5)).frame(width: 2) }
    case .media(let path):
      Label((path as NSString).lastPathComponent, systemImage: "doc")
        .font(M.meta).foregroundStyle(M.ink2)
        .padding(.horizontal, 8).padding(.vertical, 4)
        .background(M.field, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
    case .artifact(let url, let title, _):
      Text(Self.inline("↗ [\(title)](\(url))")).font(M.body).foregroundStyle(M.ink)
    case .widget(let path, _):
      Label("\((path as NSString).lastPathComponent) · Widget in Jeff", systemImage: "square.grid.2x2").font(M.meta).foregroundStyle(M.ink2)
    case .note(let text):
      Text(text).font(M.meta).foregroundStyle(M.ink3)
    case .link(let url, let title):
      Text(Self.inline("↗ [\(title.isEmpty ? url : title)](\(url))")).font(M.body).foregroundStyle(M.ink)
    case .code(let s, _):
      ScrollView(.horizontal, showsIndicators: false) {
        Text(s).font(.system(size: 12, design: .monospaced)).foregroundStyle(M.ink).padding(10)
      }
      .background(M.field, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
    case .table(let rows):
      ScrollView(.horizontal, showsIndicators: false) {
        Grid(alignment: .leading, horizontalSpacing: 14, verticalSpacing: 6) {
          ForEach(Array(rows.enumerated()), id: \.offset) { r, row in
            GridRow {
              ForEach(Array(row.enumerated()), id: \.offset) { _, c in
                Text(Self.inline(c)).font(.system(size: 12, weight: r == 0 ? .semibold : .regular)).foregroundStyle(r == 0 ? M.ink2 : M.ink)
                  .frame(maxWidth: 220, alignment: .leading)
              }
            }
            if r < rows.count - 1 { Rectangle().fill(M.hair).frame(height: 1).gridCellUnsizedAxes(.horizontal) }
          }
        }
      }
    }
  }
}
