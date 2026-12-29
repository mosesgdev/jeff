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
  /// A running answer (Transcript, T3 feed): while this text grows, its last characters fade in (SoftTail).
  @Environment(\.softTail) private var softTail
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var growing = false
  @State private var pause: Task<Void, Never>?
  let text: String

  private func titleOf(_ native: String) -> String? { store.sessions.first { $0.id.hasSuffix("~" + native) }?.title }

  var body: some View {
    let bs = Self.blocks(named(text))
    VStack(alignment: .leading, spacing: T.s3) {
      ForEach(Array(bs.enumerated()), id: \.offset) { i, b in block(b, tail: tail && i == bs.count - 1).modifier(TextMark(n: i)) }
    }
    .frame(maxWidth: hug ? nil : .infinity, alignment: .leading)
    .onChange(of: text) {
      guard softTail, !reduceMotion else { return }
      // Streaming-Weichmaske (DESIGN.md §7): on while new text arrives; after 0.4 s without any the last words
      // stand plain (a tool runs, the model thinks).
      growing = true
      pause?.cancel()
      pause = Task { @MainActor in
        try? await Task.sleep(for: .milliseconds(400))
        if !Task.isCancelled { growing = false }
      }
    }
    .onChange(of: softTail) { if !softTail { pause?.cancel(); growing = false } }
  }
  private var tail: Bool { softTail && growing && !reduceMotion }

  typealias Block = MarkdownParse.Block
  typealias ListItem = MarkdownParse.ListItem
  static func listLine(_ l: String) -> (indent: Int, number: Int?, ordered: Bool, text: String)? { MarkdownParse.listLine(l) }
  static func blocks(_ text: String) -> [Block] { MarkdownParse.blocks(text) }
  private func named(_ t0: String) -> String { MarkdownParse.named(t0, title: titleOf) }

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
    // The iPad's rule: a share token never shows (Core/Links.swift).
    if ChatKeep.on { a = Links.hideTokens(a) }
    // Inline code (`~/Downloads/…`): monospaced on a light surface, so paths read as paths.
    for run in a.runs where run.inlinePresentationIntent?.contains(.code) == true {
      a[run.range].font = .system(.body, design: .monospaced)
      a[run.range].backgroundColor = T.chip
    }
    return a
  }

  @ViewBuilder private func block(_ b: Block, tail: Bool = false) -> some View {
    switch b {
    case .para(let s):
      Text(inline(s)).font(T.body).foregroundStyle(T.ink).textRenderer(SoftTail(on: tail)).selectable(selectable)
    case .heading(let s, let level):
      Text(inline(s)).font(level <= 2 ? .headline : .subheadline.weight(.semibold)).foregroundStyle(T.ink).padding(.top, T.s1)
    case .list(let xs):
      VStack(alignment: .leading, spacing: T.s15) {
        ForEach(Array(xs.enumerated()), id: \.offset) { _, x in
          HStack(alignment: .firstTextBaseline, spacing: T.gapIcon) {
            Group {
              if let n = x.number { Text("\(n).").monospacedDigit() } else { Text(x.level == 0 ? "•" : "◦") }
            }
            .foregroundStyle(T.ink3)
            .frame(width: 22, alignment: x.number == nil ? .center : .trailing)
            Text(inline(x.text)).foregroundStyle(T.ink).textRenderer(SoftTail(on: tail && x.text == xs.last?.text)).fixedSize(horizontal: false, vertical: true)
          }
          .font(T.body)
          .padding(.leading, CGFloat(x.level) * T.s6)
        }
      }
    case .quote(let s):
      Text(inline(s)).font(T.body).foregroundStyle(T.ink2).textRenderer(SoftTail(on: tail)).padding(.leading, T.s3)
        .overlay(alignment: .leading) { Rectangle().fill(T.ink3.opacity(0.4)).frame(width: 2) }
    case .media(let path):
      MediaFile(path: path)
    case .artifact(let url, let title, let meta):
      ArtifactCard(url: url, title: title, meta: meta)
    case .widget(let path, let ok):
      WidgetBlock(path: path, ok: ok)
    case .note(let text):
      Text(text).font(T.meta).foregroundStyle(T.ink3).fixedSize(horizontal: false, vertical: true)
    case .link(let url, let title):
      Text(inline("↗ [\(title.isEmpty ? (URL(string: url)?.host() ?? url) : title)](\(url))")).font(T.body).foregroundStyle(T.ink)
    case .code(let s, let lang):
      CodeBlock(text: s, lang: lang, selectable: selectable)
    case .table(let rows):
      ScrollView(.horizontal, showsIndicators: false) {
        Grid(alignment: .leading, horizontalSpacing: T.s4, verticalSpacing: T.s2) {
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
        .padding(.vertical, T.s05)
      }
    }
  }
}

/// Streaming-Weichmaske (after Diri's stream soft mask, like the web's Rich.tsx useSoftEnd): the last ~14 characters
/// of a growing answer ramp from see-through to full, so new words come in soft instead of in chunks. Off = plain.
struct SoftTail: TextRenderer {
  var on: Bool
  var count = 14
  func draw(layout: Text.Layout, in ctx: inout GraphicsContext) {
    guard on else {
      for line in layout { ctx.draw(line) }
      return
    }
    let glyphs = layout.flatMap { line in line.flatMap { run in Array(run) } }
    for (i, g) in glyphs.enumerated() {
      let k = glyphs.count - 1 - i
      var c = ctx
      if k < count { c.opacity = (Double(k) + 0.5) / Double(count) }
      c.draw(g)
    }
  }
}

extension EnvironmentValues {
  /// The answer shown is still being written (a running turn): MarkdownText fades in what it adds.
  @Entry var softTail = false
  @Entry var markdownSelectable = true
  @Entry var markdownHug = false
  /// The Hermes session whose answer is shown: /api/media then also serves a file outside Hermes' cache that
  /// this session's answer names (server/hermes/media.ts).
  @Entry var mediaSession: String? = nil
  /// A T3 session whose transcript is shown: its files come from its machine (/api/sessions/<id>/file).
  @Entry var mediaT3: String? = nil
  /// The session (Jeff id) whose answer is shown: shell blocks get "Ausführen" in its terminal (Views/TermSheet.swift).
  @Entry var termSession: String? = nil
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
  private var url: URL { Self.url(path, session: session, t3: t3) }
  /// Where the server serves a path an answer names: a T3 session's from its machine, else /api/media with the session.
  static func url(_ path: String, session: String?, t3: String?) -> URL {
    let p = path.addingPercentEncoding(withAllowedCharacters: q) ?? path
    if let t3 { return API.url("/api/sessions/\(API.esc(t3))/file?path=\(p)") }
    let s = session.map { "&session=\($0.addingPercentEncoding(withAllowedCharacters: q) ?? $0)" } ?? ""
    return API.url("/api/media?path=\(p)\(s)")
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
    HStack(spacing: T.gapIcon) {
      Image(systemName: "doc").font(.system(size: 13)).foregroundStyle(T.ink3)
      Text("\(name) · nicht erreichbar").font(T.meta).foregroundStyle(T.ink3).lineLimit(1).truncationMode(.middle)
    }
    .help(path)
    .contextMenu { Text(path) }
  }

  private var card: some View {
    HStack(spacing: T.gap) {
      Image(systemName: "doc").font(.system(size: 16)).foregroundStyle(T.ink2)
      Text(name).font(T.ui).foregroundStyle(T.ink).lineLimit(1).truncationMode(.middle)
      Spacer(minLength: 0)
      // A tap reads it (Quick Look, Markdown rendered); sharing and saving sit in the viewer.
      Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(T.ink3)
    }
    .padding(.horizontal, T.padCtl).frame(height: 48)
    .frame(maxWidth: 280)
    .background(T.chip, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    .contentShape(Rectangle())
  }

  private func open() { Task { if let f = await Self.fetch(url, name: name) { preview = f } } }
  /// A file from Jeff's server, on this device under its own name.
  static func fetch(_ url: URL, name: String) async -> URL? {
    guard let (tmp, res) = try? await API.uploads.download(from: url), ((res as? HTTPURLResponse)?.statusCode ?? 0) == 200 else { return nil }
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("media-\(UUID().uuidString)")
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let dest = dir.appendingPathComponent(name)
    return (try? FileManager.default.moveItem(at: tmp, to: dest)) == nil ? nil : dest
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
  /// A wide iPad window: pictures and PDFs open beside the chat (Views/PadDoc.swift).
  @Environment(\.padDocs) private var pane
  private static func isMarkdown(_ u: URL?) -> Bool { ["md", "markdown"].contains(u?.pathExtension.lowercased() ?? "") }
  private var md: Binding<URL?> {
    Binding(get: { Self.isMarkdown(file) ? file : nil }, set: { if $0 == nil { file = nil } })
  }
  private var ql: Binding<URL?> {
    Binding(get: { Self.isMarkdown(file) || pane != nil && file.flatMap(PadDocs.kind) != nil ? nil : file }, set: { file = $0 })
  }
  func body(content: Content) -> some View {
    content
      .quickLookPreview(ql)
      .sheet(item: md) { u in MarkdownDocSheet(file: u).leavesForLinks() }
      .onChange(of: file) { if let pane, let f = file, pane.show(f) { file = nil } }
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
        VStack(alignment: .leading, spacing: T.gapCard) {
          if raw {
            Text((try? String(contentsOf: file, encoding: .utf8)) ?? "").font(.system(.footnote, design: .monospaced)).foregroundStyle(T.ink).textSelection(.enabled)
          } else {
            if !p.meta.isEmpty {
              VStack(alignment: .leading, spacing: T.s05) {
                ForEach(Array(p.meta.enumerated()), id: \.offset) { _, kv in
                  HStack(alignment: .firstTextBaseline, spacing: T.gap) {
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
        .padding(.horizontal, T.pad).padding(.vertical, T.s4)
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
