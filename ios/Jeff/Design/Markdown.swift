// Jeff's answers as Markdown, like the web's session view (web/src/ui/views/chat/Rich.tsx): paragraphs,
// headings, lists, quotes, code blocks and tables as blocks; bold, italics, code and links inline. Never raw
// syntax. Other sessions named as `@session:<profile>/<id>` show as their title.
import AVKit
import QuickLook
import SwiftUI

struct MarkdownText: View {
  @Environment(Store.self) private var store
  /// Off where a long press opens the action sheet (it would start a text selection instead).
  @Environment(\.markdownSelectable) private var selectable
  /// In a bubble the text hugs its words instead of taking the whole width.
  @Environment(\.markdownHug) private var hug
  let text: String

  private func titleOf(_ native: String) -> String? { store.sessions.first { $0.id.hasSuffix("~" + native) }?.title }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      ForEach(Array(Self.blocks(named(text)).enumerated()), id: \.offset) { _, b in block(b) }
    }
    .frame(maxWidth: hug ? nil : .infinity, alignment: .leading)
  }

  enum Block {
    case para(String), heading(String, Int), list([ListItem]), quote(String), code(String), table([[String]])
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

  private func named(_ t0: String) -> String {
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
        var code: [String] = []
        i += 1
        while i < lines.count {
          let c = lines[i].trimmingCharacters(in: .whitespaces)
          if c.prefix(while: { $0 == mark }).count >= n, c.allSatisfy({ $0 == mark }) { break }
          code.append(lines[i]); i += 1
        }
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

  /// Inline Markdown; links underlined (blue stays for "Braucht dich"), bare URLs made tappable.
  private func inline(_ s: String) -> AttributedString {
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
      a[run.range].foregroundColor = T.ink
    }
    // Inline code (`~/Downloads/…`): monospaced on a light surface, so paths read as paths.
    for run in a.runs where run.inlinePresentationIntent?.contains(.code) == true {
      a[run.range].font = .system(.body, design: .monospaced)
      a[run.range].backgroundColor = T.chip
    }
    return a
  }

  @ViewBuilder private func block(_ b: Block) -> some View {
    switch b {
    case .para(let s):
      Text(inline(s)).font(T.body).foregroundStyle(T.ink).selectable(selectable)
    case .heading(let s, let level):
      Text(inline(s)).font(level <= 2 ? .headline : .subheadline.weight(.semibold)).foregroundStyle(T.ink).padding(.top, 4)
    case .list(let xs):
      VStack(alignment: .leading, spacing: 6) {
        ForEach(Array(xs.enumerated()), id: \.offset) { _, x in
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Group {
              if let n = x.number { Text("\(n).").monospacedDigit() } else { Text(x.level == 0 ? "•" : "◦") }
            }
            .foregroundStyle(T.ink3)
            .frame(width: 22, alignment: x.number == nil ? .center : .trailing)
            Text(inline(x.text)).foregroundStyle(T.ink).fixedSize(horizontal: false, vertical: true)
          }
          .font(T.body)
          .padding(.leading, CGFloat(x.level) * 22)
        }
      }
    case .quote(let s):
      Text(inline(s)).font(T.body).foregroundStyle(T.ink2).padding(.leading, 10)
        .overlay(alignment: .leading) { Rectangle().fill(T.ink3.opacity(0.4)).frame(width: 2) }
    case .media(let path):
      MediaFile(path: path)
    case .code(let s):
      ScrollView(.horizontal, showsIndicators: false) {
        Text(s).font(.system(size: 13, design: .monospaced)).foregroundStyle(T.ink).selectable(selectable).padding(10)
      }
      .background(T.field, in: RoundedRectangle(cornerRadius: 10))
    case .table(let rows):
      ScrollView(.horizontal, showsIndicators: false) {
        Grid(alignment: .leading, horizontalSpacing: 14, verticalSpacing: 8) {
          ForEach(Array(rows.enumerated()), id: \.offset) { r, row in
            GridRow {
              ForEach(Array(row.enumerated()), id: \.offset) { _, c in
                Text(inline(c)).font(.footnote.weight(r == 0 ? .semibold : .regular)).foregroundStyle(r == 0 ? T.ink2 : T.ink)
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

extension EnvironmentValues {
  @Entry var markdownSelectable = true
  @Entry var markdownHug = false
  /// The Hermes session whose answer is shown: /api/media then also serves a file outside Hermes' cache that
  /// this session's answer names (server/hermes/media.ts).
  @Entry var mediaSession: String? = nil
  /// A T3 session whose transcript is shown: its files come from its machine (/api/sessions/<id>/file).
  @Entry var mediaT3: String? = nil
}

extension View {
  @ViewBuilder func selectable(_ on: Bool) -> some View {
    if on { textSelection(.enabled) } else { textSelection(.disabled) }
  }
}

/// A file Hermes made, loaded through the server's /api/media (as the web does): a picture inline, a video as a
/// player, anything else as a card with its name that opens in Quick Look.
struct MediaFile: View {
  let path: String
  @Environment(\.mediaSession) private var session
  @Environment(\.mediaT3) private var t3
  @State private var preview: URL?
  /// The server could not deliver the file (gone, moved, or a place it does not serve).
  @State private var bad = false
  private var name: String { (path as NSString).lastPathComponent }
  private static let q = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~/"))
  private var url: URL {
    let p = path.addingPercentEncoding(withAllowedCharacters: Self.q) ?? path
    if let t3 { return API.url("/api/sessions/\(API.esc(t3))/file?path=\(p)") }
    let s = session.map { "&session=\($0.addingPercentEncoding(withAllowedCharacters: Self.q) ?? $0)" } ?? ""
    return API.url("/api/media?path=\(path.addingPercentEncoding(withAllowedCharacters: Self.q) ?? path)\(s)")
  }
  private var ext: String { (path as NSString).pathExtension.lowercased() }
  private var isImage: Bool { ["png", "jpg", "jpeg", "gif", "webp", "heic"].contains(ext) }

  var body: some View {
    Group {
      if bad {
        unreachable
      } else if isImage {
        AsyncImage(url: url) { phase in
          if let img = phase.image { img.resizable().scaledToFit() }
          else if phase.error != nil { unreachable }
          else { RoundedRectangle(cornerRadius: 14).fill(T.chip).frame(height: 160) }
        }
        .frame(maxWidth: 280, maxHeight: 320, alignment: .leading)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .onTapGesture { open() }
      } else if ["mp4", "mov", "m4v", "webm"].contains(ext) {
        MediaVideo(url: url)
          .frame(maxWidth: 280).frame(height: 180)
          .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
      } else {
        card.onTapGesture { open() }
      }
    }
    .docPreview($preview)
    .accessibilityLabel(bad ? "\(name), nicht erreichbar" : name)
    // A video or file cannot fail visibly by itself: ask for its first byte once.
    .task(id: url) {
      guard !isImage else { return }
      var req = URLRequest(url: url)
      req.setValue("bytes=0-0", forHTTPHeaderField: "Range")
      let code = ((try? await API.uploads.data(for: req))?.1 as? HTTPURLResponse)?.statusCode ?? 0
      bad = !(200..<300).contains(code)
    }
  }

  /// Like the web's "nicht erreichbar" line: the name, the path on a long press.
  private var unreachable: some View {
    HStack(spacing: 6) {
      Image(systemName: "doc").font(.system(size: 13)).foregroundStyle(T.ink3)
      Text("\(name) · nicht erreichbar").font(T.meta).foregroundStyle(T.ink3).lineLimit(1).truncationMode(.middle)
    }
    .help(path)
    .contextMenu { Text(path) }
  }

  private var card: some View {
    HStack(spacing: 10) {
      Image(systemName: "doc").font(.system(size: 16)).foregroundStyle(T.ink2)
      Text(name).font(T.ui).foregroundStyle(T.ink).lineLimit(1).truncationMode(.middle)
      Spacer(minLength: 0)
      // A tap reads it (Quick Look, Markdown rendered); sharing and saving sit in the viewer.
      Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(T.ink3)
    }
    .padding(.horizontal, 12).frame(height: 48)
    .frame(maxWidth: 280)
    .background(T.chip, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    .contentShape(Rectangle())
  }

  private func open() {
    Task {
      guard let (tmp, res) = try? await API.uploads.download(from: url), ((res as? HTTPURLResponse)?.statusCode ?? 0) == 200 else { return }
      let dir = FileManager.default.temporaryDirectory.appendingPathComponent("media-\(UUID().uuidString)")
      try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      let dest = dir.appendingPathComponent(name)
      guard (try? FileManager.default.moveItem(at: tmp, to: dest)) != nil else { return }
      preview = dest
    }
  }
}

/// A video from the server, with the device cookie (AVPlayer does not read the shared cookie store by itself).
struct MediaVideo: View {
  let url: URL
  @State private var player: AVPlayer?
  var body: some View {
    ZStack {
      T.chip
      if let player { VideoPlayer(player: player) } else { Image(systemName: "play.circle").font(.system(size: 34)).foregroundStyle(T.ink2) }
    }
    .onAppear {
      guard player == nil else { return }
      let cookies = HTTPCookieStorage.shared.cookies(for: url) ?? []
      player = AVPlayer(playerItem: AVPlayerItem(asset: AVURLAsset(url: url, options: ["AVURLAssetHTTPCookiesKey": cookies])))
    }
    .onDisappear { player?.pause() }
  }
}

// ---- Reading a file (DESIGN.md "Dokumenten-Viewer") ----------------------------------------------------------
// Quick Look shows Markdown only as plain text: a .md file opens in a sheet that renders it like Jeff's answers
// (front matter as a quiet key/value block), with Teilen for the file itself. Everything else: Quick Look.

extension View {
  /// Shows the downloaded file: Markdown rendered in a sheet, anything else in Quick Look.
  func docPreview(_ file: Binding<URL?>) -> some View { modifier(DocPreview(file: file)) }
}

private struct DocPreview: ViewModifier {
  @Binding var file: URL?
  private static func isMarkdown(_ u: URL?) -> Bool { ["md", "markdown"].contains(u?.pathExtension.lowercased() ?? "") }
  private var md: Binding<URL?> {
    Binding(get: { Self.isMarkdown(file) ? file : nil }, set: { if $0 == nil { file = nil } })
  }
  private var ql: Binding<URL?> {
    Binding(get: { Self.isMarkdown(file) ? nil : file }, set: { file = $0 })
  }
  func body(content: Content) -> some View {
    content
      .quickLookPreview(ql)
      .sheet(item: md) { u in MarkdownDocSheet(file: u) }
  }
}

extension URL: @retroactive Identifiable {
  public var id: String { absoluteString }
}

struct MarkdownDocSheet: View {
  let file: URL
  @Environment(\.dismiss) private var dismiss
  @State private var raw = false
  private var parts: (meta: [(String, String)], body: String) { Self.frontMatter((try? String(contentsOf: file, encoding: .utf8)) ?? "") }

  var body: some View {
    let p = parts
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          if raw {
            Text((try? String(contentsOf: file, encoding: .utf8)) ?? "").font(.system(.footnote, design: .monospaced)).foregroundStyle(T.ink).textSelection(.enabled)
          } else {
            if !p.meta.isEmpty {
              VStack(alignment: .leading, spacing: 3) {
                ForEach(Array(p.meta.enumerated()), id: \.offset) { _, kv in
                  HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text(kv.0).font(T.meta).foregroundStyle(T.ink2).frame(width: 72, alignment: .leading)
                    Text(kv.1).font(T.meta).foregroundStyle(T.ink)
                  }
                }
              }
              Divider()
            }
            MarkdownText(text: p.body)
          }
        }
        .padding(.horizontal, T.pad).padding(.vertical, 16)
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .navigationTitle(file.lastPathComponent)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .topBarLeading) { Button("Fertig") { dismiss() } }
        ToolbarItemGroup(placement: .topBarTrailing) {
          Button(raw ? "Vorschau" : "Quelltext") { raw.toggle() }
          ShareLink(item: file) { Image(systemName: "square.and.arrow.up") }
        }
      }
    }
  }

  /// YAML front matter (`---` … `---` at the top) as pairs, and the Markdown after it (like web/src/lib/doc.ts).
  static func frontMatter(_ md: String) -> (meta: [(String, String)], body: String) {
    let lines = md.components(separatedBy: "\n")
    guard lines.first?.trimmingCharacters(in: .whitespaces) == "---", let end = lines.dropFirst().firstIndex(where: { $0.trimmingCharacters(in: .whitespaces) == "---" }) else { return ([], md) }
    var meta: [(String, String)] = []
    for l in lines[1..<end] {
      if let c = l.firstIndex(of: ":"), !l.hasPrefix(" "), !l.hasPrefix("-") {
        meta.append((String(l[..<c]), l[l.index(after: c)...].trimmingCharacters(in: .whitespaces).trimmingCharacters(in: CharacterSet(charactersIn: "\"'"))))
      } else if !meta.isEmpty, !l.trimmingCharacters(in: .whitespaces).isEmpty {
        meta[meta.count - 1].1 += " " + l.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "^-\\s*", with: "", options: .regularExpression)
      }
    }
    return (meta, lines[(end + 1)...].joined(separator: "\n"))
  }
}
