// DESIGN.md in SwiftUI (section "iPhone"): Buzz's monochrome look on pure black/white, blue only where Alex is
// needed and for his own bubble, the system type scale (Dynamic Type), spacing 4/8/12/16/24/32.
import SwiftUI

extension Color {
  init(hex: String) {
    var v: UInt64 = 0
    Scanner(string: hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))).scanHexInt64(&v)
    self.init(red: Double((v >> 16) & 0xff) / 255, green: Double((v >> 8) & 0xff) / 255, blue: Double(v & 0xff) / 255)
  }
  static func dyn(_ light: String, _ dark: String) -> Color {
    #if canImport(UIKit)
    Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(Color(hex: dark)) : UIColor(Color(hex: light)) })
    #else
    // The Mac launcher (mac/) shares these tokens: the same pair, resolved by the view's appearance.
    Color(NSColor(name: nil) { $0.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? NSColor(Color(hex: dark)) : NSColor(Color(hex: light)) })
    #endif
  }
}

enum T {
  // Buzz-like ground (Alex, 10 Dec): pure black / pure white, monochrome surfaces, SF Pro with Dynamic Type.
  // Colour stays meaning: the status colours (T.st*) and the Bereich dot, the own bubble in Buzz blue, red for destructive.
  static let ground = Color.dyn("#ffffff", "#000000")
  /// Buttons, composer, cards, sheets, initial avatars.
  static let surface = Color.dyn("#f2f2f7", "#1c1c1e")
  /// A message bubble from someone else (Jeff, T3, a person).
  static let bubble = Color.dyn("#e9e9eb", "#262628")
  /// Tiles and groups in the action sheet, chips.
  static let chip = Color.dyn("#e5e5ea", "#2c2c2e")
  static let hair = Color.dyn("#e5e5ea", "#2c2c2e")
  static let stage = surface
  static let raise = surface
  static let field = chip
  static let ink = Color.dyn("#000000", "#ffffff")
  static let ink2 = Color.dyn("#6c6c70", "#8e8e93")
  /// Quiet text: 4.7:1 on white (was #8e8e93, 3.3:1); dark keeps #8e8e93 (6.4:1 on black).
  static let ink3 = Color.dyn("#737378", "#8e8e93")
  static let ink4 = Color.dyn("#aeaeb2", "#48484a")
  /// A list row that is read / quiet (an unread one is ink, semibold).
  static let read = Color.dyn("#3c3c43", "#c7c7cc")
  /// Text on an ink-filled button.
  static let onInk = Color.dyn("#ffffff", "#000000")
  /// Alex's own message bubble (text on it is white).
  static let mine = Color(hex: "#3451d1")
  /// A project's own colour (DESIGN.md "Hierarchie"): the same palette and hash as the web (web/src/lib/projectColor.ts),
  /// so a project has the same colour on every device.
  static let projectColors = ["#5b7fbf", "#3f9484", "#b0783a", "#9064b0", "#bf5d78", "#6b8f3a", "#3b8db0", "#a2694a"]
  static func projectColor(_ id: String) -> Color {
    var h: UInt32 = 0x811c9dc5
    for u in id.utf16 { h ^= UInt32(u); h = h &* 0x01000193 }
    return Color(hex: projectColors[Int(h % UInt32(projectColors.count))])
  }
  /// Unread and Alex's own accents. Never for focus, primary buttons or decoration; a session's states use T.st*.
  static let blue = Color.dyn("#2563eb", "#5fa0ff")
  static let bluebg = Color.dyn("#eef4ff", "#14203a")
  static let green = Color(hex: "#16a34a")
  static let red = Color.dyn("#d93f3f", "#f28482")
  /// Proposed, not yet his (Jeff's drafts).
  static let tint = Color.dyn("#f6f0e4", "#3a342a")
  /// The "@Jeff" token in the steer field and in Alex's steer comments (text colour only, never a chip).
  static let mention = Color.dyn("#4f6283", "#9fb1cf")
  // Status colours (DESIGN.md "Farbe nur für Status und Bereichspunkt", Alex 21 Dec): set only here, ≥ 3:1 on
  // the card (surface) in both modes. Cards, text and grounds stay neutral; the unread blue is `blue` above.
  /// Läuft: the turning ring.
  static let stRun = Color.dyn("#2563eb", "#5fa0ff")
  /// Fertig: the check.
  static let stDone = Color.dyn("#15803d", "#4cc38a")
  /// Braucht dich / wartet auf Alex: the dot (and its count).
  static let stNeed = Color.dyn("#b45309", "#f0a63a")
  /// Fehlgeschlagen: a muted red.
  static let stFail = Color.dyn("#b5473f", "#e0807a")
  /// The Bereich dot of "Ohne Bereich".
  static let stNoArea = Color.dyn("#8e8e93", "#8e8e93")
  /// A read / quiet row's status mark (so what is new stands out).
  static let stDim = 0.55
  static let palette = ["#64748b", "#b08a4f", "#5f8f6b", "#8a6fb0", "#b0763d", "#4f7d8f", "#a35f6f"]

  static func hero() -> Font { .largeTitle.bold() }
  static func title() -> Font { .title3.weight(.semibold) }
  /// 34 bold, the overview's large title.
  static let largeTitle = Font.largeTitle.bold()
  /// 17 semibold, a section heading in an overview.
  static let section = Font.headline
  static let ui = Font.subheadline
  /// Drafts and steer comments in a card: the Mac's body size (13–14), one step under the card's text.
  static let draft = Font.subheadline
  static let body = Font.body
  static let rowTitle = Font.body
  static let meta = Font.footnote
  static let micro = Font.caption.weight(.medium).monospacedDigit()

  // Fixed measures (DESIGN.md "iPhone"). Change them here, never per view.
  static let pad: CGFloat = 16
  static let round: CGFloat = 44
  static let rowHeight: CGFloat = 44
  static let chatAvatar: CGFloat = 36
  static let headerAvatar: CGFloat = 62
  /// Home's head line: Jeff beside the count line, one row under the title (space audit, Alex 20 Dec; was 84pt alone).
  static let homeAvatar: CGFloat = 36
  static let bubbleRadius: CGFloat = 20
  static let composerHeight: CGFloat = 46
  static let composerSide: CGFloat = 36
  /// Steuern (Eingang card): the inline field's capsule and Alex's face beside it.
  static let steerHeight: CGFloat = 42
  static let steerAvatar: CGFloat = 28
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

/// "arbeitet": a dashed ring that turns (web: Spinner, .rd-spin), neutral ink by default; a session's status
/// passes `T.stRun`. Reduce Motion makes it pulse instead.
struct Spinner: View {
  var size: CGFloat = 10
  var label: String?
  var color: Color = T.ink2
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  var body: some View {
    HStack(spacing: 6) {
      TimelineView(.animation(minimumInterval: 1.0 / 30)) { ctx in
        let t = ctx.date.timeIntervalSinceReferenceDate
        let k = size / 10
        Circle()
          // 8 dashes round the ring (r 4 of 10), butt caps keep the gaps open
          .stroke(color, style: StrokeStyle(lineWidth: 1.6 * k, lineCap: .butt, dash: [1.7 * k, 1.44 * k]))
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
    if state == .running { Spinner(color: T.stRun) } else { Circle().fill(color).frame(width: 8, height: 8) }
  }
  var color: Color {
    switch state {
    case .waiting, .replied: T.stNeed
    case .running: T.stRun
    case .done: T.stDone
    case .failed: T.stFail
    case .idle: T.ink3
    }
  }
}

/// A session's state as icon + word at the end of its row, like T3's "Done": readable at a glance instead
/// of a dot. Colour carries the state (DESIGN.md "Farbe nur für Status und Bereichspunkt"): läuft blue, fertig
/// green, braucht dich amber, fehlgeschlagen muted red; a read or closed row's mark is dimmed (T.stDim).
struct StatusLabel: View {
  let session: Session
  /// What it means for Alex (Core/HomeStatus.swift); by default the session on its own. Home passes the
  /// aggregate (a parent whose child waits shows the child's need).
  var kind: HomeKind? = nil
  /// Only the mark, no word (Home rows: the title gets the width; the word stays for VoiceOver).
  var compact = false
  /// Quiet text (a session's header): 12pt regular in ink3; only the mark keeps the state's colour.
  var quiet = false
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  /// Counts this row's changes from "arbeitet" to a result (Status-Zeichen); never on first appearance.
  @State private var arrived = 0
  var body: some View {
    HStack(spacing: quiet ? 4 : 5) {
      Group {
        if k == .run { Spinner(size: 12, color: color) }
        else if case .need = k { BreathDot(color: color, still: reduceMotion) }
        else { Image(systemName: symbol).font(.system(size: quiet ? 12 : 13, weight: .semibold)).modifier(Arrival(trigger: arrived, color: color, still: reduceMotion)) }
      }
      .foregroundStyle(color)
      .opacity(dim ? T.stDim : 1)
      if !compact { Text(word).lineLimit(1).foregroundStyle(quiet ? T.ink3 : color).opacity(dim && !quiet ? T.stDim : 1) }
    }
    .font(.system(size: quiet ? 12 : 13, weight: quiet ? .regular : .medium))
    .fixedSize()
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(word)
    .onChange(of: k) { was, now in
      if was == .run, [.neu, .seen, .off].contains(now), session.state != .idle { arrived += 1 }
    }
  }
  private var k: HomeKind {
    if let kind { return kind }
    let o = HomeStatus.own(session)
    // A seen answer and a closed one are both "Fertig" (one word, the same check), an old failure "Fehlgeschlagen".
    if o == .off { return session.state == .replied ? .seen : .off }
    return o
  }
  private var word: String { k == .off && session.state == .failed ? "Fehlgeschlagen" : k.word }
  private var symbol: String {
    switch k {
    case .neu, .seen, .off: session.state == .failed ? "xmark.circle" : "checkmark.circle"
    default: "circle"
    }
  }
  /// One colour per state (T.st*): "Bereit" stays neutral.
  private var color: Color {
    switch k {
    case .need: T.stNeed
    case .run: T.stRun
    case .neu, .seen: T.stDone
    case .off where session.state != .failed: T.stDone
    case .rest, .off: session.state == .failed ? T.stFail : T.ink3
    }
  }
  /// Read or settled (gesehen, fertig, bereit): the mark at 55 %, so a new answer, a running and a waiting row stand out.
  /// Not in a session's own header (`quiet`).
  private var dim: Bool {
    if quiet { return false }
    switch k { case .seen, .off, .rest: return true; default: return false }
  }
}

/// Freigabe-Atem (after Diri's approval breath, as the web's components.css rd-breathe): what waits for Alex breathes,
/// 5.2 s a breath from full to 55 % and back, the dot only. Still with Reduce Motion.
struct BreathDot: View {
  let color: Color
  var still = false
  @State private var low = false
  var body: some View {
    Circle().fill(color).frame(width: 7, height: 7).frame(width: 13, height: 13)
      .opacity(low ? 0.55 : 1)
      .onAppear {
        guard !still else { return }
        withAnimation(.easeInOut(duration: 2.6).repeatForever(autoreverses: true)) { low = true }
      }
      .onChange(of: still) { if still { low = false } }
  }
}

/// Status-Zeichen (after Diri's row marks, as the web's ui.tsx Arrive): when a row turns from "arbeitet" into its
/// result, the ring's nine dots gather into the middle (0.26 s) and the result swells in from 0.22 s (0.30 s): 0.52 s,
/// once per `trigger`. At rest (and with Reduce Motion) the mark stands as it is.
struct Arrival: ViewModifier {
  let trigger: Int
  let color: Color
  var still = false
  private struct Mark { var scale = 1.0, opacity = 1.0, blur = 0.0 }
  func body(content: Content) -> some View {
    if still || trigger == 0 { content } else {
      // A new identity per arrival: the animators play once as it appears. Their start and end are the rest pose
      // (mark whole, dots gone), so nothing depends on whether a finished animator keeps its last value.
      content
        .keyframeAnimator(initialValue: Mark(), repeating: false) { v, m in
          v.scaleEffect(m.scale).opacity(m.opacity).blur(radius: m.blur)
        } keyframes: { _ in
          KeyframeTrack(\.scale) { MoveKeyframe(0.25); LinearKeyframe(0.25, duration: 0.22); CubicKeyframe(1, duration: 0.30) }
          KeyframeTrack(\.opacity) { MoveKeyframe(0); LinearKeyframe(0, duration: 0.22); CubicKeyframe(1, duration: 0.30) }
          KeyframeTrack(\.blur) { MoveKeyframe(4); LinearKeyframe(4, duration: 0.22); CubicKeyframe(0, duration: 0.30) }
        }
        .overlay {
          ZStack {
            ForEach(0..<9, id: \.self) { i in
              let a = Double(i) * .pi / 4, r: Double = i == 8 ? 0 : 4.8
              Circle().fill(color).frame(width: 2, height: 2)
                .keyframeAnimator(initialValue: 1.0, repeating: false) { v, p in
                  v.offset(x: cos(a) * r * (1 - p), y: sin(a) * r * (1 - p)).scaleEffect(1 - 0.5 * p).opacity(1 - p)
                } keyframes: { _ in
                  MoveKeyframe(0.0)
                  CubicKeyframe(1.0, duration: 0.26)
                }
            }
          }
          .allowsHitTesting(false)
        }
        .id(trigger)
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
