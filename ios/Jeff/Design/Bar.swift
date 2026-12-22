// The app's frame on the four overviews (DESIGN.md "iPhone"): on top the Bereich pill (logo, name, ⌃⌄; "Alle" by
// default) with a quiet menu of the Bereiche, the bell (blue dot = something waits for Alex) and his face;
// a soft glow from the top in the chosen Bereich's colour; at the bottom a Liquid Glass tab capsule (the active
// tab a pill with icon and word, the rest icons only, a blue dot on Eingang) and a round glass plus beside it.
// Pushed screens (chats, lists) have neither: their own head and composer take the place.
import SwiftUI

/// Where the app stands: the tab, the chosen Bereich (nil = Alle), the open menu, the settings sheet.
@MainActor @Observable final class AppNav {
  var tab = 0
  var area: String? { didSet { if area != oldValue { project = nil } } }
  /// The project the shown Bereich is narrowed to (nil = the whole Bereich); the plus starts the session there.
  var project: String?
  var menu = false
  var settings = false
  /// The Kalender (with Planen), full screen over everything.
  var calendar = false
  /// Bumped by the plus (Home and a Bereich listen and open the composer they own).
  var plus = 0
}

// MARK: - Head

/// Bereich pill left, bell and face right; the glow behind.
struct RootHeader: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  var body: some View {
    let area = store.area(nav.area)
    HStack(spacing: 12) {
      Button { withAnimation(.snappy(duration: 0.22)) { nav.menu.toggle() } } label: {
        HStack(spacing: 8) {
          if let area { AreaTile(area: area, size: 22) } else { AllTile(size: 22) }
          Text(area?.label ?? "Alle").font(.subheadline.weight(.semibold)).foregroundStyle(T.ink).lineLimit(1)
          Image(systemName: "chevron.up.chevron.down").font(.system(size: 11, weight: .semibold)).foregroundStyle(T.ink2)
        }
        .padding(.leading, 8).padding(.trailing, 12).frame(height: 40)
        .glassEffect(.regular.interactive(), in: Capsule())
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Bereich: \(area?.label ?? "Alle")")
      .accessibilityHint("Öffnet die Bereiche")
      Spacer(minLength: 0)
      Button { nav.menu = false; nav.calendar = true } label: {
        Image(systemName: "calendar").font(.system(size: 16, weight: .semibold)).foregroundStyle(T.ink)
          .frame(width: 40, height: 40)
          .glassEffect(.regular.interactive(), in: Circle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Kalender")
      Button { nav.menu = false; nav.tab = 1 } label: {
        Image(systemName: "bell").font(.system(size: 16, weight: .semibold)).foregroundStyle(T.ink)
          .frame(width: 40, height: 40)
          .glassEffect(.regular.interactive(), in: Circle())
          .overlay(alignment: .topTrailing) {
            if store.count > 0 { Circle().fill(T.blue).frame(width: 9, height: 9).offset(x: -8, y: 8) }
          }
      }
      .buttonStyle(.plain)
      .accessibilityLabel(store.count > 0 ? "Braucht dich: \(store.count)" : "Eingang")
      Button { nav.menu = false; nav.settings = true } label: { ProfileFace(size: 40) }
        .buttonStyle(.plain)
        .accessibilityLabel("Einstellungen")
    }
    .padding(.horizontal, T.pad).padding(.top, 4).padding(.bottom, 8)
    // No ground of its own: the content is masked under it (rootFrame), so the Bereich's glow runs through the head.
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

/// The Bereich menu under the pill: Alle and every Bereich from the config, a blue dot where something waits
/// for Alex (nothing else: no spinners), a check on the current one. The rest of the screen dims.
struct AreaMenu: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  var body: some View {
    let areas = store.config?.areas ?? []
    ZStack(alignment: .topLeading) {
      Rectangle().fill(.black.opacity(0.35)).background(.ultraThinMaterial.opacity(0.6))
        .ignoresSafeArea()
        .onTapGesture { withAnimation(.snappy(duration: 0.2)) { nav.menu = false } }
        .accessibilityLabel("Schließen")
        .accessibilityAddTraits(.isButton)
      VStack(spacing: 0) {
        row(nil, label: "Alle", tile: AnyView(AllTile(size: 26)), waits: false)
        Rectangle().fill(T.hair).frame(height: 1).padding(.horizontal, 12).padding(.vertical, 4)
        ForEach(areas) { a in
          let waits = store.sessions.contains { $0.area == a.id && $0.archived != true && $0.needsYou }
          row(a.id, label: a.label, tile: AnyView(AreaTile(area: a, size: 26)), waits: waits)
        }
      }
      .padding(6)
      .frame(width: 260)
      .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
      .padding(.leading, T.pad).padding(.top, 52)
      .transition(.opacity.combined(with: .scale(scale: 0.96, anchor: .topLeading)))
    }
  }

  private func row(_ id: String?, label: String, tile: AnyView, waits: Bool) -> some View {
    let on = nav.area == id
    return Button {
      withAnimation(.snappy(duration: 0.22)) { nav.area = id; nav.menu = false; nav.tab = 0 }
    } label: {
      HStack(spacing: 12) {
        tile
        Text(label).font(.body).foregroundStyle(T.ink).lineLimit(1)
        if waits { Circle().fill(T.blue).frame(width: 8, height: 8).accessibilityLabel("braucht dich") }
        Spacer(minLength: 0)
        if on { Image(systemName: "checkmark").font(.system(size: 14, weight: .semibold)).foregroundStyle(T.ink) }
      }
      .padding(.horizontal, 10).frame(height: 44)
      .background(on ? T.chip.opacity(0.8) : .clear, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(on ? .isSelected : [])
  }
}

// MARK: - Bottom

/// The tab capsule and the plus, floating over the overview.
struct BottomBar: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  private let tabs: [(label: String, icon: String?, asset: String?)] = [
    ("Jeff", nil, "JeffFace"), ("Eingang", "tray", nil), ("Buzz", nil, "Logo-buzz"), ("Mail", "envelope", nil),
  ]
  var body: some View {
    HStack(spacing: 12) {
      HStack(spacing: 2) {
        ForEach(Array(tabs.enumerated()), id: \.offset) { i, t in
          let on = nav.tab == i
          Button { withAnimation(.snappy(duration: 0.25)) { nav.tab = i; nav.menu = false } } label: {
            HStack(spacing: 7) {
              Group {
                if t.asset == "JeffFace" { JeffFace(size: 24).opacity(on ? 1 : 0.7) }
                else if let a = t.asset { Image(a).resizable().scaledToFit().frame(width: 22, height: 22).opacity(on ? 1 : 0.7) }
                else { Image(systemName: t.icon!).font(.system(size: 17, weight: .medium)) }
              }
              .overlay(alignment: .topTrailing) {
                if i == 1 && store.count > 0 { Circle().fill(T.blue).frame(width: 8, height: 8).offset(x: 5, y: -3) }
              }
              // Never fixed: a fixed word made the bar wider than a small iPhone (Eingang 385 of 375 pt) and, as the four
              // tabs share one ZStack, pushed every tab's edges out (DESIGN.md §12 "Tab bar").
              if on { Text(t.label).font(.subheadline.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.75) }
            }
            .foregroundStyle(on ? T.ink : T.ink2)
            .padding(.horizontal, on ? 14 : 12).frame(height: 44)
            .background(on ? T.chip : .clear, in: Capsule())
            .contentShape(Capsule())
          }
          .buttonStyle(.plain)
          .accessibilityLabel(i == 1 && store.count > 0 ? "\(t.label), braucht dich" : t.label)
          .accessibilityAddTraits(on ? .isSelected : [])
        }
      }
      .padding(5)
      .glassEffect(.regular.interactive(), in: Capsule())
      // The free room sits in this frame, not in a Spacer (a Spacer adds the stack's spacing twice to the bar's width).
      .frame(maxWidth: .infinity, alignment: .leading)
      Button { nav.menu = false; nav.plus += 1 } label: {
        Image(systemName: "plus").font(.system(size: 22, weight: .regular)).foregroundStyle(T.ink)
          .frame(width: 54, height: 54)
          .glassEffect(.regular.interactive(), in: Circle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel(nav.tab == 0 && nav.area != nil ? "Neue Session in \(store.area(nav.area)?.label ?? "diesem Bereich")" : "Frag Jeff")
    }
    .padding(.horizontal, T.pad)
    // Like the system tab bar, it stops growing at the largest regular size: at accessibility sizes the capsule would
    // no longer fit beside the plus.
    .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    // Down into the screen's rounded corner (Alex, 22 Dec): as far from the bottom edge as from the sides, below the
    // safe area's line (the home indicator stays clear under it). A phone without one keeps a small gap.
    .padding(.bottom, Self.bottomGap - Self.safeBottom)
    // What scrolls under the floating tab bar fades into the ground, so no line shows half-readable through the glass.
    .background(alignment: .bottom) {
      TopFade(height: 130, solid: 0.55, blur: false).rotationEffect(.degrees(180)).ignoresSafeArea(edges: .bottom).offset(y: 34)
    }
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
  /// An overview of the app frame: the head with the Bereich pill on top, the tab capsule and plus below.
  /// The glow sits behind the content (it never tints text); the glass buttons float over what scrolls.
  func rootFrame() -> some View {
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
    .overviewHead { RootHeader() }
      .safeAreaInset(edge: .bottom, spacing: 0) { BottomBarUnlessSteering() }
      .background(alignment: .top) { RootGlow().ignoresSafeArea() }
      .buzzPage()
  }
}
