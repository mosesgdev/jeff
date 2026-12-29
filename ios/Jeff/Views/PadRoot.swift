// Jeff on the iPad, in a wide window (DESIGN.md §12 "iPad"): one bar on top (Views/PadFrame.swift) with the tabs Jeff,
// Sessions, Eingang, Kalender, Buzz, Mail, under it a list and what it opened side by side. The chats, lists, the store
// and every call to the server are the iPhone's; only the frame is the iPad's own. A narrow window gets the iPhone's
// layout (JeffApp.swift).
import SwiftUI

struct PadRoot: View {
  @Environment(Store.self) private var store
  @Environment(Chat.self) private var chat
  @Environment(AppNav.self) private var nav
  @Environment(PadNav.self) private var pad
  private var router = PushRouter.shared

  var body: some View {
    @Bindable var pad = pad
    VStack(spacing: 0) {
      PadBar().zIndex(1)
      // The system's tabs without their bar: each keeps its place, and a page knows when it leaves the screen.
      TabView(selection: $pad.tab) {
        ForEach(PadNav.Tab.allCases, id: \.self) { t in
          Tab(value: t) {
            page(t).environment(\.tabShown, pad.tab == t)
              .environment(\.padDocs, pad.docs[t]).links(pad.docs[t]!)
              .background { NoTabBar() }.ignoresSafeArea(.container, edges: .top)
              .toolbar(.hidden, for: .tabBar)
          }
        }
      }
      .tabViewStyle(.tabBarOnly)
    }
    .background(T.ground.ignoresSafeArea())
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
      case .project(let p): pad.show(p.page ? .project(p.area, p.id) : .coordinator(p.area, p.id))
      case .session(let id): pad.session(id, store, nav)
      case .started(let id): if pad.tab == .jeff { pad.session(id, store, nav) }
      case .loose: nav.area = nil; pad.tab = .sessions
      }
    }
    // No answer for this long counts as "not reachable" (a request itself waits 20 s).
    .task(id: store.online) {
      pad.late = false
      if !store.online, (try? await Task.sleep(for: .seconds(6))) != nil { pad.late = true }
    }
    .onChange(of: nav.calendar, initial: true) { if nav.calendar { nav.calendar = false; pad.tab = .kalender } }
    .onReceive(NotificationCenter.default.publisher(for: .jeffSolo)) { n in
      guard let t = n.object as? String else { return }
      chat.open(nil, store: store)
      pad.show(.jeff(0))
      Task { await chat.send(t, files: [], store: store) }
    }
  }

  @ViewBuilder private func page(_ t: PadNav.Tab) -> some View {
    switch t {
    case .jeff: PadStart().padSplit()
    case .sessions: PadSessions()
    case .eingang: EingangView()
    case .kalender: KalenderScreen().padSplit()
    case .buzz: BuzzView()
    case .mail: MailView()
    }
  }
}

/// Takes the system's tab bar away before a tab is first laid out. `.toolbar(.hidden)` alone does it after: the page
/// was laid out with the bar's 64 pt on top once, and on a busy iPad now and then stayed there, heads and all.
private struct NoTabBar: UIViewControllerRepresentable {
  final class Hook: UIViewController {
    func off() {
      guard let t = tabBarController else { return }
      if !t.isTabBarHidden { t.setTabBarHidden(true, animated: false) }
      t.tabBar.isHidden = true
    }
    override func didMove(toParent parent: UIViewController?) { super.didMove(toParent: parent); off() }
    override func viewWillAppear(_ animated: Bool) { super.viewWillAppear(animated); off() }
  }
  func makeUIViewController(context: Context) -> Hook { Hook() }
  func updateUIViewController(_ hook: Hook, context: Context) { hook.off() }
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

/// The keyboard on an iPad, in both layouts: Cmd-N, Cmd-F, Cmd-1 to 6, Cmd-Return sends, Esc closes the pane. Holding
/// Cmd lists them.
struct PadKeys: View {
  let wide: Bool
  let pad: PadNav
  let nav: AppNav
  var body: some View {
    ZStack {
      Button("Neue Session") { if wide { pad.newSession() } else { nav.calendar = false; nav.newSession() } }.keyboardShortcut("n")
      if wide { Button("Sessions suchen") { pad.search() }.keyboardShortcut("f") }
      // These two belong to a page; up here they work wherever the cursor stands, like the others.
      Button("Senden") { ChatKeep.shared.sendTick.n += 1 }.keyboardShortcut(.return)
      let d = wide ? pad.docs[pad.tab]! : pad.narrow(nav, calendar: nav.calendar)
      if d.isOpen { Button("Nebenbereich schließen") { d.escape() }.keyboardShortcut(.escape, modifiers: []) }
      ForEach(PadNav.Tab.allCases, id: \.self) { t in
        Button(t.name) { go(t) }.keyboardShortcut(KeyEquivalent(Character("\(t.rawValue + 1)")))
      }
    }
    .opacity(0).allowsHitTesting(false).accessibilityHidden(true)
  }
  private func go(_ t: PadNav.Tab) {
    if wide { pad.tab = t; return }
    nav.calendar = t == .kalender
    switch t {
    case .jeff: nav.pick(nil)
    case .sessions: nav.tab = 0; nav.side = true
    case .eingang: nav.tapTab(1)
    case .buzz: nav.tapTab(2)
    case .mail: nav.tapTab(3)
    case .kalender: break
    }
  }
}

// MARK: - Frame

/// Buzz and Mail: their list beside what a row opened (the Eingang has its own page, Views/PadEingang.swift).
struct PadListPage<L: View>: View {
  let side: PadSide
  let empty: String
  let icon: String
  @ViewBuilder var list: () -> L
  @State private var path = NavigationPath()
  var body: some View {
    PadColumns {
      list().environment(\.padSide, side)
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
      // A project's page beside the list (Bereich.swift) opens its meetings.
      .navigationDestination(for: MeetingRow.self) { MeetingView(meeting: $0) }
  }
  /// A page beside a list: without the system's bar.
  func padPage() -> some View { modifier(PadPage()) }
  /// With room for the pane (Views/PadDoc.swift), around everything the tab pushes: a page that comes or goes leaves it alone.
  func padSplit() -> some View { modifier(PadBeside()) }
  /// A small iPad window has its three round window buttons in the top left corner: what stands there moves clear of
  /// them (`fit`: a whole row gives way by its width). Nothing on the iPhone.
  @ViewBuilder func windowButtons(fit: Bool = false) -> some View {
    // The gap goes in before the system measures and out again after: at least 8 pt to the buttons (a round
    // button alone is let 3 pt closer than a row, so it brings more), no shift where there are none.
    let gap = fit ? T.gap : T.gapBar
    if ChatKeep.on { padding(.leading, gap).containerCornerOffset(.leading, sizeToFit: fit).padding(.leading, -gap) } else { self }
  }
  /// Reading width in a wide window: text lines stay readable, the rest is margin. Nothing on the iPhone. `edge`: what
  /// the content still lacks to the page margin (chats bring 12 of the 16 pt), so title, messages and composer share it.
  func readingWidth(_ edge: CGFloat = T.pad - T.padRowX) -> some View { modifier(ReadingWidth(edge: edge)) }
  /// The content edge of titles and rows: `T.inset` inside the page margin on the iPhone, the margin itself on the iPad,
  /// where heads, cards and rows stand under each other.
  func rowInset() -> some View { modifier(RowInset()) }
}

private struct ReadingWidth: ViewModifier {
  let edge: CGFloat
  @Environment(\.pad) private var pad
  func body(content: Content) -> some View {
    if pad { content.frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, edge).frame(maxWidth: T.readWidth).frame(maxWidth: .infinity) } else { content }
  }
}

private struct RowInset: ViewModifier {
  @Environment(\.pad) private var pad
  func body(content: Content) -> some View { content.padding(.leading, pad ? 0 : T.inset) }
}

private struct PadPage: ViewModifier {
  func body(content: Content) -> some View {
    content.frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(T.ground.ignoresSafeArea())
      .toolbar(.hidden, for: .navigationBar)
  }
}

/// A tab's page (with everything it pushes) and the pane beside or above it.
private struct PadBeside: ViewModifier {
  @Environment(PadNav.self) private var pad: PadNav?
  @Environment(\.padDocs) private var docs
  @Environment(\.accessibilityReduceMotion) private var still
  func body(content: Content) -> some View {
    GeometryReader { g in
      let beside = pad?.beside ?? true, open = docs?.isOpen == true
      let s = PadSplit.of(g.size, beside: beside, open: open, chat: docs?.chat ?? 0, doc: docs?.doc ?? 0)
      ZStack(alignment: .topLeading) {
        // Always in the same place of the tree, so a pane that opens or a turned iPad never rebuilds the chat.
        content.environment(\.padTight, open && s.chat.width < PadLayout.tight)
          .frame(width: s.chat.width, height: s.chat.height).offset(x: s.chat.minX, y: s.chat.minY)
        if let docs, docs.isOpen {
          PadPane(docs: docs)
            .frame(width: s.doc.width, height: s.doc.height).offset(x: s.doc.minX, y: s.doc.minY)
            .transition(.opacity)
          PadGrip(docs: docs, beside: beside, size: g.size)
            .frame(width: s.grip.width, height: s.grip.height).offset(x: s.grip.minX, y: s.grip.minY)
        }
      }
      .animation(still ? nil : .snappy(duration: 0.25), value: open)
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

// MARK: - Jeff

/// The tab "Jeff": the iPhone's start page in the reading column, its field at the foot. "Sessions" leads to every open
/// session by Bereich, here in the same tab.
struct PadStart: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  @Environment(PadNav.self) private var pad
  @Environment(\.accessibilityReduceMotion) private var still
  @State private var all = false
  var body: some View {
    Group {
      if all { PadAll { all = false } }
      else {
        Group {
          if let line = nav.start.pending {
            Transcript(lines: [line], working: true, runnable: false) { EmptyView() }
          } else if let why = pad.notice(store) {
            ScrollView { PadNotice(why: why).padding(.horizontal, T.pad).readingWidth(0) }
          } else { StartContent { all = true } }
        }
        .overviewHead {
          PadHeadRow(column: true) {} title: { Color.clear.frame(width: 1, height: 1) } trail: { StartGhost() }.background { HeadGround() }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
          StartField(asks: true).readingWidth().padding(.top, T.s2).padding(.bottom, Keyboard.shared.up ? 0 : T.s4)
            .background { FootFade().allowsHitTesting(false) }
        }
      }
    }
    .background(T.ground.ignoresSafeArea())
    .onChange(of: pad.tab) { if pad.tab == .jeff { all = false } }
  }
}

/// "Alle Sessions": what waits, runs and is new, by Bereich. A row opens in Sessions.
struct PadAll: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  @Environment(PadNav.self) private var pad
  let back: () -> Void
  @State private var loose = false
  @State private var order = HeldOrder()
  var body: some View {
    let areas = store.config?.areas ?? []
    let groups = order.arrange("groups", HomeStatus.groups(store.sessions, areas: areas, now: store.clock), hold: true, id: \.id)
    let sum = groups.reduce(into: (need: 0, run: 0, neu: 0)) { $0.need += $1.need + $1.blocked; $0.run += $1.run; $0.neu += $1.neu }
    ScrollView {
      VStack(alignment: .leading, spacing: 0) {
        if groups.isEmpty { EmptyLine(text: store.online || !store.sessions.isEmpty ? "Keine offenen Sessions." : "Verbinde …") }
        ForEach(groups) { g in
          HomeGroupView(group: g, color: g.id.isEmpty ? T.stNoArea : areaColor(store.area(g.id), in: areas), all: g.id.isEmpty && loose, first: g.id == groups.first?.id, open: { pad.session($0, store, nav) }) {
            if g.id.isEmpty { loose = true } else { nav.area = g.id; pad.tab = .sessions }
          }
        }
      }
      .padding(.horizontal, T.pad).padding(.bottom, T.s8)
      .readingWidth(0)
    }
    .refreshable { order = HeldOrder(); await store.refresh() }
    .overviewHead {
      PadHeadRow(column: true) { RoundButton(icon: "chevron.left", label: "Zurück", action: back) } title: {
        PadHead(title: "Alle Sessions", sub: countText(HomeStatus.parts(need: sum.need, blocked: 0, run: sum.run, neu: sum.neu)))
      } trail: {}.background { HeadGround() }
    }
  }
}
