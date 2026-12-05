// DESIGN.md in SwiftUI: neutral ink on neutral surfaces, blue only where Alex is needed, the type scale
// 11/12/13/14/20/30, spacing 4/8/12/16/24/32. Values mirror web/src/ui/tokens.css.
import SwiftUI

extension Color {
  init(hex: String) {
    var v: UInt64 = 0
    Scanner(string: hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))).scanHexInt64(&v)
    self.init(red: Double((v >> 16) & 0xff) / 255, green: Double((v >> 8) & 0xff) / 255, blue: Double(v & 0xff) / 255)
  }
  static func dyn(_ light: String, _ dark: String) -> Color {
    Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(Color(hex: dark)) : UIColor(Color(hex: light)) })
  }
}

enum T {
  static let ground = Color.dyn("#f3f3f3", "#141414")
  static let stage = Color.dyn("#ffffff", "#191919")
  static let raise = Color.dyn("#ffffff", "#222222")
  static let field = Color.dyn("#f3f3f3", "#262626")
  static let ink = Color.dyn("#1c1c1c", "#f2f2f2")
  static let ink2 = Color.dyn("#666666", "#a8a8a8")
  static let ink3 = Color.dyn("#8c8c8c", "#6c6c6c")
  /// Braucht dich. Never for focus, primary buttons or decoration.
  static let blue = Color.dyn("#2563eb", "#5fa0ff")
  static let bluebg = Color.dyn("#eef4ff", "#1a2740")
  static let green = Color(hex: "#16a34a")
  static let red = Color(hex: "#dc2626")
  /// Proposed, not yet his (Jeff's drafts).
  static let tint = Color.dyn("#f6f0e4", "#3a342a")
  static let palette = ["#64748b", "#b08a4f", "#5f8f6b", "#8a6fb0", "#b0763d", "#4f7d8f", "#a35f6f"]

  static func hero() -> Font { .system(size: 30, weight: .semibold) }
  static func title() -> Font { .system(size: 20, weight: .semibold) }
  static let ui = Font.system(size: 15)
  static let body = Font.system(size: 15)
  static let rowTitle = Font.system(size: 15, weight: .medium)
  static let meta = Font.system(size: 13)
  static let micro = Font.system(size: 12, weight: .medium).monospacedDigit()
}

/// A Bereich's identity colour: config colour, else the palette by position. Never state.
func areaColor(_ area: Area?, in all: [Area]) -> Color {
  guard let area else { return T.ink3 }
  if let c = area.color { return Color(hex: c) }
  let i = all.firstIndex(of: area) ?? 0
  return Color(hex: T.palette[i % T.palette.count])
}

struct Swatch: View {
  let color: Color
  var body: some View { RoundedRectangle(cornerRadius: 3).fill(color).frame(width: 10, height: 10) }
}

struct StateDot: View {
  let state: SessionState
  let area: Color
  var body: some View {
    Circle().fill(color).frame(width: 8, height: 8)
  }
  var color: Color {
    switch state {
    case .waiting, .replied: T.blue
    case .running: area
    case .done: T.green
    case .failed: T.red
    case .idle: T.ink3
    }
  }
}

extension SessionState {
  /// The fixed status words (PRODUCT.md section 9).
  var word: String {
    switch self {
    case .waiting, .replied: "Braucht dich"
    case .running: "Läuft"
    case .done: "Fertig"
    case .failed: "Fehlgeschlagen"
    case .idle: "Ruhe"
    }
  }
}

/// "14:02", "Gestern", "Mo", "03.12." like the web app's meta lines.
func shortTime(_ d: Date) -> String {
  let cal = Calendar.current
  let f = DateFormatter()
  f.locale = Locale(identifier: "de_DE")
  if cal.isDateInToday(d) { f.dateFormat = "HH:mm" }
  else if cal.isDateInYesterday(d) { return "Gestern" }
  else if let days = cal.dateComponents([.day], from: d, to: .now).day, days < 7 { f.dateFormat = "EE" }
  else { f.dateFormat = "dd.MM." }
  return f.string(from: d)
}
