// The iPad's frame (DESIGN.md §12 "iPad"): one bar over the whole window (the list's button on its left, tabs in its
// middle; voice chat, Neue Session and Alex's face on its right), below it one head row per column, all at the same height,
// and the columns themselves.
// The bar is Jeff's own, from system parts: the system's tab bar gives every column a second row for its buttons, and
// lets a sidebar run up beside the tabs.
import SwiftUI

// MARK: - Bar

struct PadBar: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  @Environment(PadNav.self) private var pad
  @Environment(GPTLive.self) private var live
  @Environment(\.accessibilityReduceMotion) private var still
  /// Voice chat and Neue Session, the face, their gaps: the tabs keep this free on both sides, so they stay centred.
  private static let side = T.pad + 3 * T.round + T.gap + T.gapBar

  var body: some View {
    ZStack {
      PadTabs(count: store.count).padding(.horizontal, Self.side)
      HStack(spacing: T.gap) {
        // One place for the list's button, folded or not. Jeff and Kalender have no list, so nothing to fold.
        if pad.hasList { PadListButton().padProbe("bar.list").windowButtons().transition(.opacity) }
        Spacer(minLength: 0)
        HStack(spacing: 0) {
          tool("Neuer Voice Chat", "waveform") {
            live.talk(pad.tab == .jeff ? nav.start.target(store) : nav.target { store.area($0) != nil }, store)
          }
          tool("Neue Session", "square.and.pencil") { nav.project = nil; pad.newSession() }
        }
        .padProbe("bar.tools")
        Button { nav.settings = true } label: { ProfileFace(size: T.s8, glass: false).frame(width: T.round, height: T.round).contentShape(Rectangle()) }
          .buttonStyle(.plain).contentShape(.hoverEffect, Circle()).hoverEffect(.highlight).accessibilityLabel("Einstellungen")
          .padProbe("bar.profile")
      }
      .padding(.horizontal, T.pad)
      .animation(still ? nil : .snappy(duration: 0.25), value: pad.hasList)
    }
    .frame(height: T.round)
    .padding(.bottom, T.s2)
    .background { T.ground.ignoresSafeArea(edges: .top) }
    .overlay(alignment: .bottom) { T.hair.frame(height: 1) }
    // Like the system's bars it stops growing at the largest regular size.
    .dynamicTypeSize(...DynamicTypeSize.xLarge)
  }

  private func tool(_ label: String, _ icon: String, _ action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Image(systemName: icon).font(.system(size: 17, weight: .regular)).foregroundStyle(T.ink)
        .frame(width: T.round, height: T.round).contentShape(Rectangle())
    }
    .buttonStyle(ComposerPress()).contentShape(.hoverEffect, Circle()).hoverEffect(.highlight).accessibilityLabel(label)
  }
}

/// The six tabs straight on the bar, only the chosen one on a flat pill (Alex, 29 Dec: no big capsule). In a narrow
/// window they stand closer, then show their symbols.
private struct PadTabs: View {
  let count: Int
  @Environment(PadNav.self) private var pad
  @Environment(\.accessibilityReduceMotion) private var still
  @Namespace private var space
  var body: some View {
    ViewThatFits(in: .horizontal) {
      row("weit", font: .body, side: T.s4)
      row("eng", font: .body, side: T.s2)
      row("klein", font: .subheadline, side: T.s2)
      row("Symbole", font: .body, side: T.s2, icons: true)
    }
    .padProbe("bar.tabs")
    .animation(still ? nil : .snappy(duration: 0.25), value: pad.tab)
    .sensoryFeedback(.selection, trigger: pad.tab)
  }

  private func row(_ id: String, font: Font, side: CGFloat, icons: Bool = false) -> some View {
    HStack(spacing: 0) {
      ForEach(PadNav.Tab.allCases, id: \.self) { t in
        let on = pad.tab == t
        Button { pad.tab = t } label: {
          Group {
            if icons { Image(systemName: t.icon) }
            // The chosen tab is bolder in the width it always has: the others do not move.
            else { Text(t.name).fontWeight(.semibold).lineLimit(1).hidden().overlay { Text(t.name).lineLimit(1).fixedSize() } }
          }
          // The count hangs over the word's corner and takes no room: with or without it every tab stands still.
          .overlay(alignment: .topTrailing) {
            if t == .eingang, count > 0 {
              // A point where the word ends; the badge grows from it to the right and leaves every letter free.
              Color.clear.frame(width: 0, height: 0).overlay(alignment: .leading) { CountBadge(count: count).padProbe("bar.count") }.offset(y: -T.s05)
            }
          }
          .font(font.weight(on ? .semibold : .medium)).foregroundStyle(T.ink)
          .padProbe("tab.\(t.name)")
          .padding(.horizontal, t == .eingang ? T.s6 : side).frame(minWidth: T.round).frame(height: T.round)
          .background {
            if on { Capsule().fill(T.chip).padding(.vertical, T.s1).matchedGeometryEffect(id: id, in: space) }
          }
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain).contentShape(.hoverEffect, Capsule().inset(by: T.s1)).hoverEffect(.highlight)
        .accessibilityLabel(t.name)
        .accessibilityValue(t == .eingang && count > 0 ? (count == 1 ? "1 braucht dich" : "\(count) brauchen dich") : "")
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityShowsLargeContentViewer { Label(t.name, systemImage: t.icon) }
      }
    }
    .fixedSize()
    .padding(.horizontal, T.s1)
    .accessibilityElement(children: .contain)
    .accessibilityAddTraits(.isTabBar)
  }
}

private struct CountBadge: View {
  let count: Int
  var body: some View {
    Text(count > 99 ? "99+" : "\(count)").font(.caption2.weight(.semibold).monospacedDigit()).foregroundStyle(.white)
      .padding(.horizontal, T.s1).frame(minWidth: 16, minHeight: 16).fixedSize()
      .background(Color(.systemRed), in: Capsule())
  }
}

/// Folds the list away and brings it back, always from the left end of the bar.
struct PadListButton: View {
  @Environment(PadNav.self) private var pad
  @Environment(\.accessibilityReduceMotion) private var still
  var body: some View {
    Button { withAnimation(still ? nil : .snappy(duration: 0.25)) { pad.toggleList() } } label: {
      Image(systemName: "sidebar.left").font(.system(size: 17)).foregroundStyle(T.ink).frame(width: T.round, height: T.round).contentShape(Rectangle())
    }
    .buttonStyle(ComposerPress())
    .accessibilityLabel(pad.listFolded ? "Liste einblenden" : "Liste ausblenden")
    .contentShape(.hoverEffect, Circle()).hoverEffect(.highlight)
  }
}

// MARK: - Head row

/// The one head row of a column: its title, on the column's own left edge, and its buttons, ending on the page margin.
/// `column`: the title stands on the reading column's edge (over the messages and the composer).
struct PadHeadRow<Lead: View, Title: View, Trail: View>: View {
  /// What a probe calls it (tests).
  var name = "page"
  var column = false
  @ViewBuilder var lead: Lead
  @ViewBuilder var title: Title
  @ViewBuilder var trail: Trail
  static var height: CGFloat { T.round + 2 * T.s1 }
  var body: some View {
    PadHeadLayout(column: column) {
      HStack(spacing: T.gap) { lead }
      title.padProbe("\(name).title")
      HStack(spacing: T.gap) { trail }.padProbe("\(name).trail")
    }
    .frame(height: Self.height)
    .padProbe("\(name).head")
    .dynamicTypeSize(...DynamicTypeSize.xLarge)
  }
}

/// lead | title | trail, all on the row's middle. The title starts on the column's edge, or after `lead` where that is
/// further right, and ends before `trail`.
private struct PadHeadLayout: Layout {
  let column: Bool
  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    CGSize(width: proposal.replacingUnspecifiedDimensions().width, height: PadHeadRow<EmptyView, EmptyView, EmptyView>.height)
  }
  func placeSubviews(in b: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let lead = subviews[0].sizeThatFits(.unspecified), trail = subviews[2].sizeThatFits(.unspecified)
    let edge = b.minX + T.pad + (column ? max(0, (b.width - T.readWidth) / 2) : 0)
    let from = max(edge, lead.width > 0 ? b.minX + T.pad + lead.width + T.gapBar : edge)
    let to = b.maxX - T.pad - (trail.width > 0 ? trail.width + T.gapBar : 0)
    subviews[0].place(at: CGPoint(x: b.minX + T.pad, y: b.midY), anchor: .leading, proposal: .unspecified)
    subviews[1].place(at: CGPoint(x: from, y: b.midY), anchor: .leading, proposal: ProposedViewSize(width: max(0, to - from), height: b.height))
    subviews[2].place(at: CGPoint(x: b.maxX - T.pad, y: b.midY), anchor: .trailing, proposal: .unspecified)
  }
}

/// A title and its numbers in a head row.
struct PadHead: View {
  let title: String
  var sub: Text? = nil
  /// Every head row's title, the list's and the page's: one size, one weight.
  static let font = Font.headline
  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(title).font(Self.font).foregroundStyle(T.ink)
      if let sub { sub.font(.footnote).foregroundStyle(T.ink2).monospacedDigit() }
    }
    .lineLimit(1)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isHeader)
  }
}

extension View {
  /// A list's column: its head, only a title (the button that folds it is the bar's), and in place of a list that never came why there is none.
  func padList<H: View>(@ViewBuilder head: () -> H) -> some View { modifier(PadListFrame(head: head())) }
}

private struct PadListFrame<H: View>: ViewModifier {
  let head: H
  @Environment(Store.self) private var store
  @Environment(PadNav.self) private var pad: PadNav?
  func body(content: Content) -> some View {
    Group {
      if let why = pad?.notice(store) { ScrollView { PadNotice(why: why).padding(.horizontal, T.pad) } }
      else { content }
    }
    // Only a title stands in this row: the list starts close below it, so the air above and below the title is alike. The
    // fade starts under the title, inside the row, and ends where the list starts.
    .safeAreaInset(edge: .top, spacing: PadLayout.headGap) {
      PadHeadRow(name: "list") {} title: { head } trail: {}.background { HeadGround().padding(.bottom, T.headFade - PadLayout.headGap) }
    }
    // The head's own ground: in a small dark window the system's is grey, and the head would stand on it as a black band.
    .background(T.ground.ignoresSafeArea())
  }
}

// MARK: - Columns

/// A list on the left, what it opened on the right, the same width in every tab. The list folds away (the bar's button), by
/// itself for a picture or PDF, and comes back after it.
struct PadColumns<L: View, D: View>: View {
  @ViewBuilder var list: () -> L
  @ViewBuilder var detail: () -> D
  @State private var docs = PadDocs()
  @Environment(PadNav.self) private var pad
  @Environment(\.accessibilityReduceMotion) private var still
  var body: some View {
    let on = !pad.listFolded
    ZStack(alignment: .leading) {
      HStack(spacing: 0) {
        Color.clear.frame(width: on ? PadLayout.list + 1 : 0)
        detail().environment(\.padDocs, docs)
      }
      // Folded it stands beside the window, so it keeps its place and what is unfolded in it.
      HStack(spacing: 0) {
        NavigationStack { list().toolbar(.hidden, for: .navigationBar) }.frame(width: PadLayout.list)
        T.hair.frame(width: 1).ignoresSafeArea(edges: .bottom)
      }
      .offset(x: on ? 0 : -PadLayout.list - 1)
      .allowsHitTesting(on).accessibilityHidden(!on)
    }
    .background(T.ground.ignoresSafeArea())
    .animation(still ? nil : .snappy(duration: 0.25), value: on)
    .onAppear { pad.docs[pad.tab] = docs }
    .onChange(of: docs.file) { was, _ in if was == nil { pad.peek = false } }
  }
}

// MARK: - Not connected

/// Nothing ever came from the server: why, and the way to the settings, instead of an endless "Lädt …".
struct PadNotice: View {
  let why: Door
  @Environment(AppNav.self) private var nav
  var body: some View {
    VStack(alignment: .leading, spacing: T.gap) {
      Image(systemName: why == .down ? "wifi.slash" : "lock").font(.title2).foregroundStyle(T.ink2).accessibilityHidden(true)
      Text(words.title).font(T.section).foregroundStyle(T.ink).accessibilityAddTraits(.isHeader)
      Text(words.text).font(T.ui).foregroundStyle(T.ink2)
      Button("Einstellungen öffnen") { nav.settings = true }.buttonStyle(PillButtonStyle()).padding(.top, T.s1)
    }
    .fixedSize(horizontal: false, vertical: true)
    .padding(T.padCard).frame(maxWidth: .infinity, alignment: .leading)
    .background(T.surface, in: RoundedRectangle(cornerRadius: T.cardRadius, style: .continuous))
    .padProbe("list.notice")
  }
  private var words: (title: String, text: String) {
    switch why {
    case .down: ("Jeff ist nicht erreichbar", Device.paired ? "Prüfe, ob Tailscale auf dem \(Device.kind) verbunden ist." : "Prüfe, ob Tailscale auf dem \(Device.kind) verbunden ist. Kopple das \(Device.kind) danach in den Einstellungen.")
    case .unpaired: ("Dieses \(Device.kind) ist nicht gekoppelt", "Hol dir am Mac in Jeff einen Code (Menü unten links → iPhone koppeln) und gib ihn in den Einstellungen ein.")
    case .stranger: ("Tailscale läuft mit einem anderen Konto", "Melde dich in Tailscale auf dem \(Device.kind) mit deinem Konto an.")
    }
  }
}

// MARK: - Measuring

extension EnvironmentValues {
  /// Tests measure where the frame's parts really are, in the window's coordinates.
  @Entry var padProbe: (@MainActor @Sendable (String, CGRect) -> Void)?
}
private struct PadProbe: ViewModifier {
  let name: String
  @Environment(\.padProbe) private var probe
  func body(content: Content) -> some View {
    if let probe { content.onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { probe(name, $0) } } else { content }
  }
}
extension View {
  func padProbe(_ name: String) -> some View { modifier(PadProbe(name: name)) }
}
