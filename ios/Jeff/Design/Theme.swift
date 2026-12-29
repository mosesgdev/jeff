// DESIGN.md in SwiftUI (section "iPhone"): Buzz's monochrome look on pure black/white, blue only where Alex is
// needed and for his own bubble, the system type scale (Dynamic Type), the spacing of DESIGN.md "Spacing".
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
  /// What lies over the page: Jeff's field on the start page and its sheets (Alex, 29 Dec).
  static let lift = Color.dyn("#ffffff", "#1c1c1e")
  /// A group or chip on `lift`.
  static let liftCard = Color.dyn("#f2f2f7", "#2c2c2e")
  /// A quiet button with a hairline, on a card (`out`) and on a card of a sheet (`outLift`).
  static let out = Color.dyn("#ffffff", "#2c2c2e")
  static let outLift = Color.dyn("#ffffff", "#3a3a3c")
  /// The chosen row of a list beside its page (iPad).
  static let pick = ink.opacity(0.1)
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
  /// A time at the end of a row ("14:07", "Gestern"): mono digits, so the column holds still.
  static let time = Font.footnote.monospacedDigit()
  /// A small grey tag before a title ("btw", "Bot"): mono, never blue.
  static let tag = Font.caption.weight(.medium).monospaced()
  /// The undo toast's text and its button.
  static let toast = Font.subheadline.weight(.medium)

  // Distances (DESIGN.md "Spacing"): one scale and one set of roles, the same as the web's tokens.css. The role first, a
  // step only where no role fits; never a number in a view (scripts/spacing checks it in `pnpm test`).
  static let s05: CGFloat = 2
  static let s1: CGFloat = 4
  static let s15: CGFloat = 6
  static let s2: CGFloat = 8
  static let s3: CGFloat = 12
  static let s4: CGFloat = 16
  static let s6: CGFloat = 24
  static let s8: CGFloat = 32
  /// An icon (or dot, or logo) to its text; what belongs closely together; a group; the groups in a bar.
  static let gapIcon: CGFloat = 6
  static let gapDense: CGFloat = 4
  static let gap: CGFloat = 8
  static let gapBar: CGFloat = 12
  /// Card under card; sections.
  static let gapCard: CGFloat = 16
  static let gapSec: CGFloat = 24
  /// Inside a control at its sides (small: chips and 24 to 32 pt controls), a row, a card (`C`: compact).
  static let padCtl: CGFloat = 12
  static let padCtlSm: CGFloat = 8
  static let padRowY: CGFloat = 8
  static let padRowX: CGFloat = 12
  static let padCard: CGFloat = 16
  static let padCardC: CGFloat = 12

  // Fixed measures (DESIGN.md "iPhone"). Change them here, never per view.
  /// The page margin.
  static let pad: CGFloat = 16
  /// The content edge inside the page margin: titles, section headings, row icons, empty lines and the back chevron all
  /// start at `pad + inset` (20 pt), controls with their own surface (cards, fields, glass buttons) at `pad`.
  static let inset: CGFloat = 4
  /// The fade under a floating head (overview and chat): the content starts this far below the head, so nothing rests
  /// under the fade unscrolled.
  static let headFade: CGFloat = 16
  /// Radii (DESIGN.md §6, outer = inner + gap): a small tile or code block, a card or group, a sheet's inset group.
  static let tileRadius: CGFloat = 8
  static let cardRadius: CGFloat = 12
  static let groupRadius: CGFloat = 28
  static let round: CGFloat = 44
  static let rowHeight: CGFloat = 44
  static let chatAvatar: CGFloat = 36
  static let headerAvatar: CGFloat = 62
  static let bubbleRadius: CGFloat = 20
  /// A 40 pt round control plus 4 all round: radius 24 = 20 + 4.
  static let composerHeight: CGFloat = 48
  static let composerSide: CGFloat = 36
  /// Jeff's field on the start page at rest, and the radii of what belongs to it: the field (half its height), the one
  /// card, a quiet button in it.
  static let startHeight: CGFloat = 56
  static let startCard: CGFloat = 24
  static let outRadius: CGFloat = 16
  /// A row of the start page ("Heute", "Sessions").
  static let startRow: CGFloat = 55
  /// The column of a promise's circle in the sheet "Heute"; the line between two promises starts after it.
  static let checkCol: CGFloat = 44
  /// Steuern (Eingang card): the inline field's capsule and Alex's face beside it.
  static let steerHeight: CGFloat = 42
  static let steerAvatar: CGFloat = 28

  // Room, not a step of the scale (DESIGN.md "Spacing": the iPhone's measures that stay).
  /// Beside a chat's title without an avatar: margin, round button, a gap (16 + 44 + 12).
  static let headRoom: CGFloat = 72
  /// The side a message bubble keeps free, so it reads as his or hers.
  static let bubbleRoom: CGFloat = 72
  static let bubbleRoomBuzz: CGFloat = 64
  /// The status pill, and the strip above a session's composer that is always free for it: 28 and a gap of 8.
  static let pillHeight: CGFloat = 28
  static let pillStrip: CGFloat = 36
  /// Reading width in a wide iPad window: the transcript and the composer under it.
  static let readWidth: CGFloat = 720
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

/// "Läuft": a dashed ring that turns (web: Spinner, .rd-spin), neutral ink by default; a session's status
/// passes `T.stRun`. Reduce Motion makes it pulse instead.
struct Spinner: View {
  var size: CGFloat = 10
  var label: String?
  var color: Color = T.ink2
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  var body: some View {
    HStack(spacing: T.gapIcon) {
      #if canImport(UIKit)
      // Turned by Core Animation (the render server), not by redrawing SwiftUI 30 times a second per ring: a dozen
      // running rows kept the main thread busy while nothing else happened (docs/ios-tempo.md).
      SpinRing(size: size, color: color, still: reduceMotion).frame(width: size, height: size)
      #else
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
      #endif
      if let label { Text(label).font(T.meta).foregroundStyle(T.ink2).lineLimit(1) }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(label ?? "Läuft")
  }
}

#if canImport(UIKit)
/// The Spinner's ring as a layer: the same dashes (8 round the ring, butt caps, inset a tenth), one turn in 1.1 s;
/// with Reduce Motion it stands and breathes (1.6 s). Both run as Core Animation, off the main thread.
private struct SpinRing: UIViewRepresentable {
  let size: CGFloat
  let color: Color
  let still: Bool
  func makeUIView(context: Context) -> RingView { RingView() }
  func updateUIView(_ v: RingView, context: Context) { v.set(size: size, color: UIColor(color), still: still) }

  final class RingView: UIView {
    private let ring = CAShapeLayer()
    private var color = UIColor.label
    private var look: (size: CGFloat, still: Bool)?

    override init(frame: CGRect) {
      super.init(frame: frame)
      isUserInteractionEnabled = false
      ring.fillColor = nil
      ring.lineCap = .butt
      layer.addSublayer(ring)
      registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (v: RingView, _: UITraitCollection) in v.paint() }
    }
    required init?(coder: NSCoder) { fatalError() }

    func set(size: CGFloat, color: UIColor, still: Bool) {
      self.color = color
      paint()
      if let l = look, l.size == size, l.still == still { return }
      look = (size, still)
      let k = size / 10
      ring.frame = CGRect(x: 0, y: 0, width: size, height: size)
      ring.path = UIBezierPath(ovalIn: ring.bounds.insetBy(dx: k, dy: k)).cgPath
      ring.lineWidth = 1.6 * k
      ring.lineDashPattern = [NSNumber(value: Double(1.7 * k)), NSNumber(value: Double(1.44 * k))]
      animate()
    }
    private func paint() { ring.strokeColor = color.resolvedColor(with: traitCollection).cgColor }

    private func animate() {
      ring.removeAllAnimations()
      guard let look else { return }
      if look.still {
        let a = CABasicAnimation(keyPath: "opacity")
        a.fromValue = 1; a.toValue = 0.35; a.duration = 0.8; a.autoreverses = true
        a.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        a.repeatCount = .infinity; a.isRemovedOnCompletion = false
        ring.add(a, forKey: "breathe")
      } else {
        let a = CABasicAnimation(keyPath: "transform.rotation.z")
        a.fromValue = 0; a.toValue = 2 * Double.pi; a.duration = 1.1
        a.repeatCount = .infinity; a.isRemovedOnCompletion = false
        ring.add(a, forKey: "turn")
      }
    }
    // Back on screen (scrolled in, the app in front again): the system may have dropped the animation.
    override func didMoveToWindow() {
      super.didMoveToWindow()
      if window != nil, ring.animationKeys() == nil { animate() }
    }
  }
}
#endif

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
  var body: some View {
    StatusMark(kind: k, failed: session.state == .failed, compact: compact, quiet: quiet, arrives: session.state != .idle)
  }
  private var k: HomeKind {
    if let kind { return kind }
    let o = HomeStatus.own(session)
    // A seen answer and a closed one are both "Fertig" (one word, the same check), an old failure "Fehlgeschlagen".
    if o == .off { return session.state == .replied ? .seen : .off }
    return o
  }
}

/// The one status mark of the app (rows, heads, Bereich lines): a kind's icon and word. StatusLabel feeds it a
/// session; a list of Bereiche feeds it an aggregate (`.need`, `.run`).
struct StatusMark: View {
  let kind: HomeKind
  /// A finished session that failed: "Fehlgeschlagen" with ✕ in red.
  var failed = false
  var compact = false
  var quiet = false
  /// Plays Status-Zeichen when the kind turns from "Läuft" into a result.
  var arrives = true
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  /// When this row last turned from "arbeitet" into a result (Status-Zeichen); nil at rest and on first appearance.
  @State private var arrivedAt: Date?
  var body: some View {
    let k = kind
    HStack(spacing: quiet ? T.gapDense : T.gapIcon) {
      Group {
        if k == .run { Spinner(size: 12, color: color) }
        else if case .need = k { BreathDot(color: color, still: reduceMotion) }
        else { Image(systemName: symbol).font(.system(size: quiet ? 12 : 13, weight: .semibold)).modifier(Arrival(at: reduceMotion ? nil : arrivedAt, color: color)) }
      }
      .foregroundStyle(color)
      .opacity(dim ? T.stDim : 1)
      if !compact { Text(word).lineLimit(1).foregroundStyle(quiet ? T.ink3 : color).opacity(dim && !quiet ? T.stDim : 1) }
    }
    .font(quiet ? .caption : .footnote.weight(.medium))
    .fixedSize()
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(word)
    .onChange(of: k) { was, now in
      if was == .run, [.neu, .seen, .off].contains(now), arrives { arrivedAt = Date() }
    }
    // Back at rest after the 0.52 s, whatever happened meanwhile (scrolled away, app in the background): the mark
    // never stays half drawn.
    .task(id: arrivedAt) {
      guard arrivedAt != nil else { return }
      try? await Task.sleep(for: .seconds(Arrival.duration + 0.1))
      arrivedAt = nil
    }
    .onDisappear { arrivedAt = nil }
  }
  private var word: String { kind == .off && failed ? "Fehlgeschlagen" : kind.word }
  private var symbol: String {
    switch kind {
    case .neu, .seen, .off: failed ? "xmark.circle" : "checkmark.circle"
    default: "circle"
    }
  }
  /// One colour per state (T.st*): "Bereit" stays neutral.
  private var color: Color {
    switch kind {
    case .need: T.stNeed
    case .run: T.stRun
    case .neu, .seen: T.stDone
    case .off where !failed: T.stDone
    case .rest, .off: failed ? T.stFail : T.ink3
    }
  }
  /// Read or settled (gesehen, fertig, bereit): the mark at 55 %, so a new answer, a running and a waiting row stand out.
  /// Not in a session's own header (`quiet`).
  private var dim: Bool {
    if quiet { return false }
    switch kind { case .seen, .off, .rest: return true; default: return false }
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

/// Status-Zeichen (after Diri's row marks, as the web's ui.tsx Arrive): when a row turns from "Läuft" into its
/// result, the ring's nine dots gather into the middle (0.26 s) and the result swells in from 0.22 s (0.30 s): 0.52 s.
/// Drawn from the clock, not from an animator's state: whenever it is drawn after the 0.52 s (scrolled back, back from
/// the background, a re-render) it is the plain mark. A keyframe animator interrupted mid-way kept the dots and a
/// faded mark on screen ("Fertig" with a dotted ring that looked like loading).
struct Arrival: ViewModifier {
  /// When the result arrived; nil = at rest (and always with Reduce Motion).
  let at: Date?
  let color: Color
  static let duration = 0.52
  func body(content: Content) -> some View {
    if let at, Date().timeIntervalSince(at) < Self.duration {
      TimelineView(.animation) { ctx in
        let e = ctx.date.timeIntervalSince(at)
        // The mark: hidden until 0.22 s, then 0.30 s easing in (scale .25 → 1, blur 4 → 0).
        let m = Self.ease(min(max((e - 0.22) / 0.30, 0), 1))
        // The dots: 0.26 s from the ring into the middle.
        let p = Self.ease(min(max(e / 0.26, 0), 1))
        content
          .scaleEffect(0.25 + 0.75 * m).opacity(m).blur(radius: 4 * (1 - m))
          .overlay {
            ZStack {
              ForEach(0..<9, id: \.self) { i in
                let a = Double(i) * .pi / 4, r: Double = i == 8 ? 0 : 4.8
                Circle().fill(color).frame(width: 2, height: 2)
                  .offset(x: cos(a) * r * (1 - p), y: sin(a) * r * (1 - p)).scaleEffect(1 - 0.5 * p).opacity(1 - p)
              }
            }
            .allowsHitTesting(false)
          }
      }
    } else {
      content
    }
  }
  private static func ease(_ x: Double) -> Double { 1 - pow(1 - x, 3) }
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

/// The switch (DESIGN.md "Schalter", Alex 23 Dec: "an und aus auf einen Blick"): on is a track filled with ink and a
/// knob in the ground colour, off an empty grey track with a white knob, in light and dark (the system switch tinted
/// with ink was white on white in dark). Ink, not a colour: colour is for status only.
struct InkSwitch: ToggleStyle {
  func makeBody(configuration: Configuration) -> some View { InkSwitchBody(configuration: configuration) }
}
private struct InkSwitchBody: View {
  let configuration: ToggleStyleConfiguration
  @Environment(\.isEnabled) private var enabled
  var body: some View {
    let on = configuration.isOn
    HStack(spacing: T.gapBar) {
      configuration.label
      Spacer(minLength: T.gap)
      Capsule()
        .fill(on ? T.ink : Color(.systemFill))
        .frame(width: 51, height: 31)
        .overlay(alignment: on ? .trailing : .leading) {
          Circle().fill(on ? T.onInk : .white).shadow(color: .black.opacity(0.18), radius: 2, y: 1).padding(T.s05)
        }
        .animation(.snappy(duration: 0.2), value: on)
        .contentShape(Rectangle().inset(by: -8))
        .onTapGesture { if enabled { configuration.isOn.toggle() } }
        .opacity(enabled ? 1 : 0.45)
    }
    .accessibilityRepresentation { Toggle(isOn: configuration.$isOn) { configuration.label } }
  }
}
