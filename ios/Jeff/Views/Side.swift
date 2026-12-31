// The Seitenleiste (DESIGN.md §12 "Seitenleiste"; Alex, 29 Dec): the way to everything that is not on the start page.
// Jeff's chat and Kalender on top, right under them the Bereiche with their projects, then what waits, runs and is new,
// and what is seen, older or hidden behind one line each. At its foot Alex's face (settings), the search and a new session.
import SwiftUI

/// The sessions of every Bereich by what they are now, each row once (the rules are Home's, Core/HomeStatus.swift).
struct SideList {
  var need: [HomeRow] = [], run: [HomeRow] = [], neu: [HomeRow] = [], seen: [HomeRow] = []
  /// Finished, too old for the lists, or never started.
  var old: [Session] = []
  /// Put away by Jeff (a throwaway question without activity for a day).
  var hidden: [Session] = []
  /// How many run and are new, children included (the numbers on the start page).
  var running = 0, fresh = 0
  /// Rows per Bereich; "" = without one.
  var count: [String: Int] = [:]
  /// What needs Alex per Bereich, children included.
  var waits: [String: Int] = [:]

  init(_ sessions: [Session], areas: [Area], now: Double) {
    let groups = HomeStatus.groups(sessions, areas: areas, now: now)
    var shown = Set<String>()
    for g in groups {
      running += g.run; fresh += g.neu; waits[g.id] = g.need + g.blocked
      for r in g.rows {
        switch r.kind {
        case .need: need.append(r)
        case .run: run.append(r)
        case .neu: neu.append(r)
        case .seen: seen.append(r)
        default: continue
        }
        count[g.id, default: 0] += 1
        shown.insert(r.id); shown.formUnion(r.kids.map(\.id))
      }
    }
    let last = { (r: HomeRow) in HomeStatus.lastActive(r.session, kids: r.kids) }
    need.sort { last($0) > last($1) }; run.sort { last($0) > last($1) }; neu.sort { last($0) > last($1) }; seen.sort { last($0) > last($1) }
    let index = SessionIndex(sessions)
    old = sessions.filter { s in s.archived != true && !shown.contains(s.id) && !HomeStatus.nested(s, under: s.parent.flatMap { index[$0] }) }.sorted { HomeStatus.activeOf($0) > HomeStatus.activeOf($1) }
    hidden = sessions.filter { $0.autoHidden == true || ($0.ghost == true && $0.ghostEnded != nil) }.sorted { HomeStatus.activeOf($0) > HomeStatus.activeOf($1) }
  }

  /// "4 laufen · 16 neu"
  var line: String {
    let p = HomeStatus.parts(need: 0, blocked: 0, run: running, neu: fresh).map(\.text)
    return p.isEmpty ? (seen.isEmpty ? "Keine offen" : seen.count == 1 ? "1 gesehene" : "\(seen.count) gesehene") : p.joined(separator: " · ")
  }

  /// Every session whose title has the words, newest first, also the hidden ones and closed Wegwerf-Chats.
  static func find(_ q: String, in sessions: [Session]) -> [Session] {
    let words = q.split(separator: " ").map(String.init)
    guard !words.isEmpty else { return [] }
    return sessions.filter { s in
      (s.archived != true || s.autoHidden == true || s.ghost == true) && s.side != true && words.allSatisfy { s.title.range(of: $0, options: [.caseInsensitive, .diacriticInsensitive]) != nil }
    }.sorted { HomeStatus.activeOf($0) > HomeStatus.activeOf($1) }
  }
}

struct SideMenu: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  @State private var query = ""
  @State private var more: Set<String> = []
  /// Its order holds while it is out (DESIGN.md "Sessionliste: Ordnung").
  @State private var order = HeldOrder()
  /// The Bereiche whose projects are out, kept on this device.
  @AppStorage(SideMenu.foldKey) private var folds = ""
  private var folded: Set<String> {
    get { Set(folds.split(separator: "\n").map(String.init)) }
    nonmutating set { folds = newValue.sorted().joined(separator: "\n") }
  }
  static let foldKey = "sideProjects"
  /// Bereiche whose projects did not load.
  @State private var missed: Set<String> = []
  @Environment(\.accessibilityReduceMotion) private var still
  @FocusState private var typing: Bool
  static let fresh = 4

  var body: some View {
    let areas = store.config?.areas ?? []
    let l = SideList(store.sessions, areas: areas, now: store.clock)
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 0) {
        if query.trimmingCharacters(in: .whitespaces).isEmpty { places; bereiche(l, areas); lists(l); rest(l) } else { found(areas) }
      }
      .padding(.horizontal, T.pad + T.inset).padding(.bottom, T.s6)
    }
    .scrollDismissesKeyboard(.interactively)
    .safeAreaInset(edge: .top, spacing: T.s2) {
      Text(store.config?.agent.name ?? "Jeff").font(.title2.bold()).foregroundStyle(T.ink).accessibilityAddTraits(.isHeader)
        .frame(maxWidth: .infinity, minHeight: T.round, alignment: .leading)
        .windowButtons(fit: true)
        .padding(.horizontal, T.pad + T.inset)
        .background { HeadGround() }
    }
    .safeAreaInset(edge: .bottom, spacing: 0) { foot }
    .background(T.ground.ignoresSafeArea())
    .task { await store.loadAllProjects() }
  }

  // MARK: Rows

  @ViewBuilder private var places: some View {
    row("Jeffs Chat", icon: "bubble.left") { nav.ask() }
    row("Kalender", icon: "calendar") { nav.side = false; nav.calendar = true }
    row("MacBook", icon: "laptopcomputer") { nav.side = false; nav.remote = true }
  }

  @ViewBuilder private func lists(_ l: SideList) -> some View {
    if !l.need.isEmpty { section("Braucht dich", l.need.count); sessions(l.need, key: "need") }
    if !l.run.isEmpty { section("Läuft", l.running); sessions(l.run, key: "run") }
    if !l.neu.isEmpty {
      section("Neu", l.fresh)
      sessions(more.contains("neu") ? l.neu : Array(l.neu.prefix(Self.fresh)), key: "neu")
      unfold("neu", l.neu.count - Self.fresh) { "\($0) weitere neue" }
    }
    if !store.sessionsLoaded, store.sessions.isEmpty { EmptyLine(text: store.error ?? "Lädt …").padding(.top, T.s3) }
  }

  /// Right under the places, before the sessions: a name opens the Bereich, its own arrow folds the projects out under it
  /// (Alex, 29 Dec: "wie kommen wir zu den Bereichen/Projekten?").
  @ViewBuilder private func bereiche(_ l: SideList, _ areas: [Area]) -> some View {
    section("Bereiche")
    ForEach(areas) { a in
      let list = store.projects[a.id]?.projects.filter { $0.closed == nil }
      let out = folded.contains(a.id) && list?.isEmpty != true
      HStack(spacing: 0) {
        areaRow(a, waits: Self.waits(l, a.id, store.eingang), count: l.count[a.id] ?? 0)
        // The numbers stand in one column, with an arrow or without.
        if list?.isEmpty != true { arrow(a, out) } else { Color.clear.frame(width: T.round, height: 1) }
      }
      .background { if nav.tab == 0 && nav.area == a.id { RoundedRectangle(cornerRadius: T.cardRadius, style: .continuous).fill(T.surface).padding(.horizontal, -T.gap) } }
      if out {
        if let list { ForEach(list, id: \.path) { projectRow($0, a) } }
        else { EmptyLine(text: missed.contains(a.id) ? "Projekte gerade nicht zu laden." : "Lädt …").padding(.leading, T.s8) }
      }
    }
    HStack(spacing: 0) {
      row("Ohne Bereich", count: l.count[""]) { Circle().strokeBorder(T.ink2, lineWidth: 1.2).frame(width: 22, height: 22) } action: { nav.loose() }
      Color.clear.frame(width: T.round, height: 1)
    }
  }

  /// What waits for Alex in a Bereich: its sessions (as under "Braucht dich") and what else of it lies in the Eingang.
  static func waits(_ l: SideList, _ area: String, _ eingang: [EinItem]) -> Int {
    (l.waits[area] ?? 0) + eingang.filter { $0.area == area && $0.session == nil }.count
  }

  private func areaRow(_ a: Area, waits: Int, count: Int) -> some View {
    Button { nav.pick(a.id) } label: {
      HStack(spacing: T.gapBar) {
        AreaTile(area: a).frame(width: 24)
        Text(a.label).font(.body).foregroundStyle(T.ink).lineLimit(2).multilineTextAlignment(.leading)
        Spacer(minLength: 0)
        if waits > 0 {
          HStack(spacing: T.s1) { Circle().fill(T.stNeed).frame(width: 7, height: 7); Text("\(waits)").monospacedDigit() }.font(T.ui).foregroundStyle(T.stNeed)
        } else if count > 0 { Text("\(count)").font(T.ui).monospacedDigit().foregroundStyle(T.ink2) }
      }
      .frame(minHeight: T.rowHeight).contentShape(Rectangle())
    }
    .buttonStyle(SidePress())
    .accessibilityLabel(a.label)
    .accessibilityValue(waits > 0 ? (waits == 1 ? "Etwas wartet auf dich" : "\(waits) warten auf dich") : count > 0 ? "\(count) offen" : "")
    .accessibilityAddTraits(nav.tab == 0 && nav.area == a.id ? .isSelected : [])
  }

  private func arrow(_ a: Area, _ out: Bool) -> some View {
    Button {
      withAnimation(still ? nil : .snappy(duration: 0.22)) { folded = out ? folded.subtracting([a.id]) : folded.union([a.id]) }
      if !out { Task { await store.loadProjects(a.id); if store.projects[a.id] == nil { missed.insert(a.id) } else { missed.remove(a.id) } } }
    } label: {
      Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(T.ink2)
        .rotationEffect(.degrees(out ? 90 : 0))
        .frame(width: T.round, alignment: .trailing).frame(minHeight: T.round, maxHeight: .infinity).contentShape(Rectangle())
    }
    .buttonStyle(SidePress())
    .accessibilityLabel("Projekte in \(a.label) \(out ? "zuklappen" : "aufklappen")")
  }

  /// A project leads to its coordinator, one without to its page (as in the web's list).
  private func projectRow(_ p: Project, _ a: Area) -> some View {
    Button { nav.pick(ProjectPlace(area: a.id, id: p.id, page: !p.coordinated)) } label: {
      HStack(spacing: T.gapBar) {
        ProjectIcon(id: p.id, name: p.name, size: 20)
        Text(p.name).font(T.ui).foregroundStyle(T.ink).lineLimit(2).multilineTextAlignment(.leading)
        Spacer(minLength: 0)
        if p.coordinated {
          if let s = store.coordinatorOf(p), case let k = HomeStatus.own(s, now: store.clock), k.rank <= 2 { StatusMark(kind: k, failed: s.state == .failed, compact: true) }
          else { Image(systemName: "bubble.left.and.text.bubble.right").font(.system(size: 13)).foregroundStyle(T.ink3) }
        }
      }
      .padding(.leading, T.s8).frame(minHeight: T.rowHeight).contentShape(Rectangle())
    }
    .buttonStyle(SidePress())
    .accessibilityLabel(p.coordinated ? "Koordinator \(p.name), \(a.label)" : "Projekt \(p.name), \(a.label)")
  }

  @ViewBuilder private func rest(_ l: SideList) -> some View {
    if !l.seen.isEmpty || !l.old.isEmpty || !l.hidden.isEmpty { section("Weitere") }
    if more.contains("seen") { sessions(l.seen, key: "seen") } else { unfold("seen", l.seen.count) { $0 == 1 ? "1 gesehene" : "\($0) gesehene" } }
    if more.contains("old") { plain(l.old) } else { unfold("old", l.old.count) { "\($0) erledigt oder älter" } }
    if more.contains("hidden") { plain(l.hidden) } else { unfold("hidden", l.hidden.count) { "\($0) ausgeblendet" } }
  }

  @ViewBuilder private func found(_ areas: [Area]) -> some View {
    let q = query.trimmingCharacters(in: .whitespaces)
    let hit = { (t: String) in t.range(of: q, options: [.caseInsensitive, .diacriticInsensitive]) != nil }
    let ps = areas.flatMap { a in (store.projects[a.id]?.projects ?? []).filter { $0.closed == nil && hit($0.name) } }
    let ss = SideList.find(q, in: store.sessions)
    ForEach(areas.filter { hit($0.label) }) { a in row(a.label) { AreaTile(area: a) } action: { nav.pick(a.id) } }
    ForEach(ps, id: \.path) { p in
      row(p.name) { ProjectIcon(id: p.id, name: p.name, size: 22) } action: { nav.pick(ProjectPlace(area: p.area, id: p.id, page: !p.coordinated)) }
    }
    plain(Array(ss.prefix(60)))
    if ss.isEmpty && ps.isEmpty && !areas.contains(where: { hit($0.label) }) { EmptyLine(text: "Keine Treffer.").padding(.top, T.s3) }
  }

  private func section(_ name: String, _ n: Int? = nil) -> some View {
    HStack {
      Text(name)
      Spacer(minLength: 0)
      if let n { Text("\(n)").monospacedDigit() }
    }
    .font(T.ui).foregroundStyle(T.ink2)
    .padding(.top, T.s6).padding(.bottom, T.s1)
    .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
  }

  @ViewBuilder private func sessions(_ rows: [HomeRow], key: String) -> some View {
    ForEach(order.arrange(key, rows, hold: true, id: \.id)) { r in
      SideSession(session: r.session, kind: r.kind) { nav.open(r.id) }
      ForEach(r.kids) { k in SideSession(session: k, kind: HomeStatus.own(k, now: store.clock), kid: true) { nav.open(k.id) } }
    }
  }
  private func plain(_ list: [Session]) -> some View {
    ForEach(list) { s in SideSession(session: s, kind: HomeStatus.own(s.asListed, now: store.clock)) { nav.open(s.id) } }
  }
  @ViewBuilder private func unfold(_ key: String, _ n: Int, _ text: (Int) -> String) -> some View {
    if n > 0 && !more.contains(key) {
      Button { withAnimation(.snappy(duration: 0.2)) { _ = more.insert(key) } } label: {
        Text(text(n)).font(T.ui).foregroundStyle(T.ink2).monospacedDigit().frame(maxWidth: .infinity, minHeight: T.rowHeight, alignment: .leading).contentShape(Rectangle())
      }
      .buttonStyle(SidePress())
    }
  }

  private func row(_ label: String, icon: String, on: Bool = false, _ action: @escaping () -> Void) -> some View {
    row(label, on: on) { Image(systemName: icon).font(.system(size: 18)).foregroundStyle(T.ink) } action: { action() }
  }
  private func row<I: View>(_ label: String, on: Bool = false, count: Int? = nil, @ViewBuilder icon: () -> I, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      HStack(spacing: T.gapBar) {
        icon().frame(width: 24)
        Text(label).font(.body).foregroundStyle(T.ink).lineLimit(2).multilineTextAlignment(.leading)
        Spacer(minLength: 0)
        if let count, count > 0 { Text("\(count)").font(T.ui).monospacedDigit().foregroundStyle(T.ink2) }
      }
      .frame(minHeight: T.rowHeight)
      .background { if on { RoundedRectangle(cornerRadius: T.cardRadius, style: .continuous).fill(T.surface).padding(.horizontal, -T.gap) } }
      .contentShape(Rectangle())
    }
    .buttonStyle(SidePress())
    .accessibilityAddTraits(on ? .isSelected : [])
  }

  // MARK: Foot

  private var foot: some View {
    HStack(spacing: T.gapBar) {
      if !typing {
        Button { nav.side = false; nav.settings = true } label: { ProfileFace(size: T.round) }
          .buttonStyle(.plain).accessibilityLabel("Profil und Einstellungen").transition(.opacity)
      }
      HStack(spacing: T.gap) {
        Image(systemName: "magnifyingglass").foregroundStyle(T.ink2).accessibilityHidden(true)
        TextField("Suchen", text: $query, prompt: Text("Suchen").foregroundStyle(T.ink2)).focused($typing).submitLabel(.search)
          .textInputAutocapitalization(.never).autocorrectionDisabled().tint(T.ink)
        if !query.isEmpty {
          Button { query = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(T.ink2).padding(T.s2).contentShape(Rectangle()).padding(-T.s2) }
            .buttonStyle(.plain).accessibilityLabel("Suche leeren")
        }
      }
      .font(T.body).padding(.horizontal, T.s4).frame(minHeight: T.round)
      .background(T.surface, in: Capsule())
      .contentShape(Capsule()).onTapGesture { typing = true }
      Button { nav.newSession() } label: {
        Image(systemName: "square.and.pencil").font(.system(size: 18, weight: .medium)).foregroundStyle(T.onInk)
          .frame(width: T.round, height: T.round).background(T.ink, in: Circle()).contentShape(Circle())
      }
      .buttonStyle(ComposerPress())
      .accessibilityLabel("Neue Session")
    }
    .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    .padding(.horizontal, T.pad).padding(.top, T.s2)
    .padding(.bottom, Keyboard.shared.up ? T.s2 : max(T.s1, T.s6 - NavBar.safeBottom))
    .background { HeadGround().rotationEffect(.degrees(180)).ignoresSafeArea(edges: .bottom) }
    .animation(.snappy(duration: 0.2), value: typing)
  }
}

/// One session in the Seitenleiste: its title and its mark, nothing else.
private struct SideSession: View {
  let session: Session
  let kind: HomeKind
  var kid = false
  let action: () -> Void
  var body: some View {
    let named = HomeStatus.btwTitle(session)
    Button(action: action) {
      HStack(spacing: T.gap) {
        if named.btw { MiniTag(text: "btw") }
        if session.call == true { CallMark() }
        Text(named.title).font(kid ? T.ui : .body).foregroundStyle(kid ? T.read : kind.rank >= 3 ? T.ink2 : T.ink).lineLimit(1)
          .frame(maxWidth: .infinity, alignment: .leading)
        StatusLabel(session: session, kind: kind, compact: true).frame(width: 20)
      }
      .padding(.leading, kid ? T.s4 : 0)
      .frame(minHeight: T.rowHeight).contentShape(Rectangle())
    }
    .buttonStyle(SidePress())
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isButton)
  }
}

/// A row under the finger: a quiet ground past its text, like the chosen one.
struct SidePress: ButtonStyle {
  func makeBody(configuration c: Configuration) -> some View {
    c.label
      .background { RoundedRectangle(cornerRadius: T.cardRadius, style: .continuous).fill(T.ink.opacity(c.isPressed ? 0.07 : 0)).padding(.horizontal, -T.gap) }
      .animation(.easeOut(duration: 0.12), value: c.isPressed)
  }
}

// MARK: - The way out and in

/// The app with its Seitenleiste: the page moves to the right under a veil; a tap on it, a swipe to the left or VoiceOver's
/// escape closes it.
struct SideFrame<Page: View>: View {
  @Environment(AppNav.self) private var nav
  @Environment(\.accessibilityReduceMotion) private var still
  @ViewBuilder var page: () -> Page
  /// How far a finger has pushed it back.
  @State private var drag: CGFloat = 0
  static func width(_ w: CGFloat) -> CGFloat { min(w * 0.85, 360) }

  var body: some View {
    GeometryReader { g in
      let w = Self.width(g.size.width), out = nav.side ? w + drag : 0
      ZStack(alignment: .leading) {
        if nav.side {
          SideMenu().frame(width: w).gesture(close(w))
            .transition(still ? .opacity : .opacity.combined(with: .offset(x: -T.s8)))
            .accessibilityAction(.escape) { nav.side = false }
        }
        page()
          .accessibilityHidden(nav.side)
          .frame(width: g.size.width, height: g.size.height)
          .overlay {
            if nav.side {
              Rectangle().fill(T.ground.opacity(0.55)).ignoresSafeArea()
                .contentShape(Rectangle())
                .onTapGesture { nav.side = false }
                .gesture(close(w))
                .accessibilityLabel("Menü schließen").accessibilityAddTraits(.isButton)
                .accessibilityAction { nav.side = false }
                .transition(.opacity)
            }
          }
          .background { if nav.side { T.ground.ignoresSafeArea().shadow(color: .black.opacity(0.18), radius: 18) } }
          .offset(x: out)
      }
      .animation(still ? .easeOut(duration: 0.15) : .snappy(duration: 0.32), value: nav.side)
    }
    .onChange(of: nav.side) { drag = 0 }
  }
  private func close(_ w: CGFloat) -> some Gesture {
    DragGesture(minimumDistance: 14)
      .onChanged { v in if abs(v.translation.width) > abs(v.translation.height) || drag < 0 { drag = max(-w, min(0, v.translation.width)) } }
      .onEnded { v in
        if v.translation.width < -60 && abs(v.translation.width) > abs(v.translation.height) || v.predictedEndTranslation.width < -w / 2 && drag < 0 { nav.side = false }
        else { withAnimation(still ? nil : .snappy(duration: 0.25)) { drag = 0 } }
      }
  }
}

extension View {
  /// A swipe from the left edge of an overview brings the Seitenleiste (a pushed page has the system's way back there).
  func sideSwipe() -> some View { modifier(SideSwipe()) }
}
private struct SideSwipe: ViewModifier {
  @Environment(AppNav.self) private var nav
  func body(content: Content) -> some View {
    content.simultaneousGesture(DragGesture(minimumDistance: 24, coordinateSpace: .global).onEnded { v in
      if v.startLocation.x < 28, v.translation.width > 60, abs(v.translation.height) < 60 { Keyboard.dismiss(); nav.side = true }
    })
  }
}

// MARK: - Ohne Bereich

/// "Ohne Bereich" from the Seitenleiste: every open session without one, as on Home.
struct LooseView: View {
  @Environment(Store.self) private var store
  @Environment(\.dismiss) private var dismiss
  @State private var order = HeldOrder()
  var body: some View {
    let g = HomeStatus.groups(store.sessions, areas: store.config?.areas ?? [], now: store.clock).first { $0.id.isEmpty }
    ScrollView {
      VStack(alignment: .leading, spacing: 0) {
        ForEach(order.arrange("rows", g?.rows ?? [], hold: true, id: \.id)) { r in
          line(r.session, r.kind)
          ForEach(r.kids) { k in line(k, HomeStatus.own(k, now: store.clock), kid: true) }
        }
        if g == nil { EmptyLine(text: store.sessionsLoaded ? "Keine offenen Sessions." : "Lädt …") }
      }
      .padding(.horizontal, T.pad - T.padRowX + T.inset).padding(.bottom, T.s8)
    }
    .refreshable { order = HeldOrder(); await store.refresh() }
    .overviewHead { RootHeader(back: { dismiss() }, title: "Ohne Bereich", sub: countText(g?.parts ?? [])).background { HeadGround() } }
    .buzzPage()
  }
  private func line(_ s: Session, _ k: HomeKind, kid: Bool = false) -> some View {
    NavigationLink(value: s.id) { HomeRowView(session: s, kind: k, kid: kid) }.buttonStyle(HomeRowStyle())
  }
}
