// The Mac's tokens (DESIGN.md §4–6, the web app's tokens.css and the Spotlight's spotlight.css): the launcher sits
// beside the Electron Spotlight and looks like it. Colours resolve per appearance (Color.dyn from the shared
// Theme.swift); blue (T.blue) only for what waits for Alex.
import AppKit
import SwiftUI

enum M {
  static let card = Color.dyn("#ffffff", "#222222")
  static let field = Color.dyn("#f3f3f3", "#262626")
  static let ink = Color.dyn("#1c1c1c", "#f2f2f2")
  static let ink2 = Color.dyn("#666666", "#a8a8a8")
  /// Quiet text that must stay ≥ 4.5:1 on the card and on the selection (spotlight.css --sp-muted).
  static let muted = Color.dyn("#5c5c5c", "#a8a8a8")
  static let ink3 = Color.dyn("#8c8c8c", "#6c6c6c")
  static let hair = Color(NSColor(name: nil) { $0.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? NSColor(white: 1, alpha: 0.09) : NSColor(white: 0, alpha: 0.08) })
  /// The selected row: 8% ink, 10% white in dark.
  static let sel = Color(NSColor(name: nil) { $0.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? NSColor(white: 1, alpha: 0.10) : NSColor(white: 0, alpha: 0.08) })
  /// Picture edges: pure black 10% / pure white 10%, never a tinted neutral.
  static let outline = Color(NSColor(name: nil) { $0.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? NSColor(white: 1, alpha: 0.10) : NSColor(white: 0, alpha: 0.10) })
  /// Braucht dich, a step darker than the shared T.blue so the word stays ≥ 4.5:1 on the selected row too
  /// (#2152e0 on #ebebeb 5.3:1, #74adff on #383838 5.1:1).
  static let blue = Color.dyn("#2152e0", "#74adff")
  /// The edge of a secondary button, so it stands off the selection (≥ 3:1 there, non-text).
  static let edge = Color.dyn("#767676", "#8a8a8a")
  static let bluebg = Color.dyn("#eef4ff", "#14203a")
  static let red = T.red
  /// The usage strip: ring track, used, and from 80 % (ring; its number darker on light, ≥ 4.5:1).
  static let track = Color.dyn("#e4e4e4", "#3a3a3a")
  static let ok = Color.dyn("#16a34a", "#4cc38a")
  static let hot = Color.dyn("#e07a10", "#f5a54a")
  static let hotText = Color.dyn("#a84a00", "#f5a54a")

  // Type (DESIGN.md §5: 11 micro · 12 meta · 13 body · 14 UI · 20 title).
  static let input = Font.system(size: 20, weight: .regular)
  static let title = Font.system(size: 13, weight: .medium)
  static let body = Font.system(size: 13)
  static let meta = Font.system(size: 12)
  static let label = Font.system(size: 11, weight: .medium)
  static let mono = Font.system(size: 11, weight: .medium).monospacedDigit()

  // Measures (DESIGN.md "Spotlight"): one 14px inset, card radius 12 = row radius 6 + list padding 6.
  static let width: CGFloat = 680
  static let inset: CGFloat = 14
  static let cardRadius: CGFloat = 12
  static let rowRadius: CGFloat = 6
  static let row: CGFloat = 36
  static let needRow: CGFloat = 44
  static let statusColumn: CGFloat = 92
  static let timeColumn: CGFloat = 52
  static let listMax: CGFloat = 400
  /// Every mark (Jeff, app icon, swatch, clipboard kind) sits centred in one slot, header included.
  static let markSlot: CGFloat = 24
  /// The status column's icon slot: every icon centred in it, so every word starts on one edge.
  static let statusSlot: CGFloat = 16
  /// Small controls (DESIGN.md §6: 28, hit areas at least 28).
  static let control: CGFloat = 28
}

/// Jeff at small sizes: a still of the real 3D figure with its white hat (web/src/ui/jeff-still-*.png, rendered from
/// jeffAvatar.ts by scripts/jeff-still.ts), light and dark. Never a drawing of its own.
struct JeffStill: View {
  var size: CGFloat = 16
  var body: some View {
    Image("JeffStill").resizable().interpolation(.high).scaledToFit().frame(width: size, height: size).accessibilityLabel("Jeff")
  }
}

/// A key cap: "⌘J", "⇥", "esc". The primary one is ink-filled (the action ↵ runs).
struct KeyCap: View {
  let text: String
  var primary = false
  var body: some View {
    Text(text)
      .font(.system(size: 11, weight: .semibold))
      .foregroundStyle(primary ? M.card : M.muted)
      .padding(.horizontal, 5)
      .frame(minWidth: 18, minHeight: 18)
      .background(primary ? M.ink : M.field, in: RoundedRectangle(cornerRadius: 4, style: .continuous))
  }
}

/// A hint in the footer: a word and its key. The primary hint (what ↵ does) reads first: ink, medium.
struct Hint: View {
  let label: String
  let key: String
  var primary = false
  var body: some View {
    HStack(spacing: 6) {
      Text(label).font(primary ? M.meta.weight(.medium) : M.meta).foregroundStyle(primary ? M.ink : M.muted)
      KeyCap(text: key, primary: primary)
    }
  }
}

/// Layout probes for the screenshot run (Shots.swift): frames in the panel's coordinates, recorded only then.
@MainActor enum Measure {
  static var on = false
  static var frames: [String: CGRect] = [:]
}

private struct MeasureMod: ViewModifier {
  let key: String
  func body(content: Content) -> some View {
    if Measure.on {
      content.onGeometryChange(for: CGRect.self) { $0.frame(in: .named("panel")) } action: { Measure.frames[key] = $0 }
    } else {
      content
    }
  }
}

extension View {
  func measure(_ key: String) -> some View { modifier(MeasureMod(key: key)) }
}

/// A Bereich's colour tile (identity, never state).
struct AreaSwatch: View {
  let color: Color
  var size: CGFloat = 10
  var body: some View { RoundedRectangle(cornerRadius: 3, style: .continuous).fill(color).frame(width: size, height: size) }
}

/// An app's own icon at row size.
struct AppIcon: View {
  let path: String?
  var size: CGFloat = 20
  var body: some View {
    Group {
      if let path { Image(nsImage: NSWorkspace.shared.icon(forFile: path)).resizable().interpolation(.high) }
      else { Image(systemName: "app").resizable().foregroundStyle(M.ink2) }
    }
    .frame(width: size, height: size)
  }
}

/// Blur 4 → 0 for an icon that comes or goes (with scale 0.25 → 1 and opacity), never a hard toggle.
private struct Blurred: ViewModifier {
  let radius: CGFloat
  func body(content: Content) -> some View { content.blur(radius: radius) }
}

extension AnyTransition {
  static var blur: AnyTransition { .modifier(active: Blurred(radius: 4), identity: Blurred(radius: 0)) }
}
