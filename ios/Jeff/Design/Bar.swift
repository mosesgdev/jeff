// The app's frame on the overviews (DESIGN.md §12 "iPhone"): on top the round menu button (the Seitenleiste,
// Views/Side.swift) and, outside the start page, a glass bubble with the page's title and its numbers; a soft glow from
// the top in the chosen Bereich's colour; at the bottom Jeff, Eingang and Buzz straight on the page: no capsule, no glass,
// no line, only the chosen one on a flat neutral pill (Alex, 29 Dec). On the start page and in a Bereich Jeff's field
// stands over them. Pushed screens (chats, lists) have neither: their own head and composer take the place.
import SwiftUI

/// Where the app stands: the tab, the chosen Bereich (nil = the start page), the Seitenleiste, the settings sheet.
@MainActor @Observable final class AppNav {
  /// 0 Jeff, 1 Eingang, 2 Buzz, 3 Mail (from the Seitenleiste).
  var tab = 0
  var area: String? { didSet { if area != oldValue { project = nil; if follows { start.place = home; if area != nil { start.ghost = false } } } } }
  /// The project the shown Bereich is narrowed to (nil = the whole Bereich); a new session starts there.
  var project: String? { didSet { if project != oldValue, area != nil, follows { start.place = home } } }
  /// The field stands on the chosen Bereich's page and writes there. In a wide iPad window it does not: `area` is the
  /// Sessions list's there, the field keeps Alex's own pick.
  var follows = true
  /// Where the field writes as long as Alex picks nothing himself.
  var home: StartDraft.Place { follows ? area.map { .area($0, project) } ?? .auto : .auto }
  /// The Seitenleiste is out.
  var side = false
  var settings = false
  /// The Kalender (with Planen), full screen over everything.
  var calendar = false
  /// What Home is asked to do next (it owns the navigation stack).
  var go: Go?
  /// The field's words, files and place.
  let start = StartDraft()
  /// The Eingang's chosen item and what is open over it, in both layouts of an iPad window.
  let ein = EinNav()
  enum Go: Equatable { case overview, newSession, ask, project(ProjectPlace), session(String), started(String), loose }

  /// Jeff: back to where he stood; from there (a Bereich) to the start page.
  func tapJeff() {
    side = false
    if tab != 0 { tab = 0 } else { area = nil; go = .overview }
  }
  /// Eingang, Buzz or Mail.
  func tapTab(_ i: Int) { side = false; if i == 0 { tapJeff() } else { tab = i } }
  /// Jeff's chat with the keyboard up ("Jeff fragen", the Seitenleiste).
  func ask() { side = false; tab = 0; go = .ask }
  /// A new session: the field with the keyboard up, in the chosen Bereich or project.
  func newSession() { side = false; tab = 0; go = .newSession }
  /// A Bereich from the Seitenleiste; nil = the start page.
  func pick(_ id: String?) { area = id; side = false; tab = 0; go = .overview }
  /// A coordinator: over its Bereich's page, so back leads there.
  func pick(_ p: ProjectPlace) { pick(p.area); go = .project(p) }
  /// A session from the Seitenleiste or the start page.
  func open(_ id: String) { side = false; tab = 0; go = .session(id) }
  /// The field's session is made: it opens where Alex still waits for it.
  func started(_ id: String) { go = .started(id) }
  /// The sessions without a Bereich.
  func loose() { side = false; tab = 0; go = .loose }

  /// Where something new starts: the chosen Bereich (if the config still has it) and its project.
  func target(known: (String) -> Bool) -> NewTarget {
    guard let a = area, known(a) else { return NewTarget(area: nil, project: nil) }
    return NewTarget(area: a, project: project)
  }
}

/// The place a new session or voice chat starts in: a Bereich and maybe one of its projects; nil = Jeff without a
/// Bereich.
struct NewTarget: Equatable, Sendable {
  let area: String?
  let project: String?
}

/// The keyboard covers the page's foot (a hardware keyboard does not).
@MainActor @Observable final class Keyboard {
  static let shared = Keyboard()
  private(set) var up = false
  private init() {
    NotificationCenter.default.addObserver(forName: UIResponder.keyboardWillChangeFrameNotification, object: nil, queue: .main) { n in
      guard let f = n.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
      MainActor.assumeIsolated {
        let h = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.screen.bounds.height }.max() ?? f.maxY
        Keyboard.shared.set(h - f.minY > 120)
      }
    }
    NotificationCenter.default.addObserver(forName: UIResponder.keyboardWillHideNotification, object: nil, queue: .main) { _ in MainActor.assumeIsolated { Keyboard.shared.set(false) } }
  }
  func set(_ on: Bool) { if up != on { up = on } }
}

// MARK: - Head

/// The overview's head: the menu button (pushed or in a project: back), the title bubble, then the page's own button.
struct RootHeader<Trailing: View>: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  var back: (() -> Void)? = nil
  var backLabel = "Zurück"
  var tile: AnyView? = nil
  let title: String
  /// The second line (the shared counts, Mail's folder); none when there is nothing to say.
  var sub: Text? = nil
  @ViewBuilder var trailing: () -> Trailing
  @Environment(\.pad) private var pad

  var body: some View {
    if pad { PadHead(title: title, sub: sub) } else { bubble }
  }
  private var bubble: some View {
    HStack(spacing: T.gap) {
      if let back { RoundButton(icon: "chevron.left", label: backLabel, action: back) } else { SideButton() }
      if !title.isEmpty { HeadBubble(tile: tile, title: title, sub: sub) }
      Spacer(minLength: 0)
      trailing()
    }
    .windowButtons(fit: true)
    .padding(.horizontal, T.pad).padding(.top, T.s1).padding(.bottom, T.s2)
    // Like the system's navigation bar it stops growing at the largest regular size: at accessibility sizes the
    // bubble would have no room left beside the round buttons. The lists below grow on.
    .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    // No ground of its own: the content is masked under it (rootFrame), so the Bereich's glow runs through the head.
  }
}

extension RootHeader where Trailing == EmptyView {
  init(back: (() -> Void)? = nil, backLabel: String = "Zurück", tile: AnyView? = nil, title: String, sub: Text? = nil) {
    self.init(back: back, backLabel: backLabel, tile: tile, title: title, sub: sub) { EmptyView() }
  }
}

/// Opens the Seitenleiste.
struct SideButton: View {
  @Environment(AppNav.self) private var nav
  var body: some View {
    Button { Keyboard.dismiss(); nav.side = true } label: {
      SideLines().stroke(T.ink, style: StrokeStyle(lineWidth: 2, lineCap: .round)).frame(width: 18, height: 7)
        .frame(width: T.round, height: T.round)
        .glassEffect(.regular.interactive(), in: Circle())
        .contentShape(Circle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Menü")
    .accessibilityHint("Sessions, Bereiche, Kalender, Mail und Suche")
  }
}
private struct SideLines: Shape {
  func path(in r: CGRect) -> Path {
    Path { p in
      p.move(to: CGPoint(x: r.minX, y: r.minY)); p.addLine(to: CGPoint(x: r.maxX, y: r.minY))
      p.move(to: CGPoint(x: r.minX, y: r.maxY)); p.addLine(to: CGPoint(x: r.minX + r.width * 0.6, y: r.maxY))
    }
  }
}
extension Keyboard {
  static func dismiss() { UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil) }
}

/// The page's title in a glass bubble: [tile] the title, below it the numbers.
struct HeadBubble: View {
  var tile: AnyView? = nil
  let title: String
  var sub: Text? = nil
  var body: some View {
    HStack(spacing: T.gap) {
      if let tile { tile }
      VStack(alignment: .leading, spacing: 0) {
        Text(title).font(.headline).foregroundStyle(T.ink).lineLimit(1).minimumScaleFactor(0.75)
        if let sub { sub.font(.subheadline).foregroundStyle(T.ink2).lineLimit(1).monospacedDigit() }
      }
    }
    .padding(.leading, tile == nil ? T.s4 : T.s2).padding(.trailing, T.s4)
    .frame(minHeight: T.round)
    .glassEffect(.regular, in: Capsule())
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isHeader)
  }
}

/// "1 braucht dich · 3 laufen · 6 neu" as one text: what waits for Alex in the "braucht dich" colour; nil when
/// nothing is open (the bubble then has no second line).
func countText(_ parts: [(text: String, blue: Bool)]) -> Text? {
  guard !parts.isEmpty else { return nil }
  return parts.enumerated().reduce(Text("")) { acc, e in
    let t = Text(e.element.text).foregroundColor(e.element.blue ? T.stNeed : T.ink2)
    return e.offset == 0 ? t : acc + Text(" · ").foregroundColor(T.ink2) + t
  }
}

/// The chosen Bereich's glow (neutral on the start page).
struct RootGlow: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  var body: some View {
    AreaGlow(color: store.area(nav.area).map { areaColor($0, in: store.config?.areas ?? []) })
  }
}

/// "Alle": Jeff's mark on a neutral tile.
struct AllTile: View {
  var size: CGFloat = 22
  var body: some View {
    JeffFace(size: size * 1.15).frame(width: size, height: size)
  }
}

/// A soft glow from the top in the Bereich's colour; neutral (barely there) without one.
struct AreaGlow: View {
  let color: Color?
  var height: CGFloat = 380
  var body: some View {
    LinearGradient(colors: [(color ?? T.ink).opacity(color == nil ? 0.05 : 0.42), .clear], startPoint: .top, endPoint: .bottom)
      .frame(height: height)
      .allowsHitTesting(false)
      .animation(.easeInOut(duration: 0.35), value: color)
  }
}

// MARK: - Bottom

/// Jeff, Eingang and Buzz, straight on the page. Only the chosen symbol is filled and stands on a flat pill.
struct NavBar: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  @Environment(\.accessibilityReduceMotion) private var still
  @Namespace private var space
  static let names = ["Jeff", "Eingang", "Buzz"]
  /// The pill; the hit area is the whole third (at least 44 pt high).
  static let pill = CGSize(width: 69, height: 45)
  static let step: CGFloat = 104
  var body: some View {
    let waits = store.count > 0
    HStack(spacing: 0) {
      ForEach(0..<3, id: \.self) { i in
        let on = nav.tab == i
        Button { withAnimation(still ? nil : .snappy(duration: 0.25)) { nav.tapTab(i) } } label: {
          NavIcon(tab: i, on: on)
            .overlay(alignment: .topTrailing) {
              if i == 1, waits { Circle().fill(T.blue).frame(width: 9, height: 9).offset(x: 9, y: -5).transition(.scale.combined(with: .opacity)) }
            }
            .frame(width: Self.pill.width, height: Self.pill.height)
            .background { if on { Capsule(style: .circular).fill(T.chip).matchedGeometryEffect(id: "pill", in: space) } }
            .frame(maxWidth: Self.step).contentShape(Rectangle())
        }
        .buttonStyle(ComposerPress())
        .accessibilityLabel(i == 1 && waits ? "Eingang, etwas wartet" : Self.names[i])
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityShowsLargeContentViewer { Text(Self.names[i]) }
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityAddTraits(.isTabBar)
  }

  /// The screen's bottom safe area (the home indicator's band); 0 on a phone with a home button.
  static var safeBottom: CGFloat {
    UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first?.safeAreaInsets.bottom ?? 0
  }
  /// From the pill to the screen's edge: clear of the home indicator, close to the edge without one.
  static var bottomGap: CGFloat { safeBottom > 0 ? 30 : T.s2 }
}

/// One of the three symbols: an outline, filled when chosen. Jeff, the tray and the bee are the design's shapes (SF Symbols
/// has no bee, and its tray is a flat dish); Jeff chosen is his own picture.
struct NavIcon: View {
  let tab: Int
  let on: Bool
  var body: some View {
    let line = StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round)
    Group {
      switch (tab, on) {
      case (0, true): JeffFace(size: 32)
      case (0, false): JeffOutline().frame(width: 28, height: 28)
      case (1, true): TrayShape(filled: true).fill(style: FillStyle(eoFill: true)).frame(width: 21, height: 21)
      case (1, false): TrayShape().stroke(style: line).frame(width: 20, height: 20)
      case (_, true): BeeFilled().fill(style: FillStyle(eoFill: true)).frame(width: 29, height: 20)
      default: BeeOutline().frame(width: 29, height: 20)
      }
    }
    .foregroundStyle(on ? T.ink : T.ink2)
    .accessibilityHidden(true)
  }
}

private extension Path {
  /// SVG's `A r r 0 large sweep x y`, as the design's symbols are written.
  mutating func svgArc(_ r: CGFloat, large: Bool, sweep: Bool, to e: CGPoint) {
    guard let s = currentPoint else { return }
    let dx = e.x - s.x, dy = e.y - s.y, d = hypot(dx, dy), h = sqrt(max(0, r * r - d * d / 4)) * (large == sweep ? 1 : -1)
    let c = CGPoint(x: (s.x + e.x) / 2 + h * dy / d, y: (s.y + e.y) / 2 - h * dx / d)
    addArc(center: c, radius: max(r, d / 2), startAngle: .radians(atan2(s.y - c.y, s.x - c.x)), endAngle: .radians(atan2(e.y - c.y, e.x - c.x)), clockwise: !sweep)
  }
  func pen(_ w: CGFloat) -> Path { strokedPath(StrokeStyle(lineWidth: w, lineCap: .round, lineJoin: .round)) }
}
private func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x, y: y) }

/// Jeff's outline (approved design, 29 Dec): the round head with two eyes under the chef's hat. The design's box: 10 4 112 112.
struct JeffOutline: Shape {
  func path(in r: CGRect) -> Path {
    var hat = Path()
    hat.move(to: pt(50, 53)); hat.addLine(to: pt(45.5, 42.5))
    hat.svgArc(12.5, large: false, sweep: true, to: pt(54, 19.5))
    hat.svgArc(16.5, large: false, sweep: true, to: pt(83.5, 20))
    hat.svgArc(14, large: false, sweep: true, to: pt(100.5, 45.5))
    hat.addLine(to: pt(96, 62)); hat.addQuadCurve(to: pt(50, 53), control: pt(73, 53)); hat.closeSubpath()
    // The head, open where the hat sits.
    hat.move(to: pt(45.5, 63)); hat.svgArc(30.5, large: true, sweep: false, to: pt(95, 71))
    var eyes = Path()
    for x in [59.0, 77] { eyes.move(to: pt(x, 74)); eyes.addLine(to: pt(x, 83)) }
    var s = hat.pen(6.2); s.addPath(eyes.pen(7))
    let k = r.width / 112
    return s.applying(CGAffineTransform(translationX: r.minX - 10 * k, y: r.minY - 4 * k).scaledBy(x: k, y: k))
  }
}

/// A rounded square with the paper's dip. 21 × 21; filled, the line is a gap.
private struct TrayShape: Shape {
  var filled = false
  func path(in r: CGRect) -> Path {
    let k = r.width / 21
    func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: r.minX + x * k, y: r.minY + y * k) }
    var dip = Path()
    dip.move(to: p(filled ? 0.8 : 0.4, 12.2)); dip.addLine(to: p(5.6, 12.2))
    dip.addCurve(to: p(10.5, 15.4), control1: p(7.4, 12.2), control2: p(7.4, 15.4))
    dip.addCurve(to: p(15.4, 12.2), control1: p(13.6, 15.4), control2: p(13.6, 12.2))
    dip.addLine(to: p(filled ? 20.2 : 20.6, 12.2))
    var s = Path(roundedRect: r, cornerRadius: 6 * k, style: .continuous)
    s.addPath(filled ? dip.strokedPath(StrokeStyle(lineWidth: 1.5 * k)) : dip)
    return s
  }
}

/// The bee's box is 466 × 309 (design/icons/logo-buzz.svg), in the middle of the frame.
private func beeBox(_ r: CGRect) -> CGAffineTransform {
  let k = min(r.width / 466, r.height / 309)
  return CGAffineTransform(translationX: r.midX - 233 * k, y: r.midY - 154.5 * k).scaledBy(x: k, y: k)
}
/// Buzz's outline (approved design, 29 Dec): two open wings, the body, eyes and stripes.
struct BeeOutline: Shape {
  func path(in r: CGRect) -> Path {
    var l = Path(roundedRect: CGRect(x: 140, y: 6, width: 186, height: 297), cornerRadius: 34)
    l.move(to: pt(140, 90)); l.svgArc(80, large: true, sweep: false, to: pt(140, 219))
    l.move(to: pt(326, 90)); l.svgArc(80, large: true, sweep: true, to: pt(326, 219))
    for y in [168.0, 236] { l.move(to: pt(196, y)); l.addLine(to: pt(270, y)) }
    var s = l.pen(25)
    for x in [202.0, 264] { s.addEllipse(in: CGRect(x: x - 21, y: 67, width: 42, height: 42)) }
    return s.applying(beeBox(r))
  }
}
/// Buzz chosen: the same bee filled, eyes and stripes are holes (even-odd).
struct BeeFilled: Shape {
  func path(in r: CGRect) -> Path {
    var s = Path(ellipseIn: CGRect(x: 0, y: 62.8, width: 183.4, height: 183.4)).union(Path(ellipseIn: CGRect(x: 282.6, y: 62.8, width: 183.4, height: 183.4)))
      .union(Path(roundedRect: CGRect(x: 128, y: 0, width: 210, height: 309), cornerRadius: 34))
    for x in [193.3, 276] { s.addEllipse(in: CGRect(x: x - 27, y: 57.4, width: 54, height: 54)) }
    for y in [157.0, 235] { s.addPath(Path(roundedRect: CGRect(x: 166, y: y, width: 137, height: 38), cornerRadius: 5)) }
    return s.applying(beeBox(r))
  }
}

/// The foot of an overview: what stands over the navigation (Jeff's field), the navigation, and the ground they fade the
/// page into. With the keyboard up the navigation goes, so the field stands right over the keys.
private struct RootFoot<F: View>: View {
  let foot: F
  @Environment(Store.self) private var store
  private var keys: Keyboard { .shared }
  var body: some View {
    let bar = !keys.up && store.steerOpen == nil
    VStack(spacing: T.s2) {
      foot
      if bar { NavBar().padding(.bottom, NavBar.bottomGap - NavBar.safeBottom).transition(.opacity) }
    }
    .frame(maxWidth: .infinity)
    // What scrolls under it fades into the ground, so no line shows half-readable beside a symbol.
    .background { FootFade().allowsHitTesting(false) }
    .animation(.easeOut(duration: 0.2), value: bar)
  }
}

/// The ground from below: solid behind the foot, soft above it.
struct FootFade: View {
  var body: some View {
    Rectangle().fill(T.ground)
      .mask {
        VStack(spacing: 0) {
          LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom).frame(height: T.s8)
          Rectangle()
        }
      }
      .padding(.top, -T.s6).ignoresSafeArea()
  }
}

extension View {
  /// An overview in the app frame: `head` (a RootHeader) on top, the navigation below, `foot` (Jeff's field) over it.
  /// The glow sits behind the content (it never tints text); the glass buttons float over what scrolls.
  func rootFrame<H: View>(@ViewBuilder head: () -> H) -> some View { modifier(RootFrame(head: head(), foot: EmptyView())) }
  func rootFrame<H: View, F: View>(@ViewBuilder head: () -> H, @ViewBuilder foot: () -> F) -> some View { modifier(RootFrame(head: head(), foot: foot())) }

  fileprivate func phoneFrame<H: View, F: View>(_ head: H, _ foot: F) -> some View {
    // What scrolls under the head fades out over `T.headFade` and is gone behind it; at rest the content starts below
    // that fade (overviewHead), so nothing unscrolled is ever washed out.
    self.mask {
      GeometryReader { g in
        VStack(spacing: 0) {
          Color.clear.frame(height: max(0, g.safeAreaInsets.top - T.headFade))
          LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom).frame(height: T.headFade)
          Rectangle()
        }
        .ignoresSafeArea()
      }
    }
    .overviewHead { head }
    .safeAreaInset(edge: .bottom, spacing: 0) { RootFoot(foot: foot) }
    .background(alignment: .top) { RootGlow().ignoresSafeArea() }
    .sideSwipe()
    .buzzPage()
  }
}

/// The frame, or in a wide iPad window only the head of the list's column (Views/PadFrame.swift).
private struct RootFrame<H: View, F: View>: ViewModifier {
  let head: H
  let foot: F
  @Environment(\.pad) private var pad
  func body(content: Content) -> some View {
    if pad {
      content.padList { head }
    } else { content.phoneFrame(head, foot) }
  }
}
