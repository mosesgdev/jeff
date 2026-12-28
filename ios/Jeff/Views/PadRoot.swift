// Jeff on the iPad, in a wide window (DESIGN.md §12 "iPad"): the system's tab bar on top (Heute, Sessions, Eingang,
// Kalender, Buzz, Mail), under it a list and what it opened side by side. The chats, lists, the store and every call to
// the server are the iPhone's; only the frame is the iPad's own. A narrow window gets the iPhone's layout (JeffApp.swift).
import SwiftUI

struct PadRoot: View {
  @Environment(Store.self) private var store
  @Environment(Chat.self) private var chat
  @Environment(AppNav.self) private var nav
  @Environment(PadNav.self) private var pad
  private var router = PushRouter.shared

  var body: some View {
    @Bindable var pad = pad
    TabView(selection: $pad.tab) {
      Tab("Heute", systemImage: "sun.max", value: PadNav.Tab.heute) { page(.heute) { PadToday() } }
      Tab("Sessions", systemImage: "bubble.left.and.text.bubble.right", value: PadNav.Tab.sessions) { page(.sessions) { PadSessions() } }
      Tab("Eingang", systemImage: "tray", value: PadNav.Tab.eingang) { page(.eingang) { EingangView() } }
        .badge(store.count)
      Tab("Kalender", systemImage: "calendar", value: PadNav.Tab.kalender) { page(.kalender) { KalenderScreen() } }
      Tab("Buzz", systemImage: "number", value: PadNav.Tab.buzz) { page(.buzz) { BuzzView() } }
      Tab("Mail", systemImage: "envelope", value: PadNav.Tab.mail) { page(.mail) { MailView() } }
    }
    .tabViewStyle(.tabBarOnly)
    .environment(\.pad, true)
    // What the iPhone's Home does for the whole app: a tapped notice, "Jeff fragen", a new session.
    .onChange(of: router.pending, initial: true) { _, t in
      if let id = t?.session { router.pending = nil; pad.session(id, store, nav) }
      else if case .item = t { pad.tab = .eingang }
    }
    .onChange(of: nav.go, initial: true) { _, g in
      guard let g else { return }
      nav.go = nil
      switch g {
      case .overview: break
      case .newSession: pad.newSession()
      case .ask: pad.ask()
      }
    }
    .onChange(of: nav.calendar, initial: true) { if nav.calendar { nav.calendar = false; pad.tab = .kalender } }
    .onReceive(NotificationCenter.default.publisher(for: .jeffSolo)) { n in
      guard let t = n.object as? String else { return }
      chat.open(nil, store: store)
      pad.show(.jeff(0))
      Task { await chat.send(t, files: [], store: store) }
    }
  }

  private func page<V: View>(_ t: PadNav.Tab, @ViewBuilder _ v: () -> V) -> some View {
    v().environment(\.tabShown, pad.tab == t)
  }
}

/// An iPad's window: its size (the keyboard does not count) and the shortcuts. On the iPhone the view itself.
struct PadWindow: ViewModifier {
  let wide: Bool
  let pad: PadNav
  let nav: AppNav
  @Binding var width: CGFloat
  func body(content: Content) -> some View {
    if ChatKeep.on {
      content
        .background { PadKeys(wide: wide, pad: pad, nav: nav) }
        .background {
          Color.clear.ignoresSafeArea().onGeometryChange(for: CGSize.self) { $0.size } action: { width = $0.width; pad.beside = $0.width > $0.height }
        }
    } else { content }
  }
}

/// The keyboard on an iPad, in both layouts: Cmd-N, Cmd-F, Cmd-1 to 6, Cmd-Return sends, Esc closes the document. Holding
/// Cmd lists them.
struct PadKeys: View {
  let wide: Bool
  let pad: PadNav
  let nav: AppNav
  private static let names = ["Heute", "Sessions", "Eingang", "Kalender", "Buzz", "Mail"]
  var body: some View {
    ZStack {
      Button("Neue Session") { if wide { pad.newSession() } else { nav.calendar = false; nav.newSession() } }.keyboardShortcut("n")
      if wide { Button("Sessions suchen") { pad.search() }.keyboardShortcut("f") }
      // These two belong to a page; up here they work wherever the cursor stands, like the others.
      Button("Senden") { ChatKeep.shared.sendTick.n += 1 }.keyboardShortcut(.return)
      if wide, let d = pad.docs[pad.tab], d.file != nil { Button("Dokument schließen") { d.close() }.keyboardShortcut(.escape, modifiers: []) }
      ForEach(PadNav.Tab.allCases, id: \.self) { t in
        Button(Self.names[t.rawValue]) { go(t) }.keyboardShortcut(KeyEquivalent(Character("\(t.rawValue + 1)")))
      }
    }
    .opacity(0).allowsHitTesting(false).accessibilityHidden(true)
  }
  private func go(_ t: PadNav.Tab) {
    if wide { pad.tab = t; return }
    nav.calendar = t == .kalender
    switch t {
    case .heute: nav.pick(nil)
    case .sessions: nav.closeMenus(); nav.tab = 0
    case .eingang: nav.tapTab(1)
    case .buzz: nav.tapTab(2)
    case .mail: nav.tapTab(3)
    case .kalender: break
    }
  }
}

// MARK: - Frame

/// A list on the left, what it opened on the right. The list folds away for a picture or PDF and comes back after it.
struct PadColumns<L: View, D: View>: View {
  /// Cards and mails need a little more than session titles.
  var width: CGFloat = 320
  @ViewBuilder var list: () -> L
  @ViewBuilder var detail: () -> D
  @State private var docs = PadDocs()
  @Environment(PadNav.self) private var pad
  @State private var columns = NavigationSplitViewVisibility.all
  @State private var before = NavigationSplitViewVisibility.all
  var body: some View {
    NavigationSplitView(columnVisibility: $columns) {
      list().navigationSplitViewColumnWidth(min: 280, ideal: width, max: 420)
    } detail: { detail().environment(\.padDocs, docs) }
      .navigationSplitViewStyle(.balanced)
      // Else the first visit of a tab keeps an empty strip under the tab bar (iPadOS 27); the columns' own bars keep clear of it.
      .ignoresSafeArea(.container, edges: .top)
      .onChange(of: docs.file) { was, now in
        if now != nil { pad.docs[pad.tab] = docs }
        if was == nil { before = columns; withAnimation { columns = .detailOnly } }
        else if now == nil { withAnimation { columns = before } }
      }
  }
}

/// Eingang, Buzz and Mail: their list beside what a row opened.
struct PadListPage<L: View>: View {
  let side: PadSide
  let empty: String
  let icon: String
  var width: CGFloat = 360
  @ViewBuilder var list: () -> L
  @State private var path = NavigationPath()
  var body: some View {
    PadColumns(width: width) {
      list().environment(\.padSide, side).navigationBarTitleDisplayMode(.inline)
    } detail: {
      NavigationStack(path: $path) {
        Group {
          if let v = side.value { PadDest(value: v) }
          else { ContentUnavailableView(empty, systemImage: icon).padPage() }
        }
        .id(side.key)
        .padDestinations()
      }
      .onChange(of: side.key) { path = NavigationPath() }
    }
  }
}

/// A value a list opened, as its page.
struct PadDest: View {
  let value: AnyHashable
  var body: some View {
    switch value.base {
    case let id as String: SessionView(id: id)
    case let t as MailThread: MailThreadView(thread: t)
    case let p as BuzzView.Pick: ChannelView(pick: p)
    case let t as BuzzView.ThreadPick: ThreadView(pick: t)
    case is EingangView.MailFolderLink: MailView(embedded: true)
    default: EmptyView()
    }
  }
}

extension View {
  /// What a page beside a list can push: the same places as on the iPhone.
  func padDestinations() -> some View {
    navigationDestination(for: String.self) { PadDest(value: $0).id($0) }
      .navigationDestination(for: MailThread.self) { PadDest(value: $0).id($0.key) }
      .navigationDestination(for: BuzzView.Pick.self) { PadDest(value: $0) }
      .navigationDestination(for: BuzzView.ThreadPick.self) { PadDest(value: $0) }
  }
  /// A page beside a list: the document pane, and Alex's face (with it "Neue Session" in Sessions) in the bar on top.
  func padPage() -> some View { modifier(PadPage()) }
  /// A small iPad window has its three round window buttons in the top left corner: what stands there moves clear of
  /// them (`fit`: a whole row gives way by its width). Nothing on the iPhone.
  @ViewBuilder func windowButtons(fit: Bool = false) -> some View {
    // The gap goes in before the system measures and out again after: at least 8 pt to the buttons (a round
    // button alone is let 3 pt closer than a row, so it brings more), no shift where there are none.
    let gap = fit ? T.gap : T.gapBar
    if ChatKeep.on { padding(.leading, gap).containerCornerOffset(.leading, sizeToFit: fit).padding(.leading, -gap) } else { self }
  }
  /// Reading width in a wide window: text lines stay readable, the rest is margin. Nothing on the iPhone.
  func readingWidth() -> some View { modifier(ReadingWidth()) }
}

private struct ReadingWidth: ViewModifier {
  @Environment(\.pad) private var pad
  func body(content: Content) -> some View {
    if pad { content.frame(maxWidth: T.readWidth).frame(maxWidth: .infinity) } else { content }
  }
}

private struct PadPage: ViewModifier {
  @Environment(PadNav.self) private var pad: PadNav?
  @Environment(\.padDocs) private var docs
  @Environment(\.accessibilityReduceMotion) private var still
  func body(content: Content) -> some View {
    GeometryReader { g in
      let s = PadSplit.of(g.size, beside: pad?.beside ?? true, open: docs?.file != nil, chat: docs?.chat ?? 0, doc: docs?.doc ?? 0)
      ZStack(alignment: .topLeading) {
        // Always in the same place of the tree, so a pane that opens or a turned iPad never rebuilds the chat.
        content.frame(width: s.chat.width, height: s.chat.height).offset(x: s.chat.minX, y: s.chat.minY)
        if let docs, let file = docs.file {
          PadDocPane(file: file, kind: docs.kind) { docs.close() }
            .frame(width: s.doc.width, height: s.doc.height).offset(x: s.doc.minX, y: s.doc.minY)
            .transition(.opacity)
          PadGrip(docs: docs, beside: pad?.beside ?? true, size: g.size)
            .frame(width: s.grip.width, height: s.grip.height).offset(x: s.grip.minX, y: s.grip.minY)
        }
      }
      .animation(still ? nil : .snappy(duration: 0.25), value: docs?.file == nil)
    }
    .background(T.ground.ignoresSafeArea())
    .navigationBarTitleDisplayMode(.inline)
    .toolbar { PadTools() }
  }
}

/// The bar's buttons on the right: a voice chat and a new session (in Sessions), Alex's face (Einstellungen).
struct PadTools: ToolbarContent {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  @Environment(PadNav.self) private var pad: PadNav?
  @Environment(GPTLive.self) private var live
  var body: some ToolbarContent {
    if pad?.tab == .sessions {
      ToolbarItemGroup(placement: .topBarTrailing) {
        Button("Neuer Voice Chat", systemImage: "waveform") {
          let talk = NewTalk(target: nav.target { store.area($0) != nil })
          Task { await live.start(context: talk.context(store)) { t, still in try await talk.ask(t, still: still, store: store) } }
        }
        Button("Neue Session", systemImage: "square.and.pencil") { nav.project = nil; pad?.newSession() }
      }
      ToolbarSpacer(.fixed, placement: .topBarTrailing)
    }
    ToolbarItem(placement: .topBarTrailing) {
      Button { nav.settings = true } label: { ProfileFace(size: 36) }.accessibilityLabel("Einstellungen")
    }
  }
}

/// A row of a list: it pushes its page on the iPhone, and opens it beside the list in a wide window.
struct RowLink<V: Hashable, L: View>: View {
  let value: V
  let key: String
  @ViewBuilder var label: () -> L
  @Environment(\.padSide) private var side
  var body: some View {
    if let side {
      let on = side.key == key
      Button { side.show(value, key: key) } label: {
        label()
          .background { RoundedRectangle(cornerRadius: T.cardRadius, style: .continuous).fill(on ? T.pick : .clear).padding(.horizontal, -T.gap) }
      }
      .accessibilityAddTraits(on ? .isSelected : [])
    } else { NavigationLink(value: value, label: label) }
  }
}

// MARK: - Heute

/// "Heute": what waits, runs and is new, by Bereich (the iPhone's overview "Alle"). A row opens in Sessions.
struct PadToday: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  @Environment(PadNav.self) private var pad
  @State private var all = false
  @State private var order = HeldOrder()
  @State private var hold = false
  var body: some View {
    let areas = store.config?.areas ?? []
    let groups = order.arrange("groups", HomeStatus.groups(store.sessions, areas: areas, now: store.clock), hold: hold, id: \.id)
    let sum = groups.reduce(into: (need: 0, run: 0, neu: 0)) { $0.need += $1.need + $1.blocked; $0.run += $1.run; $0.neu += $1.neu }
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          PadHead(title: "Heute", sub: countText(HomeStatus.parts(need: sum.need, blocked: 0, run: sum.run, neu: sum.neu)))
          if let e = store.error { Text(e).font(T.meta).foregroundStyle(T.red).padding(.leading, T.inset) }
          if groups.isEmpty { EmptyLine(text: store.online || !store.sessions.isEmpty ? "Keine offenen Sessions." : "Verbinde …").padding(.top, T.gapSec) }
          ForEach(groups) { g in
            HomeGroupView(group: g, color: g.id.isEmpty ? T.stNoArea : areaColor(store.area(g.id), in: areas), all: g.id.isEmpty && all, open: { pad.session($0, store, nav) }) {
              if g.id.isEmpty { all = true } else { nav.area = g.id; pad.tab = .sessions }
            }
          }
        }
        .padding(.horizontal, T.pad).padding(.bottom, T.s8)
        .readingWidth()
      }
      .refreshable { hold = false; await store.refresh() }
      .background(T.ground.ignoresSafeArea())
      .toolbar { PadTools() }
    }
    .onAppear { hold = false }
    .onDisappear { hold = true }
  }
}
