// The iPad's Sessions tab: on the left only the chosen Bereich's projects and sessions (search, folding groups, each
// session's state, the Bereich in the title), on the right the chat, the iPhone's own (Views/Sessions.swift, Home.swift).
import SwiftUI

struct PadSessions: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  @Environment(PadNav.self) private var pad
  var body: some View {
    @Bindable var pad = pad
    PadColumns { PadSidebar() } detail: {
      NavigationStack(path: $pad.path) {
        page.id(pad.open).padDestinations()
      }
    }
    .onAppear(perform: startArea)
    .onChange(of: store.config?.areas.map(\.id)) { startArea() }
    .task(id: store.config?.areas.map(\.id)) { await store.loadAllProjects() }
    .onChange(of: nav.area) { UserDefaults.standard.set(nav.area ?? "", forKey: PadNav.areaKey) }
  }

  @ViewBuilder private var page: some View {
    switch pad.open {
    case .session(let id): SessionView(id: id)
    case .jeff(let n): JeffChatView(focus: n > 0)
    case .coordinator(let area, let id): CoordinatorChatView(area: area, id: id)
    case .project(let area, let id): BereichView(areaId: area, start: id)
    case .new(let n):
      if let a = nav.area, store.area(a) != nil {
        NewSessionView(areaId: a, focus: n > 0) { pad.show(.session($0)) }.id(a)
      } else { JeffChatView(focus: n > 0, fresh: true) }
    }
  }

  /// The Bereich Alex last had here, else the first one. "" = "Ohne Bereich", his own choice.
  private func startArea() {
    guard nav.area == nil, let areas = store.config?.areas, let first = areas.first, pad.shown == nil else { return }
    let last = UserDefaults.standard.string(forKey: PadNav.areaKey)
    if last == "" { return }
    nav.area = areas.first { $0.id == last }?.id ?? first.id
  }
}

struct PadSidebar: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  @Environment(PadNav.self) private var pad
  @Environment(\.scenePhase) private var phase
  @Environment(\.accessibilityReduceMotion) private var still
  /// Groups Alex folded or opened himself, and those that show every row.
  @State private var folds: [String: Bool] = [:]
  @State private var all: Set<String> = []
  /// The list is always in view: its order holds until the Bereich changes or the app was away (DESIGN.md
  /// "Sessionliste: Ordnung"); what is new comes in on top.
  @State private var order = HeldOrder()
  @FocusState private var typing: Bool

  private var groups: [PadList.Group] {
    let areas = Set(store.config?.areas.map(\.id) ?? [])
    let gs = PadList.groups(area: nav.area, areas: areas, index: store.index, sessions: store.sessions, projects: nav.area.flatMap { store.projects[$0]?.projects } ?? [], query: pad.query, now: store.clock)
    guard pad.query.isEmpty else { return gs }
    let key = nav.area ?? ""
    return order.arrange(key, gs, hold: true, id: \.id).map { g in
      var g = g
      g.rows = order.arrange("\(key)/\(g.id)", g.rows, hold: true, id: \.id)
      return g
    }
  }

  var body: some View {
    @Bindable var pad = pad
    let gs = groups
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 0) {
        SearchField(prompt: "Sessions suchen", text: $pad.query, focus: $typing).padProbe("list.search")
        ForEach(gs) { g in
          let open = fold(g)
          header(g, open)
          if open.wrappedValue { rows(g) }
        }
        if gs.isEmpty { EmptyLine(text: pad.query.isEmpty ? (store.sessionsLoaded ? "Keine Sessions." : "Lädt …") : "Keine Treffer.").padProbe("list.empty") }
      }
      .padding(.horizontal, T.pad).padding(.bottom, T.s8)
    }
    .scrollDismissesKeyboard(.interactively)
    .refreshable { order = HeldOrder(); await store.refresh(); await load() }
    .padList { areaMenu }
    .onChange(of: pad.searching, initial: true) { if pad.searching { typing = true } }
    .onChange(of: typing) { pad.searching = typing }
    .task(id: nav.area) { await load() }
    .onChange(of: nav.area) { order = HeldOrder(); all = [] }
    .onChange(of: phase) { if phase == .background { order = HeldOrder() } }
  }

  private func load() async { if let a = nav.area { await store.loadProjects(a) } }

  private func fold(_ g: PadList.Group) -> Binding<Bool> {
    Binding(get: { !pad.query.isEmpty || (folds["\(nav.area ?? "")/\(g.id)"] ?? (!g.closed && !g.rows.isEmpty)) },
            set: { folds["\(nav.area ?? "")/\(g.id)"] = $0 })
  }

  /// A project's name opens its coordinator (without one its page), also over a session of another project; its own
  /// arrow folds (Alex, 29 Dec; web SessionTree.tsx). "Ohne Projekt" has nothing to open: the whole line folds.
  private func header(_ g: PadList.Group, _ open: Binding<Bool>) -> some View {
    let toggle = { withAnimation(still ? nil : .snappy(duration: 0.25)) { open.wrappedValue.toggle() } }
    let on = g.project.map { pad.open == .coordinator($0.area, $0.id) || pad.open == .project($0.area, $0.id) } ?? false
    return HStack(spacing: 0) {
      Button { if let p = g.project { pad.project(p) } else { toggle() } } label: {
        HStack(spacing: T.gapIcon) {
          Text(g.closed ? "\(g.name) · abgeschlossen" : g.name).font(.subheadline.weight(.semibold)).foregroundStyle(on ? T.ink : T.ink2).lineLimit(1)
          // The coordinator has no row of its own: what it needs or does stands on its line.
          if let s = g.project.flatMap({ $0.coordinated ? store.coordinatorOf($0) : nil }), case let k = HomeStatus.own(s, now: store.clock), k.rank <= 2 {
            StatusMark(kind: k, failed: s.state == .failed, compact: true)
          }
          Spacer(minLength: 0)
        }
        .frame(minHeight: T.round).contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityAddTraits(on ? [.isHeader, .isSelected] : .isHeader)
      .accessibilityHint(g.project.map { $0.coordinated ? "Öffnet den Koordinator" : "Öffnet das Projekt" } ?? "")
      Button(action: toggle) {
        Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(T.ink2)
          .rotationEffect(.degrees(open.wrappedValue ? 90 : 0))
          .frame(width: T.round, height: T.round, alignment: .trailing).contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel("\(g.name) \(open.wrappedValue ? "zuklappen" : "aufklappen")")
    }
    .background { RoundedRectangle(cornerRadius: T.cardRadius, style: .continuous).fill(on ? T.pick : .clear).padding(.horizontal, -T.gap) }
    .padProbe("list.group")
  }

  @ViewBuilder private func rows(_ g: PadList.Group) -> some View {
    let shown = pad.query.isEmpty && !all.contains(g.id) ? g.rows.enumerated().filter { $0.offset < PadList.rows || $0.element.kind.rank <= 2 }.map(\.element) : g.rows
    ForEach(shown) { r in
      PadRow(title: HomeStatus.btwTitle(r.session).title, line: line(r.session, r.kind), need: r.kind.rank == 0, strong: r.kind.rank <= 2, t3: r.session.isT3, call: r.session.call == true, on: pad.open == .session(r.id)) {
        StatusMark(kind: r.kind, failed: r.session.state == .failed, compact: true)
      } action: { pad.show(.session(r.id)) }
      ForEach(r.kids) { k in
        let kind = HomeStatus.own(k, now: store.clock)
        PadRow(title: HomeStatus.btwTitle(k).title, line: line(k, kind), t3: k.isT3, call: k.call == true, kid: true, on: pad.open == .session(k.id)) {
          StatusMark(kind: kind, failed: false, compact: true)
        } action: { pad.show(.session(k.id)) }
      }
    }
    if g.rows.count > shown.count {
      Button { withAnimation { _ = all.insert(g.id) } } label: {
        Text("\(g.rows.count - shown.count) weitere").font(T.meta).foregroundStyle(T.ink2).frame(maxWidth: .infinity, minHeight: 40, alignment: .leading).contentShape(Rectangle())
      }
      .buttonStyle(.plain)
    }
    if g.rows.isEmpty { Text("Keine Sessions.").font(T.meta).foregroundStyle(T.ink2).padding(.bottom, T.s2) }
  }

  /// One quiet line: what it needs or does, else when something last happened.
  private func line(_ s: Session, _ kind: HomeKind) -> String {
    if kind.rank <= 1 { return kind.word }
    return shortTime(Date(timeIntervalSince1970: HomeStatus.activeOf(s) / 1000))
  }

  private func choose(_ id: String?) { nav.area = id; pad.query = "" }

  /// The Bereich, the list's title: a tap changes it. The arrows lie on a round ground of their own, so it reads as a menu
  /// and not as a heading; a long name gives way before them.
  private var areaMenu: some View {
    let areas = store.config?.areas ?? []
    let area = store.area(nav.area)
    return Menu {
      // Each Bereich with its coordinators under it: one tap to any of them.
      ForEach(areas) { a in
        Section {
          Toggle(a.label, isOn: Binding(get: { nav.area == a.id }, set: { _ in choose(a.id) }))
          ForEach(store.coordinated(a.id)) { p in
            Button { choose(a.id); pad.project(p) } label: { Label(p.name, systemImage: "bubble.left.and.text.bubble.right") }
              .accessibilityLabel("Koordinator \(p.name), \(a.label)")
          }
        }
      }
      Section { Toggle("Ohne Bereich", isOn: Binding(get: { nav.area == nil }, set: { _ in choose(nil) })) }
    } label: {
      HStack(spacing: T.gap) {
        Group {
          if let area { AreaTile(area: area, size: 24) }
          // Jeff's figure is narrower than a tile: on a ground of its own it starts on the list's edge like the others.
          else { AllTile(size: 18).frame(width: 24, height: 24).background(T.chip, in: RoundedRectangle(cornerRadius: 24 * 0.26, style: .continuous)) }
        }
        .padProbe("list.tile")
        Text(area?.label ?? "Ohne Bereich").font(PadHead.font).lineLimit(1).truncationMode(.tail).padProbe("list.name")
        Image(systemName: "chevron.up.chevron.down").font(.system(size: 11, weight: .semibold)).foregroundStyle(T.ink2)
          .frame(width: 24, height: 24).background(T.chip, in: Circle()).padProbe("list.arrows")
      }
      .foregroundStyle(T.ink).frame(minHeight: T.round).contentShape(Rectangle())
    }
    .contentShape(.hoverEffect, Capsule().inset(by: T.s1)).hoverEffect(.highlight)
    .accessibilityLabel("Bereich: \(area?.label ?? "Ohne Bereich")")
    .accessibilityAddTraits(.isHeader)
  }
}

/// A session in the list: its state, the title on up to two lines, one quiet line below.
private struct PadRow<Mark: View>: View {
  let title: String
  let line: String
  var need = false
  var strong = false
  var t3 = false
  var call = false
  /// An Unter-Session: indented on the tree line, smaller, one line.
  var kid = false
  let on: Bool
  @ViewBuilder var mark: () -> Mark
  let action: () -> Void
  var body: some View {
    Button(action: action) {
      HStack(spacing: T.gapBar) {
        mark().frame(width: 20, alignment: .leading).treeAnchor()
        VStack(alignment: .leading, spacing: T.s05) {
          HStack(alignment: .firstTextBaseline, spacing: T.gapIcon) {
            if call { CallMark() }
            Text(title).font(kid ? .subheadline : .body.weight(strong ? .semibold : .regular)).foregroundStyle(kid ? T.read : T.ink).lineLimit(kid ? 1 : 2).multilineTextAlignment(.leading)
          }
          HStack(spacing: T.gapIcon) {
            if t3 { T3Logo(size: 14) }
            Text(line).font(T.meta).monospacedDigit().foregroundStyle(need ? T.stNeed : T.ink2).lineLimit(1)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .padding(.vertical, kid ? T.s1 : T.padRowY).frame(minHeight: kid ? 44 : T.rowHeight)
      .padding(.leading, kid ? T.s6 : 0)
      .treeLine(kid, gap: T.gap)
      .background { RoundedRectangle(cornerRadius: T.cardRadius, style: .continuous).fill(on ? T.pick : .clear).padding(.horizontal, -T.gap) }
      .contentShape(Rectangle())
      .padProbe("list.row")
    }
    .buttonStyle(.plain)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
  }
}
