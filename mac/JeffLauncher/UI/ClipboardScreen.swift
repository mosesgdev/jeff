// The clipboard history: the list on the left (pins first), the selected entry's preview on the right.
// ↵ pastes into the app that was in front (Bedienungshilfen), else copies; ⌘↵ copies; ⌘P pins; ⌘⌫ deletes.
import SwiftUI

struct ClipboardScreen: View {
  let launcher: Launcher

  var body: some View {
    let rows = launcher.rows
    VStack(spacing: 0) {
      if !launcher.trusted { AccessHint() }
      if rows.isEmpty {
        Empty(text: launcher.st.query.isEmpty ? "Noch nichts kopiert. Was du kopierst, steht hier." : "Nichts gefunden.")
      } else {
        HStack(spacing: 0) {
          ClipList(launcher: launcher).frame(width: 300)
          Rectangle().fill(M.hair).frame(width: 1)
          if case .clip(let c) = launcher.selected { ClipPreview(item: c, store: launcher.clipStore) } else { Spacer() }
        }
        .frame(height: 380)
      }
    }
  }
}

struct ClipList: View {
  let launcher: Launcher
  var body: some View {
    let rows = launcher.rows
    let sel = min(launcher.st.sel, max(0, rows.count - 1))
    ScrollViewReader { proxy in
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          ForEach(Array(rows.enumerated()), id: \.element.id) { i, row in
            if case .clip(let c) = row {
              if i == 0, c.pinned { SectionLabel(text: "Angeheftet") }
              if !c.pinned, i == 0 || { if case .clip(let p) = rows[i - 1] { p.pinned } else { false } }() { SectionLabel(text: "Verlauf") }
              ClipRow(item: c, on: i == sel, store: launcher.clipStore)
                .id(row.id)
                .contentShape(Rectangle())
                .onTapGesture { launcher.click(i) }
                .onHover { if $0 { launcher.st.sel = i } }
            }
          }
        }
        .padding(6)
      }
      .scrollIndicators(.never)
      .onChange(of: sel) { proxy.scrollTo(rows.indices.contains(sel) ? rows[sel].id : nil) }
    }
  }
}

struct ClipRow: View {
  let item: ClipItem
  let on: Bool
  let store: ClipboardStore
  var body: some View {
    HStack(spacing: 10) {
      ClipMark(item: item, store: store).frame(width: 18, height: 18)
      Text(Self.title(item)).font(M.title).foregroundStyle(M.ink).lineLimit(1).truncationMode(.tail)
      Spacer(minLength: 6)
      if item.pinned {
        Image(systemName: "pin.fill").font(.system(size: 10)).foregroundStyle(M.muted).accessibilityLabel("Angeheftet")
          .transition(.scale(scale: 0.25).combined(with: .opacity).combined(with: .blur))
      }
      Text(shortTime(item.created)).font(M.mono).foregroundStyle(M.muted)
    }
    .padding(.horizontal, 8)
    .frame(height: M.row)
    .animation(.spring(duration: 0.3, bounce: 0), value: item.pinned)
    .background(on ? M.sel : .clear, in: RoundedRectangle(cornerRadius: M.rowRadius, style: .continuous))
  }

  static func title(_ c: ClipItem) -> String {
    switch c.kind {
    case .text: c.text.split(whereSeparator: \.isNewline).first.map { $0.trimmingCharacters(in: .whitespaces) } ?? c.text
    case .image: "Bild"
    case .file: c.files.count == 1 ? (c.files[0] as NSString).lastPathComponent : "\(c.files.count) Dateien"
    case .color: c.text
    }
  }
}

struct ClipMark: View {
  let item: ClipItem
  let store: ClipboardStore
  var body: some View {
    switch item.kind {
    case .image:
      if let url = store.imageURL(item), let img = NSImage(contentsOf: url) {
        Image(nsImage: img).resizable().scaledToFill().frame(width: 18, height: 18).clipShape(RoundedRectangle(cornerRadius: 3))
          .overlay(RoundedRectangle(cornerRadius: 3).strokeBorder(M.outline))
      } else { Image(systemName: "photo").foregroundStyle(M.ink2) }
    case .file: AppIcon(path: item.files.first, size: 18)
    case .color, .text:
      if let c = item.color {
        Circle().fill(Color(nsColor: c.nsColor)).frame(width: 14, height: 14).overlay(Circle().strokeBorder(M.outline))
      } else {
        Image(systemName: "text.alignleft").font(.system(size: 12, weight: .medium)).foregroundStyle(M.ink2)
      }
    }
  }
}

struct ClipPreview: View {
  let item: ClipItem
  let store: ClipboardStore
  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Group {
        switch item.kind {
        case .text:
          if let c = item.color { swatch(c) } else {
            ScrollView { Text(item.text).font(M.body).foregroundStyle(M.ink).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }
          }
        case .color: if let c = item.color { swatch(c) }
        case .image:
          if let url = store.imageURL(item), let img = NSImage(contentsOf: url) {
            Image(nsImage: img).resizable().scaledToFit().frame(maxWidth: .infinity, maxHeight: .infinity)
              .clipShape(RoundedRectangle(cornerRadius: 6)).overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(M.outline))
          }
        case .file:
          ScrollView {
            VStack(alignment: .leading, spacing: 8) {
              ForEach(item.files, id: \.self) { f in
                HStack(spacing: 8) {
                  AppIcon(path: f, size: 28)
                  VStack(alignment: .leading, spacing: 1) {
                    Text((f as NSString).lastPathComponent).font(M.title).foregroundStyle(M.ink).lineLimit(1)
                    Text((f as NSString).deletingLastPathComponent).font(M.meta).foregroundStyle(M.muted).lineLimit(1).truncationMode(.middle)
                  }
                }
              }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
          }
        }
      }
      .frame(maxHeight: .infinity, alignment: .top)
      Rectangle().fill(M.hair).frame(height: 1).padding(.vertical, 10)
      Text(meta).font(M.meta.monospacedDigit()).foregroundStyle(M.muted).lineLimit(1)
    }
    .padding(M.inset)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  private func swatch(_ c: ColorValue) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color(nsColor: c.nsColor)).frame(height: 120)
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(M.outline))
      Text(c.hex).font(.system(size: 13, weight: .medium, design: .monospaced)).foregroundStyle(M.ink).textSelection(.enabled)
      Text(c.rgb).font(.system(size: 12, design: .monospaced)).foregroundStyle(M.ink2).textSelection(.enabled)
    }
  }

  private var meta: String {
    var parts: [String] = []
    if let a = item.app { parts.append("Aus \(a)") }
    parts.append(shortTime(item.created))
    switch item.kind {
    case .text: parts.append("\(item.text.count) Zeichen")
    case .file: parts.append(item.files.count == 1 ? "1 Datei" : "\(item.files.count) Dateien")
    case .image:
      if let url = store.imageURL(item), let rep = NSImageRep(contentsOf: url) { parts.append("\(rep.pixelsWide) × \(rep.pixelsHigh)") }
    case .color: break
    }
    return parts.joined(separator: " · ")
  }
}
