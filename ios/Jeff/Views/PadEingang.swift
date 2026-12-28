// The Eingang in a wide iPad window (DESIGN.md §12 "iPad"): quiet rows on the left, the chosen item's whole card on the
// right, its original (session, mail, Buzz) over the card. The card is the iPhone's (Views/Eingang.swift), what is chosen
// and what comes next is Core/EinNav.swift.
import SwiftUI

struct PadEingang: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  @Environment(\.tabShown) private var shown
  @Environment(\.accessibilityReduceMotion) private var still
  /// Opens an item's original, as its card on the iPhone does.
  let open: (EinItem) -> Void
  private var ein: EinNav { nav.ein }
  private var loaded: Bool { store.reloads > 0 && store.sessionsLoaded && store.error == nil }

  var body: some View {
    @Bindable var ein = nav.ein
    let items = store.eingang
    PadColumns {
      list(items)
    } detail: {
      NavigationStack(path: $ein.path) {
        page(items).id(ein.page).transition(.opacity)
          .animation(still ? nil : .snappy(duration: 0.2), value: ein.page)
          .padDestinations()
          // A window that was narrow brings Mail as a pushed page: here it stands beside the list.
          .navigationDestination(for: EingangView.MailFolderLink.self) { _ in Color.clear.padPage().onAppear { ein.chooseFolder() } }
      }
    }
    // Over the list's column, also while an original is open.
    .overlay(alignment: .bottomLeading) { HeldToast { ein.undo($0) }.frame(width: PadLayout.list).animation(still ? nil : .snappy(duration: 0.25), value: store.held) }
    .onChange(of: items.map(\.id), initial: true) { sync() }
    .onChange(of: ein.path.isEmpty) { sync() }
    .onChange(of: loaded && shown) { sync() }
  }

  private func sync() {
    guard let moved = ein.sync(store.eingang, settled: loaded && shown) else { return }
    // A new message in the conversation Alex is steering: his words go with it.
    if let t = store.steerText.removeValue(forKey: moved.from), store.steerText[moved.to] == nil { store.steerText[moved.to] = t }
    if store.steerUntoken.remove(moved.from) != nil { store.steerUntoken.insert(moved.to) }
    if store.steerOpen == moved.from { store.steerOpen = moved.to }
  }

  // MARK: List

  private func list(_ items: [EinItem]) -> some View {
    ScrollViewReader { scroller in
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          if let e = store.error { Text(e).font(T.meta).foregroundStyle(T.red).padding(.vertical, T.s2) }
          else if !store.online { Text("Verbinde …").font(T.meta).foregroundStyle(T.ink3).padding(.vertical, T.s2) }
          ForEach(items) { it in
            PadEinRow(item: it, on: !ein.folder && ein.pick == it.id) { ein.choose(it, in: store.eingang) } open: { open(it) }
              .transition(.opacity)
          }
          if store.quiet > 0 {
            Button { ein.chooseFolder() } label: {
              Text(store.quiet == 1 ? "Eine weitere ohne Handlungsbedarf" : "\(store.quiet) weitere ohne Handlungsbedarf")
                .font(T.meta).monospacedDigit().foregroundStyle(T.ink2)
                .modifier(PadEinRowFrame(on: ein.folder))
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(ein.folder ? .isSelected : [])
          }
        }
        .animation(still ? nil : .snappy(duration: 0.25), value: items.map(\.id))
        .padding(.horizontal, T.pad).padding(.bottom, T.barRoomCards)
      }
      .onChange(of: ein.pick) { if let p = ein.pick { withAnimation(still ? nil : .snappy(duration: 0.25)) { scroller.scrollTo(p) } } }
    }
    .rootFrame { RootHeader(title: "Eingang", sub: countText(HomeStatus.parts(need: items.count, blocked: 0, run: 0, neu: 0))) }
    .refreshable { await store.refresh() }
  }

  // MARK: Page

  @ViewBuilder private func page(_ items: [EinItem]) -> some View {
    if ein.folder { MailView(embedded: true) }
    else if let it = items.first(where: { $0.id == ein.pick }) ?? ein.last { card(it) }
    else { empty }
  }

  private func card(_ it: EinItem) -> some View {
    ScrollViewReader { scroller in
      ScrollView {
        EinCard(item: it, open: { open(it) }, later: { Task { await store.mark(it, later: true) } }, done: { Task { await store.mark(it, later: false) } })
          .id("card").padProbe("page.card")
          .environment(\.einRoom, 560)
          .padding(.horizontal, T.pad).padding(.top, T.pad).padding(.bottom, T.s8)
          .readingWidth(0)
      }
      .scrollDismissesKeyboard(.interactively)
      .steerInView(scroller, card: it.id)
    }
    .padPage()
  }

  /// The one quiet state: nothing waits. Before the first load it does not claim that.
  private var empty: some View {
    VStack(spacing: T.gapBar) {
      JeffAvatar(size: 44, mode: .idle).frame(width: 44, height: 44)
      if loaded { Text("Nichts wartet mehr auf dich.").font(T.title()).foregroundStyle(T.ink) }
      else if store.error == nil { Text("Lädt …").font(T.ui).foregroundStyle(T.ink2) }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .padPage()
  }
}

/// An item in the list: its source's logo, the title on up to two lines, one quiet line, the time.
private struct PadEinRow: View {
  @Environment(Store.self) private var store
  let item: EinItem
  let on: Bool
  let choose: () -> Void
  let open: () -> Void
  @State private var acting = false
  /// The finger that opened the actions is still down: letting go is not a tap.
  @State private var held = false

  var body: some View {
    Button { if held { held = false } else { choose() } } label: {
      HStack(alignment: .top, spacing: T.gapBar) {
        SourceLogo(logo: item.logo)
        VStack(alignment: .leading, spacing: T.s05) {
          HStack(alignment: .firstTextBaseline, spacing: T.gap) {
            Text(item.title).font(.body).foregroundStyle(T.ink).lineLimit(2).multilineTextAlignment(.leading)
              .frame(maxWidth: .infinity, alignment: .leading)
            Text(shortTime(Date(timeIntervalSince1970: item.since / 1000))).font(T.time).foregroundStyle(T.ink2).lineLimit(1).fixedSize()
          }
          Text(line).font(T.meta).foregroundStyle(T.ink2).lineLimit(1)
        }
      }
      .modifier(PadEinRowFrame(on: on))
    }
    .buttonStyle(.plain)
    .simultaneousGesture(LongPressGesture(minimumDuration: 0.35).onEnded { _ in held = true; acting = true })
    .sensoryFeedback(.impact(weight: .medium), trigger: acting) { _, now in now }
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
    .accessibilityAction(named: "Aktionen") { acting = true }
    .sheet(isPresented: $acting, onDismiss: { held = false }) {
      EinActions(item: item, open: open, steer: choose, later: { Task { await store.mark(item, later: true) } }, done: { Task { await store.mark(item, later: false) } })
    }
  }

  /// What it is (a mail: who wrote it, the logo says the rest), then its Bereich.
  private var line: String {
    let what = item.inSession != nil ? "Braucht dich in der Session" : item.logo == "gmail" && !item.person.isEmpty ? item.person : item.context
    return [what, store.area(item.area)?.label ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
  }
}

/// A row's room and the ground of the chosen one, as in the Sessions list.
private struct PadEinRowFrame: ViewModifier {
  let on: Bool
  func body(content: Content) -> some View {
    content
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.vertical, T.padRowY).frame(minHeight: T.rowHeight)
      .background { RoundedRectangle(cornerRadius: T.cardRadius, style: .continuous).fill(on ? T.pick : .clear).padding(.horizontal, -T.gap) }
      .contentShape(Rectangle())
      .padProbe("list.row")
  }
}
