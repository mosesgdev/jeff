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
  static let ink4 = Color.dyn("#a3a3a3", "#5e5e5e")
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

/// "arbeitet": a dashed ring in neutral ink that turns (web: Spinner, .rd-spin). Reduce Motion makes it
/// pulse instead. Blue stays for "Braucht dich".
struct Spinner: View {
  var size: CGFloat = 10
  var label: String?
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  var body: some View {
    HStack(spacing: 6) {
      TimelineView(.animation(minimumInterval: 1.0 / 30)) { ctx in
        let t = ctx.date.timeIntervalSinceReferenceDate
        let k = size / 10
        Circle()
          // 8 dashes round the ring (r 4 of 10), butt caps keep the gaps open
          .stroke(T.ink2, style: StrokeStyle(lineWidth: 1.6 * k, lineCap: .butt, dash: [1.7 * k, 1.44 * k]))
          .padding(k)
          .frame(width: size, height: size)
          .rotationEffect(.degrees(reduceMotion ? 0 : t.truncatingRemainder(dividingBy: 1.1) / 1.1 * 360))
          .opacity(reduceMotion ? 0.675 + 0.325 * cos(2 * .pi * t / 1.6) : 1)
      }
      .frame(width: size, height: size)
      if let label { Text(label).font(T.meta).foregroundStyle(T.ink2).lineLimit(1) }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(label ?? "arbeitet")
  }
}

struct StateDot: View {
  let state: SessionState
  let area: Color
  var body: some View {
    if state == .running { Spinner() } else { Circle().fill(color).frame(width: 8, height: 8) }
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

/// A session's state as icon + word at the end of its row, like T3's "Done": readable at a glance instead
/// of a dot. Blue stays for what needs Alex (a question or approval).
struct StatusLabel: View {
  let session: Session
  var body: some View {
    HStack(spacing: 5) {
      if session.state == .running { Spinner(size: 12) }
      else { Image(systemName: symbol).font(.system(size: 13, weight: .semibold)) }
      Text(word).lineLimit(1)
    }
    .font(.system(size: 13, weight: .medium))
    .foregroundStyle(color)
    .fixedSize()
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(word)
  }
  private var word: String {
    switch session.state {
    case .running: "arbeitet"
    case .replied: "Fertig"
    case .waiting: session.isApproval ? "Freigabe" : "Braucht dich"
    case .done: "Erledigt"
    case .failed: "Fehlgeschlagen"
    case .idle: "Bereit"
    }
  }
  private var symbol: String {
    switch session.state {
    case .replied, .done: "checkmark.circle"
    case .waiting: session.isApproval ? "hand.raised.circle" : "questionmark.circle"
    case .failed: "xmark.circle"
    case .idle, .running: "circle"
    }
  }
  private var color: Color {
    switch session.state {
    case .replied: T.green
    case .waiting: T.blue
    case .failed: T.red
    case .running: T.ink2
    case .done, .idle: T.ink3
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
