// The app's frame on the four overviews (DESIGN.md §12 "iPhone"): on top a glass bubble with the page's title and its
// numbers (in a project a round back button before it and the project's tile in it), the Kalender (or the page's own
// "…"), the bell and Alex's face; a soft glow from the top in the chosen Bereich's colour; at the bottom a Liquid
// Glass capsule (the Bereich button with its tile and ⌃⌄ where the Jeff tab was, then Eingang, Buzz and Mail as icons)
// and a round glass plus beside it. The Bereich menu opens upwards from the capsule, the plus menu ("Neu") from the
// plus; never both at once. Pushed screens (chats, lists) have neither: their own head and composer take the place.
import SwiftUI

/// Where the app stands: the tab, the chosen Bereich (nil = Alle), the open menus, the settings sheet.
@MainActor @Observable final class AppNav {
  var tab = 0
  var area: String? { didSet { if area != oldValue { project = nil } } }
  /// The project the shown Bereich is narrowed to (nil = the whole Bereich); the plus starts the session there.
  var project: String?
  /// The Bereich menu (over the capsule) and the plus menu ("Neu"): at most one is open.
  var menu = false
  var plusMenu = false
  var settings = false
  /// The Kalender (with Planen), full screen over everything.
  var calendar = false
  /// What Home is asked to do next (it owns the navigation stack): back to its overview, a new session, Jeff's chat.
  var go: Go?
  /// The Eingang's chosen item and what is open over it, in both layouts of an iPad window.
  let ein = EinNav()
  enum Go: Equatable { case overview, newSession, ask, project(ProjectPlace) }

  /// The Bereich button: on the overview it opens (or closes) the Bereich menu; from Eingang, Buzz or Mail the first
  /// tap only leads back to the chosen Bereich's overview, the next one opens the menu.
  func tapArea() {
    plusMenu = false
    if tab != 0 { tab = 0; menu = false; go = .overview } else { menu.toggle() }
  }
  /// Eingang, Buzz or Mail.
  func tapTab(_ i: Int) { tab = i; menu = false; plusMenu = false }
  /// The plus: its menu opens or closes (the Bereich menu closes).
  func tapPlus() { menu = false; plusMenu.toggle() }
  /// A long press on the plus (and "Jeff fragen"): Jeff's main chat with the keyboard up.
  func ask() { menu = false; plusMenu = false; tab = 0; go = .ask }
  /// "Neue Session" in the plus menu: on Home, in the chosen Bereich or project (Jeff without one under "Alle").
  func newSession() { menu = false; plusMenu = false; tab = 0; go = .newSession }
  /// A Bereich from the menu: its overview.
  func pick(_ id: String?) { area = id; menu = false; plusMenu = false; tab = 0; go = .overview }
  /// A coordinator from the menu: over its Bereich's overview, so back leads there.
  func pick(_ p: ProjectPlace) { pick(p.area); go = .project(p) }
  func closeMenus() { menu = false; plusMenu = false }

  /// Where something new starts: the chosen Bereich (if the config still has it) and its project.
  func target(known: (String) -> Bool) -> NewTarget {
    guard let a = area, known(a) else { return NewTarget(area: nil, project: nil) }
    return NewTarget(area: a, project: project)
  }
}

/// The place a new session or voice chat starts in: a Bereich and maybe one of its projects; nil = Jeff without a
/// Bereich (under "Alle").
struct NewTarget: Equatable, Sendable {
  let area: String?
  let project: String?
}

// MARK: - Head

/// The overview's head: [back] the title bubble, then the page's button (Kalender by default), the bell and the face.
struct RootHeader<Trailing: View>: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  var back: (() -> Void)? = nil
  var backLabel = "Zurück"
  var tile: AnyView? = nil
  let title: String
  /// The second line (the shared counts, Mail's folder); none when there is nothing to say.
  var sub: Text? = nil
  /// Bell and face (the root overviews); off on a pushed page.
  var root = true
  @ViewBuilder var trailing: () -> Trailing
  @Environment(\.pad) private var pad

  var body: some View {
    if pad { PadHead(title: title, sub: sub) } else { bubble }
  }
  private var bubble: some View {
    HStack(spacing: T.gap) {
      if let back {
        Button { nav.closeMenus(); back() } label: { RoundIcon(icon: "chevron.left") }
          .buttonStyle(.plain)
          .accessibilityLabel(backLabel)
      }
      HeadBubble(tile: tile, title: title, sub: sub)
      Spacer(minLength: 0)
      trailing()
      if root {
        Button { nav.closeMenus(); nav.tapTab(1) } label: {
          Image(systemName: "bell").font(.system(size: 17, weight: .semibold)).foregroundStyle(T.ink)
            .frame(width: T.round, height: T.round)
            .glassEffect(.regular.interactive(), in: Circle())
            .overlay(alignment: .topTrailing) {
              if store.count > 0 { Circle().fill(T.blue).frame(width: 9, height: 9).offset(x: -9, y: 9) }
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(store.count > 0 ? "Braucht dich: \(store.count)" : "Eingang")
        Button { nav.closeMenus(); nav.settings = true } label: { ProfileFace(size: T.round) }
          .buttonStyle(.plain)
          .accessibilityLabel("Einstellungen")
      }
    }
    .windowButtons(fit: true)
    .padding(.horizontal, T.pad).padding(.top, T.s1).padding(.bottom, T.s2)
    // Like the system's navigation bar it stops growing at the largest regular size: at accessibility sizes the
    // bubble would have no room left beside the round buttons. The lists below grow on.
    .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    // No ground of its own: the content is masked under it (rootFrame), so the Bereich's glow runs through the head.
  }
}

extension RootHeader where Trailing == CalendarButton {
  init(back: (() -> Void)? = nil, backLabel: String = "Zurück", tile: AnyView? = nil, title: String, sub: Text? = nil, root: Bool = true) {
    self.init(back: back, backLabel: backLabel, tile: tile, title: title, sub: sub, root: root) { CalendarButton() }
  }
}

/// The Kalender (and Planen), full screen.
struct CalendarButton: View {
  @Environment(AppNav.self) private var nav
  var body: some View {
    Button { nav.closeMenus(); nav.calendar = true } label: { RoundIcon(icon: "calendar") }
      .buttonStyle(.plain)
      .accessibilityLabel("Kalender")
  }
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

/// The chosen Bereich's glow (neutral for "Alle").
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

/// A soft glow from the top in the Bereich's colour; neutral (barely there) for "Alle".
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

// MARK: - Menus

/// An open menu dims the page (a tap closes it). The panels hang on the capsule (`BottomBar`), so they lie over the
/// fade under it; the capsule and the plus stay bright and reachable.
private struct RootMenus: View {
  @Environment(AppNav.self) private var nav
  /// Only the shown tab draws it (the four tabs lie on top of each other).
  @Environment(\.tabShown) private var shown
  var body: some View {
    ZStack {
      if shown && (nav.menu || nav.plusMenu) {
        MenuDim()
          .ignoresSafeArea()
          .onTapGesture { withAnimation(.snappy(duration: 0.2)) { nav.closeMenus() } }
          .accessibilityLabel("Schließen")
          .accessibilityAddTraits(.isButton)
          .transition(.opacity)
      }
    }
    .animation(.snappy(duration: 0.22), value: nav.menu || nav.plusMenu)
  }
}

/// The veil over the page while a menu is open.
private struct MenuDim: View {
  var body: some View { Rectangle().fill(.black.opacity(0.35)).background(.ultraThinMaterial.opacity(0.6)) }
}

/// The open panel above the capsule: the Bereich menu flush left, the plus menu flush right.
private struct MenuPanel: View {
  @Environment(AppNav.self) private var nav
  @Environment(\.tabShown) private var shown
  var body: some View {
    ZStack {
      if shown && nav.menu { AreaMenu().transition(.opacity.combined(with: .scale(scale: 0.96, anchor: .bottomLeading))) }
      if shown && nav.plusMenu { PlusMenu().transition(.opacity.combined(with: .scale(scale: 0.96, anchor: .bottomTrailing))) }
    }
    // As the bar's overlay it is offered only the bar's height: its own height, so names can wrap at large sizes.
    .fixedSize(horizontal: false, vertical: true)
    .frame(maxWidth: .infinity, alignment: nav.plusMenu ? .trailing : .leading)
    .padding(.horizontal, T.pad)
    .animation(.snappy(duration: 0.22), value: nav.menu)
    .animation(.snappy(duration: 0.22), value: nav.plusMenu)
  }
}

/// The Bereich menu: Alle and every Bereich from the config, a blue dot where something waits for Alex (nothing else:
/// no spinners), a check on the current one.
struct AreaMenu: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  /// Grows with the text size, at most as wide as the screen allows (343 pt on the smallest iPhone).
  @ScaledMetric(relativeTo: .body) private var width: CGFloat = 260
  /// What the rows need: a long list scrolls instead of running over the head.
  @State private var need: CGFloat = 0
  @State private var room: CGFloat = 560
  var body: some View {
    ScrollView { list.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { need = $0 } }
      .scrollBounceBehavior(.basedOnSize)
      .frame(width: min(width, 343), height: min(need, room))
      .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
      .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
      .onAppear { if let h = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.keyWindow?.bounds.height }).first { room = h * 0.66 } }
      .task { await store.loadAllProjects() }
  }
  private var list: some View {
    let areas = store.config?.areas ?? []
    return VStack(spacing: 0) {
      row(nil, label: "Alle", tile: AnyView(AllTile(size: 26)), waits: false)
      Rectangle().fill(T.hair).frame(height: 1).padding(.horizontal, T.padCtl).padding(.vertical, T.s1)
      ForEach(areas) { a in
        let waits = store.sessions.contains { $0.area == a.id && $0.archived != true && $0.needsYou }
        row(a.id, label: a.label, tile: AnyView(AreaTile(area: a, size: 26)), waits: waits)
        ForEach(store.coordinated(a.id)) { p in coordinator(p, a) }
      }
    }
    .padding(T.s15)
  }

  /// A coordinated project, quiet under its Bereich: one tap to its coordinator.
  private func coordinator(_ p: Project, _ a: Area) -> some View {
    Button { withAnimation(.snappy(duration: 0.22)) { nav.pick(ProjectPlace(area: a.id, id: p.id)) } } label: {
      HStack(spacing: T.gapBar) {
        Image(systemName: "bubble.left.and.text.bubble.right").font(.system(size: 13)).foregroundStyle(T.ink3).frame(width: 26)
        Text(p.name).font(T.ui).foregroundStyle(T.ink2).lineLimit(1)
        Spacer(minLength: 0)
      }
      .padding(.horizontal, T.padCtl).frame(minHeight: 44).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Koordinator \(p.name), \(a.label)")
  }

  private func row(_ id: String?, label: String, tile: AnyView, waits: Bool) -> some View {
    let on = nav.area == id
    return Button {
      withAnimation(.snappy(duration: 0.22)) { nav.pick(id) }
    } label: {
      HStack(spacing: T.gapBar) {
        tile
        Text(label).font(.body).foregroundStyle(T.ink).lineLimit(2)
        if waits { Circle().fill(T.blue).frame(width: 8, height: 8).accessibilityLabel("braucht dich") }
        Spacer(minLength: 0)
        if on { Image(systemName: "checkmark").font(.system(size: 14, weight: .semibold)).foregroundStyle(T.ink) }
      }
      .padding(.horizontal, T.padCtl).frame(minHeight: 44)
      .background(on ? T.chip.opacity(0.8) : .clear, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(on ? .isSelected : [])
  }
}

/// "Neu": a voice chat with Jeff or a new session, both in the chosen Bereich or project (Jeff without a Bereich under
/// "Alle"). The place stands beside the heading, so from Eingang, Buzz or Mail it is clear where it starts.
struct PlusMenu: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  @Environment(GPTLive.self) private var live
  @ScaledMetric(relativeTo: .body) private var width: CGFloat = 250
  var body: some View {
    let t = nav.target { store.area($0) != nil }
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: T.gap) {
        Text("Neu").font(.subheadline.weight(.semibold)).foregroundStyle(T.ink2)
        Spacer(minLength: 0)
        if let p = place(t) { Text(p).font(.subheadline).foregroundStyle(T.ink3).lineLimit(1) }
      }
      .padding(.horizontal, T.padCtl).padding(.top, T.s2).padding(.bottom, T.s05)
      .accessibilityElement(children: .combine)
      row("Neuer Voice Chat", icon: "waveform") {
        nav.closeMenus()
        live.talk(t, store)
      }
      row("Neue Session", icon: "square.and.pencil") { nav.newSession() }
    }
    .padding(T.s15)
    .frame(width: min(width, 343))
    .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
  }

  /// "WatchApp", "Jeff App"; nothing under "Alle".
  private func place(_ t: NewTarget) -> String? {
    guard let a = t.area else { return nil }
    return store.project(a, t.project)?.name ?? store.area(a)?.label
  }

  private func row(_ label: String, icon: String, _ action: @escaping () -> Void) -> some View {
    Button(action: action) {
      HStack(spacing: T.gapBar) {
        Image(systemName: icon).font(.system(size: 18, weight: .medium)).foregroundStyle(T.ink).frame(width: 26)
        Text(label).font(.body).foregroundStyle(T.ink).lineLimit(2)
        Spacer(minLength: 0)
      }
      .padding(.horizontal, T.padCtl).frame(minHeight: 44)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }
}

// MARK: - Bottom

/// The capsule (Bereich, Eingang, Buzz, Mail) and the plus, floating over the overview.
struct BottomBar: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  private let tabs: [(label: String, icon: String?, asset: String?)] = [
    ("Eingang", "tray", nil), ("Buzz", nil, "Logo-buzz"), ("Mail", "envelope", nil),
  ]
  var body: some View {
    HStack(spacing: T.gapBar) {
      HStack(spacing: T.s05) {
        areaButton
        ForEach(Array(tabs.enumerated()), id: \.offset) { n, t in
          let i = n + 1
          let on = nav.tab == i
          Button { withAnimation(.snappy(duration: 0.25)) { nav.tapTab(i) } } label: {
            Group {
              if let a = t.asset { Image(a).resizable().scaledToFit().frame(width: 24, height: 24).opacity(on ? 1 : 0.7) }
              else { Image(systemName: t.icon!).font(.system(size: 18, weight: .medium)) }
            }
            .overlay(alignment: .topTrailing) {
              if i == 1 && store.count > 0 { Circle().fill(T.blue).frame(width: 8, height: 8).offset(x: 5, y: -3) }
            }
            .foregroundStyle(on ? T.ink : T.ink2)
            .frame(width: 50, height: 44)
            .background(on ? T.chip : .clear, in: Capsule())
            .contentShape(Capsule())
          }
          .buttonStyle(.plain)
          .accessibilityLabel(i == 1 && store.count > 0 ? "\(t.label), braucht dich" : t.label)
          .accessibilityAddTraits(on ? .isSelected : [])
        }
      }
      .padding(T.s1)
      .glassEffect(.regular.interactive(), in: Capsule())
      // The free room sits in this frame, not in a Spacer (a Spacer adds the stack's spacing twice to the bar's width).
      .frame(maxWidth: .infinity, alignment: .leading)
      plus
    }
    .padding(.horizontal, T.pad)
    // Like the system tab bar, it stops growing at the largest regular size: at accessibility sizes the capsule would
    // no longer fit beside the plus.
    .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    // The open menu's panel, its foot 12 pt above the capsule: part of the bar, so it lies over the fade below (the
    // menus themselves grow with the type size).
    .overlay(alignment: .top) { MenuPanel().alignmentGuide(.top) { $0[.bottom] + T.s3 } }
    // Down into the screen's rounded corner (Alex, 22 Dec): as far from the bottom edge as from the sides, below the
    // safe area's line (the home indicator stays clear under it). A phone without one keeps a small gap.
    .padding(.bottom, Self.bottomGap - Self.safeBottom)
    // What scrolls under the floating tab bar fades into the ground, so no line shows half-readable through the glass.
    .background(alignment: .bottom) {
      // With a menu open it reaches higher and is veiled like the page above it (the page's veil lies under the bar):
      // the dimmed page then still has no readable line beside or under the bar.
      let open = nav.menu || nav.plusMenu
      ZStack {
        TopFade(height: open ? 240 : 130, solid: open ? 0.7 : 0.55, blur: false)
        if open { MenuDim().mask(TopFade(height: 240, solid: 0.7, blur: false)).transition(.opacity) }
      }
      .rotationEffect(.degrees(180)).ignoresSafeArea(edges: .bottom).offset(y: 34)
      .animation(.snappy(duration: 0.22), value: nav.menu || nav.plusMenu)
    }
  }

  /// Where the Jeff tab was: the chosen Bereich's tile (Jeff for "Alle") with ⌃⌄.
  private var areaButton: some View {
    let area = store.area(nav.area)
    let on = nav.tab == 0
    return Button { withAnimation(.snappy(duration: 0.22)) { nav.tapArea() } } label: {
      HStack(spacing: T.gapIcon) {
        if let area { AreaTile(area: area, size: 26) } else { AllTile(size: 26) }
        Image(systemName: "chevron.up.chevron.down").font(.system(size: 11, weight: .semibold)).foregroundStyle(T.ink2)
      }
      .padding(.leading, T.s3).padding(.trailing, T.s3).frame(height: 44)
      .background(on ? T.chip : .clear, in: Capsule())
      .contentShape(Capsule())
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Bereich: \(area?.label ?? "Alle")")
    .accessibilityHint(on ? "Öffnet die Bereiche" : "Zeigt die Übersicht")
    .accessibilityAddTraits(on ? .isSelected : [])
  }

  /// Tap: the "Neu" menu (the plus turns into an ×). Long press: Jeff's main chat with the keyboard up.
  private var plus: some View {
    Image(systemName: "plus").font(.system(size: 22, weight: .regular)).foregroundStyle(T.ink)
      .rotationEffect(.degrees(nav.plusMenu ? 45 : 0))
      .frame(width: 52, height: 52)
      .glassEffect(.regular.interactive(), in: Circle())
      .contentShape(Circle())
      .onTapGesture { withAnimation(.snappy(duration: 0.22)) { nav.tapPlus() } }
      .onLongPressGesture(minimumDuration: 0.45) {
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        nav.ask()
      }
      .accessibilityElement()
      .accessibilityLabel(nav.plusMenu ? "Schließen" : "Neu")
      .accessibilityHint("Lang drücken: Frag Jeff")
      .accessibilityAddTraits(.isButton)
      .accessibilityAction { withAnimation(.snappy(duration: 0.22)) { nav.tapPlus() } }
      .accessibilityAction(named: "Frag Jeff") { nav.ask() }
  }
}

extension BottomBar {
  /// The screen's bottom safe area (the home indicator's band); 0 on a phone with a home button.
  static var safeBottom: CGFloat {
    UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first?.safeAreaInsets.bottom ?? 0
  }
  /// The bar's distance to the screen's bottom edge: the side margin where the screen is rounded, else 8.
  static var bottomGap: CGFloat { safeBottom > 0 ? T.pad : 8 }
}

/// While a card's steer field is open the keyboard is up: the tab bar steps aside so the field and the card above it
/// stay in view (it would float over them otherwise).
private struct BottomBarUnlessSteering: View {
  @Environment(Store.self) private var store
  var body: some View {
    if store.steerOpen == nil { BottomBar().transition(.opacity) }
  }
}

extension View {
  /// An overview in the app frame: `head` (a RootHeader) on top, the menus over the page, the capsule and plus below.
  /// The glow sits behind the content (it never tints text); the glass buttons float over what scrolls.
  func rootFrame<H: View>(@ViewBuilder head: () -> H) -> some View { modifier(RootFrame(head: head())) }

  fileprivate func phoneFrame<H: View>(_ head: H) -> some View {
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
      // Over the page and its head, under the capsule: the capsule stays bright while a menu is open.
      .overlay { RootMenus() }
      .safeAreaInset(edge: .bottom, spacing: 0) { BottomBarUnlessSteering() }
      .background(alignment: .top) { RootGlow().ignoresSafeArea() }
      .buzzPage()
  }
}

/// The frame, or in a wide iPad window only the head of the list's column (Views/PadFrame.swift).
private struct RootFrame<H: View>: ViewModifier {
  let head: H
  @Environment(\.pad) private var pad
  func body(content: Content) -> some View {
    if pad {
      content.padList { head }
    } else { content.phoneFrame(head) }
  }
}
