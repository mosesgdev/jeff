// The iPad's own state (DESIGN.md §12 "iPad"): which layout a window gets, where Alex stands in the wide one, and what
// must survive when a window changes between the two (the open session, words not sent yet, a running dictation, the
// place in a transcript). The iPhone never uses any of it (`ChatKeep.on` is false there).
import SwiftUI

enum PadLayout {
  /// Below this a window gets the iPhone's layout, whatever size class the system gives it: list and chat side by side
  /// need about 320 + 380 pt.
  static let minWidth: CGFloat = 700
  /// Below this the Kalender's head folds its tools, and below `slim` the pane's.
  static let tight: CGFloat = 640
  static let slim: CGFloat = 520
  /// The list's column, the same in every tab, so nothing jumps between them.
  static let list: CGFloat = 360
  /// From a list's head row to its first row or search field, the same in every tab.
  static let headGap: CGFloat = T.s1
  /// The wide layout: an iPad window with a regular width. `width` 0 = not measured yet.
  static func wide(pad: Bool, regular: Bool, width: CGFloat) -> Bool { pad && regular && (width == 0 || width >= minWidth) }
}

extension EnvironmentValues {
  /// In the wide iPad layout (never on the iPhone, nor in a narrow iPad window).
  @Entry var pad = false
  /// In the list column of a wide window: a row opens beside it.
  @Entry var padSide: PadSide? = nil
  /// The pane beside the chat that shows pictures and PDFs; nil = they open in Quick Look.
  @Entry var padDocs: PadDocs? = nil
  /// The pane web links open in, also in a narrow iPad window; nil on the iPhone.
  @Entry var padBrowser: PadDocs? = nil
  /// The page shares its width with the pane and has little left.
  @Entry var padTight = false
}

/// What a list column has opened beside it. `key` marks the row (a value can change while it is open: an unread count).
@MainActor @Observable final class PadSide {
  private(set) var value: AnyHashable?
  private(set) var key: String?
  func show(_ v: AnyHashable, key: String) { value = v; self.key = key }
  func clear() { value = nil; key = nil }
}

/// What stands beside the chat, and how the room is shared: one pane per tab, with web pages and one picture or PDF as its
/// tabs. It belongs to PadNav, so a window that turns, narrows or grows keeps it.
@MainActor @Observable final class PadDocs {
  enum Kind { case image, pdf }
  enum Item: Identifiable {
    case file(URL, Kind), page(WebTab)
    var id: String { if case .page(let t) = self { t.id } else { "file" } }
    var page: WebTab? { if case .page(let t) = self { t } else { nil } }
    @MainActor var name: String { switch self { case .file(let u, _): u.lastPathComponent; case .page(let t): t.name } }
  }
  private(set) var items: [Item] = []
  private(set) var front: String?
  /// The address is being typed (Esc leaves it first).
  var editing = false
  /// The chat's share of the width (beside each other), the document's share of the height (one above the other).
  var chat: CGFloat = 0.42
  var doc: CGFloat = 0.56
  /// Out of the app: a call, mail, phone, another app, Safari. A test looks here.
  @ObservationIgnored var outside: (URL) -> Void = { UIApplication.shared.open($0) }

  var current: Item? { items.first { $0.id == front } }
  var isOpen: Bool { current != nil }
  var page: WebTab? { current?.page }
  /// The picture or PDF in front.
  var file: URL? { if case .file(let u, _) = current { u } else { nil } }
  var kind: Kind { if case .file(_, let k) = current { k } else { .image } }

  static func kind(_ u: URL) -> Kind? {
    guard let h = try? FileHandle(forReadingFrom: u) else { return nil }
    defer { try? h.close() }
    if let d = try? h.read(upToCount: 5), d == Data("%PDF-".utf8) { return .pdf }
    guard let s = CGImageSourceCreateWithURL(u as CFURL, nil), CGImageSourceGetCount(s) > 0 else { return nil }
    return .image
  }
  /// Shows a downloaded file, in the place of the one before; false = not a picture or PDF (it opens as on the iPhone).
  func show(_ u: URL) -> Bool {
    guard let k = Self.kind(u) else { return false }
    let new = Item.file(u, k)
    if let i = items.firstIndex(where: { $0.id == new.id }) { items[i] = new } else { items.append(new) }
    choose(new.id)
    return true
  }
  /// A web page: the tab that shows it already, else a new one.
  func open(_ u: URL) {
    guard Links.way(u) != .never else { return }
    if let t = items.compactMap(\.page).first(where: { $0.shows(u) }) { choose(t.id) } else { add(WebTab(u, self)) }
  }
  func add(_ t: WebTab) {
    let at = items.firstIndex { $0.id == front }.map { $0 + 1 } ?? items.count
    items.insert(.page(t), at: at)
    choose(t.id)
  }
  func choose(_ id: String) {
    if front != id { editing = false }
    front = id
    page?.wake()
  }
  func close(_ id: String) {
    guard let i = items.firstIndex(where: { $0.id == id }) else { return }
    let gone = items.remove(at: i)
    if front == id { editing = false; front = nil; if !items.isEmpty { choose(items[min(i, items.count - 1)].id) } }
    gone.page?.shut()
  }
  /// The whole pane, with everything in it.
  func close() {
    let all = items
    items = []; front = nil; editing = false
    for i in all { i.page?.shut() }
  }
  /// Esc: first what lies over the page, then the pane.
  func escape() {
    if let a = page?.ask { a.answer(nil) } else if editing { editing = false } else { close() }
  }

  /// Every tapped link of the iPad app ends here (`openURL` in the environment, set by PadRoot and RootView).
  func follow(_ u: URL) -> OpenURLAction.Result {
    switch Links.way(u) {
    case .inside: open(u)
    case .outside: outside(u)
    case .never: return .discarded
    }
    return .handled
  }
  @ObservationIgnored private(set) lazy var action = OpenURLAction { [weak self] u in self?.follow(u) ?? .discarded }
  func safari(_ u: URL) { if let s = Links.safari(u) { outside(s) } }
}

extension View {
  /// Links in here open in this pane.
  func links(_ docs: PadDocs) -> some View { environment(\.openURL, docs.action).environment(\.padBrowser, docs) }
  /// A sheet with links (iPad): one that opens in the pane closes the sheet, which would lie over it.
  func leavesForLinks() -> some View { modifier(LeavesForLinks()) }
}
private struct LeavesForLinks: ViewModifier {
  @Environment(\.padBrowser) private var docs
  @Environment(\.dismiss) private var dismiss
  func body(content: Content) -> some View {
    content.transformEnvironment(\.openURL) { a in
      guard let docs else { return }
      a = OpenURLAction { u in
        if Links.way(u) == .inside { dismiss() }
        return docs.follow(u)
      }
    }
  }
}

/// The two parts of a split page and the bar between them.
struct PadSplit: Equatable {
  static let bar: CGFloat = 17
  static let least: CGFloat = 320
  var chat: CGRect, doc: CGRect, grip: CGRect

  static func of(_ size: CGSize, beside: Bool, open: Bool, chat share: CGFloat, doc: CGFloat) -> PadSplit {
    guard open else { return PadSplit(chat: CGRect(origin: .zero, size: size), doc: .zero, grip: .zero) }
    if beside {
      let w = clamp(size.width * share, size.width - bar)
      return PadSplit(chat: CGRect(x: 0, y: 0, width: w, height: size.height),
                      doc: CGRect(x: w + bar, y: 0, width: max(0, size.width - w - bar), height: size.height),
                      grip: CGRect(x: w, y: 0, width: bar, height: size.height))
    }
    let h = clamp(size.height * doc, size.height - bar)
    return PadSplit(chat: CGRect(x: 0, y: h + bar, width: size.width, height: max(0, size.height - h - bar)),
                    doc: CGRect(x: 0, y: 0, width: size.width, height: h),
                    grip: CGRect(x: 0, y: h, width: size.width, height: bar))
  }
  /// Neither part gets narrower than `least`, or than 40 % where there is less room (the keyboard is up).
  static func clamp(_ x: CGFloat, _ room: CGFloat) -> CGFloat {
    let m = min(least, max(0, room) * 0.4)
    return min(max(x, m), max(m, room - m))
  }
}

/// Where Alex stands in the wide layout.
@MainActor @Observable final class PadNav {
  enum Tab: Int, CaseIterable, Hashable {
    case jeff, sessions, eingang, kalender, buzz, mail
    var name: String { ["Jeff", "Sessions", "Eingang", "Kalender", "Buzz", "Mail"][rawValue] }
    var icon: String { ["house", "bubble.left.and.text.bubble.right", "tray", "calendar", "number", "envelope"][rawValue] }
  }
  /// What the Sessions tab shows beside its list. `new` counts up, so each "Neue Session" is a fresh page.
  enum Open: Hashable { case new(Int), session(String), jeff(Int), coordinator(String, String), project(String, String) }
  /// A project from the list or the Bereich menu: its coordinator, without one its page.
  func project(_ p: Project) { show(p.coordinated ? .coordinator(p.area, p.id) : .project(p.area, p.id)) }

  var tab: Tab = .sessions { didSet { if tab != .sessions { searching = false } } }
  private(set) var open: Open = .new(0)
  /// What was pushed over it (an Unter-Session, a session a report names).
  var path = NavigationPath()
  var query = ""
  var searching = false
  /// The document panes, by tab (Esc closes the one in front).
  private(set) var docs: [Tab: PadDocs] = Dictionary(uniqueKeysWithValues: Tab.allCases.map { ($0, PadDocs()) })
  /// The list is out (one choice for every tab); beside an open document it folds away until Alex takes a look.
  var list = true
  var peek = false
  /// This tab has a list beside its page.
  var hasList: Bool { tab != .jeff && tab != .kalender }
  /// … and it is folded away.
  var listFolded: Bool { hasList && !(docs[tab]?.isOpen == true ? peek : list) }
  func toggleList() { if docs[tab]?.isOpen == true { peek.toggle() } else { list.toggle() } }
  /// The server has been silent for a while (PadRoot).
  var late = false
  /// Why there is nothing to show; nil once a list came, and while the first try is under way.
  func notice(_ store: Store) -> Door? {
    if store.sessionsLoaded { return nil }
    return store.door ?? (late && !store.online ? .down : nil)
  }
  let buzz = PadSide(), mail = PadSide()
  /// The window is wider than high: the document stands beside the chat, else above it.
  var beside = true

  static let areaKey = "jeff.pad.area"

  func show(_ o: Open) { path = NavigationPath(); open = o; tab = .sessions }
  func newSession() {
    if case .new(let n) = open { show(.new(n + 1)) } else { show(.new(1)) }
  }
  func ask() {
    if case .jeff(let n) = open { show(.jeff(n + 1)) } else { show(.jeff(1)) }
  }
  func search() { tab = .sessions; searching = true }
  func session(_ id: String, _ store: Store, _ nav: AppNav) {
    if let s = store.index[id] { nav.area = s.area.flatMap { store.area($0)?.id } }
    show(.session(id))
  }

  /// The session on screen in the wide layout (the Eingang's stands in its own path, Core/EinNav.swift).
  var shown: String? {
    guard tab == .sessions, case .session(let id) = open else { return nil }
    return id
  }

  /// Which of Jeff and Sessions the narrow window's first tab stands for.
  private var home = Tab.sessions
  /// The pane of the place shown in a narrow window.
  func narrow(_ nav: AppNav, calendar: Bool) -> PadDocs { docs[calendar ? .kalender : [1: .eingang, 2: .buzz, 3: .mail][nav.tab] ?? home]! }

  /// The window got narrow: the iPhone's layout takes over where this one stands. `openSession`: the session really in
  /// front (a pushed Unter-Session).
  func toPhone(_ nav: AppNav, _ router: PushRouter, _ store: Store, openSession: String?) {
    nav.side = false
    home = tab == .jeff ? .jeff : .sessions
    nav.calendar = tab == .kalender
    nav.tab = [.eingang: 1, .buzz: 2, .mail: 3][tab] ?? 0
    nav.ein.toPhone(front: tab == .eingang)
    // The field keeps what Alex picked; without words it writes where the page stands (`follows` set by RootView).
    let mine = nav.start.isEmpty ? nil : nav.start.place
    defer { nav.follows = true; nav.start.place = mine ?? nav.home }
    if tab == .jeff { nav.area = nil; nav.go = .overview; return }
    if let id = tab == .sessions ? openSession ?? shown : shown { router.pending = .session(id); return }
    guard tab == .sessions else { return }
    switch open {
    case .new:
      // The words of the page "Neue Session" go on in the field.
      let place = nav.area.map { "neu:\($0)/\(nav.project ?? "")" } ?? "jeff:neu"
      if nav.start.isEmpty, let d = ChatKeep.shared.drafts[place] {
        nav.start.text = d.text; nav.start.files = d.files
        ChatKeep.shared.draft(place, "", [])
      }
      nav.go = .newSession
    case .jeff: nav.go = .ask
    case .session: nav.go = .overview
    case .coordinator(let a, let p): nav.pick(ProjectPlace(area: a, id: p))
    case .project(let a, let p): nav.pick(ProjectPlace(area: a, id: p, page: true))
    }
  }

  /// The window got wide again. `front`: the place of the composer in front (Composer.place).
  func toPad(_ nav: AppNav, _ store: Store, openSession: String?, front: String?) {
    nav.side = false
    nav.follows = false
    if nav.start.isEmpty { nav.start.place = .auto }
    tab = nav.calendar ? .kalender : [1: .eingang, 2: .buzz, 3: .mail][nav.tab] ?? .sessions
    nav.calendar = false
    nav.go = nil
    guard tab == .sessions else { return }
    // What is open goes with him when he goes on in the other of the two.
    defer { if tab != home, tab == .jeff || tab == .sessions, docs[home]!.isOpen { let d = docs[home]; docs[home] = docs[tab]; docs[tab] = d } }
    if let id = openSession { session(id, store, nav) }
    // Jeff's chat was open; else the start page (its field keeps the words), or the chosen Bereich beside its list.
    else if front?.hasPrefix("jeff:") == true { ask() }
    else if !nav.start.isEmpty || nav.start.pending != nil || nav.area == nil { tab = .jeff }
  }
}

/// What a chat keeps while its views are built anew, because the window changed its layout: the words and files in the
/// composer, a running dictation and the place in the transcript. Only on the iPad.
@MainActor final class ChatKeep {
  static let shared = ChatKeep()
  static var on = UIDevice.current.userInterfaceIdiom == .pad

  /// Cmd-Return was pressed: the composer in front sends.
  @Observable final class Tick { var n = 0 }
  let sendTick = Tick()
  /// The dictation it speaks to (a test brings its own).
  var desk = Dictation.shared
  struct Draft { var text = "", files: [Upload] = [] }
  struct Spot: Equatable { let row: String, step: Int }
  private(set) var drafts: [String: Draft] = [:]
  /// The row at the top of a transcript Alex scrolled up in, by chat; none = at its end.
  var spots: [String: Spot] = [:]
  /// The composers on screen, by place, and the one that came last.
  private var shown: [String: Int] = [:]
  private(set) var front: String?
  private(set) var swapping = false
  private var left: Set<String> = []
  private var end: Task<Void, Never>?

  func draft(_ place: String, _ text: String, _ files: [Upload]) {
    drafts[place] = text.isEmpty && files.isEmpty ? nil : Draft(text: text, files: files)
  }

  /// The layout changes now: composers that go and come back within this moment were never left.
  func swap() {
    swapping = true
    end?.cancel()
    end = Task {
      try? await Task.sleep(for: .seconds(1.5))
      if Task.isCancelled { return }
      swapping = false
      for p in left where shown[p] == nil { desk.leave(p) }
      left = []
    }
  }
  func up(_ place: String) { shown[place, default: 0] += 1; front = place }
  func down(_ place: String) {
    shown[place] = shown[place].flatMap { $0 > 1 ? $0 - 1 : nil }
    if front == place, shown[place] == nil, !swapping { front = nil }
  }
  /// Alex left this composer: a recording there ends, unless only the layout changes around it.
  func leave(_ place: String) {
    if swapping { left.insert(place) } else { desk.leave(place) }
  }
  /// This transcript comes back after a layout change where Alex had scrolled up: it must not jump to its end.
  func returns(_ chat: String?) -> Bool { Self.on && swapping && chat.flatMap { spots[$0] } != nil }
}

/// The Sessions tab's list: a Bereich's sessions by project. The rules are the Bereich page's (Views/Bereich.swift): a
/// session another one started stands under its parent (its state counts there), a coordinator's conversation is the
/// project's own line.
enum PadList {
  struct Row: Identifiable {
    let session: Session
    let kind: HomeKind
    /// Its running Unter-Sessions, indented under it (a waiting one is a row of its own).
    var kids: [Session] = []
    var id: String { session.id }
  }
  struct Group: Identifiable {
    /// The project's id; "" = sessions without one.
    let id: String
    let name: String
    var project: Project? = nil
    var rows: [Row] = []
    var last: Double = 0
    var closed: Bool { project?.closed != nil }
    /// Open at first: anything that waits, runs or is new.
    var busy: Bool { rows.contains { $0.kind.rank <= 2 } }
  }
  /// Rows of a group before "N weitere"; what waits, runs or is new always shows.
  static let rows = 6

  static func groups(area: String?, areas: Set<String>, index: SessionIndex, sessions: [Session], projects: [Project], query: String = "", now: Double = HomeStatus.now()) -> [Group] {
    let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
    let known = Dictionary(projects.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    let coordinates = { (s: Session) in s.coordinator.flatMap { known[$0] }?.coordinated == true }
    var by: [String: Group] = [:]
    // The search also finds a throwaway question that was put away (server/sessions hideThrowaways).
    for s in sessions where (s.archived != true || (!q.isEmpty && (s.autoHidden == true || s.ghost == true))) && s.area.flatMap({ areas.contains($0) ? $0 : nil }) == area && !coordinates(s) {
      if q.isEmpty {
        let parent = s.parent.flatMap { index[$0] }
        if let parent, !coordinates(parent), s.side == true || s.state != .waiting,
           HomeStatus.nested(s, under: parent, holds: { p in p.area.flatMap { areas.contains($0) ? $0 : nil } == area }) { continue }
      } else if s.side == true || s.title.range(of: q, options: [.caseInsensitive, .diacriticInsensitive]) == nil { continue }
      let p = s.project.flatMap { known[$0] }
      var g = by[p?.id ?? ""] ?? Group(id: p?.id ?? "", name: p?.name ?? (area == nil ? "Gespräche" : "Ohne Projekt"), project: p)
      g.rows.append(Row(session: s, kind: index.rowKind(s, now: now), kids: q.isEmpty ? index.kids(of: s).filter { HomeStatus.own($0, now: now) == .run } : []))
      g.last = max(g.last, HomeStatus.lastActive(s, kids: index.kids(of: s)))
      by[g.id] = g
    }
    // Projects without a session yet stand below the others; closed ones only with sessions.
    if q.isEmpty { for p in projects where p.closed == nil && by[p.id] == nil { by[p.id] = Group(id: p.id, name: p.name, project: p) } }
    for k in by.keys {
      by[k]!.rows.sort { a, b in
        let ra = min(a.kind.rank, 2), rb = min(b.kind.rank, 2)
        return ra != rb ? ra < rb : HomeStatus.activeOf(a.session) > HomeStatus.activeOf(b.session)
      }
    }
    return by.values.sorted { a, b in
      if a.closed != b.closed { return b.closed }
      return a.last != b.last ? a.last > b.last : a.name < b.name
    }
  }
}
