// A Bereich on the phone, like the web's (web/src/ui/views/Bereich.tsx, lib/bereichModel.ts; Alex, 22 Dec): every
// session exactly once. "Braucht dich" on top, then the projects with open work (icon, name, one line of the Ziel, its
// state; under it its running and newly answered sessions), the others folded ("N weitere Projekte ohne offene
// Arbeit", "Abgeschlossen (N)"), "Ohne Projekt", then the web's right column: coming Meetings, "Zuletzt fertig",
// "Gemerkt im Bereich". A tap on a project narrows this view to it: Braucht dich, Läuft, Fertig, Meetings, then its
// Projektkontext (Ziel, Stand, Regeln, the page, Gemerkt) and documents; "‹" widens it again. With a coordinator the
// tap opens its conversation instead (Alex, 29 Dec), and the pill there this page. Long press: abschließen /
// wieder öffnen, with Rückgängig. At most five rows per list, then "Alle anzeigen".
import QuickLook
import SwiftUI

struct BereichView: View {
  @Environment(\.dynamicTypeSize) private var dynamicType
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  let areaId: String
  /// Shown in place of Home's overview (the Bereich pill chose it): no back button, no composer; the frame's head
  /// and plus ("Neue Session in …") take their place.
  var embedded = false

  /// Opened as this project's page from a session, the coordinator or the iPad's list: back leads there, not to the
  /// whole Bereich.
  var start: String? = nil

  init(areaId: String, embedded: Bool = false, start: String? = nil) {
    self.areaId = areaId; self.embedded = embedded; self.start = start
    _filter = State(initialValue: start)
  }

  @Environment(\.pad) private var pad
  @State private var filter: String?
  @State private var error: String?
  @State private var showArchived = false
  @State private var closedOpen = false
  /// Sections and groups that show everything ("Alle anzeigen").
  @State private var all: Set<String> = []
  @State private var adding = false
  @State private var newName = ""
  /// The session "Neues Projekt …" (long press) puts into the new project.
  @State private var newFor: Session?
  @State private var undo: Undo?
  /// DESIGN.md "Sessionliste: Ordnung": once a session opens over this list, its order holds (status changes in
  /// place), so Alex comes back to the list he left; pull to refresh or the app going to the background sorts again.
  @State private var order = HeldOrder()
  @State private var hold = false
  @Environment(\.scenePhase) private var phase
  @Environment(\.dismiss) private var dismiss

  struct Undo: Equatable { let project: Project; let closed: Bool; let text: String; let t0: Date }
  /// A coordinated project's own views (Koordinator.swift): its conversation and its settings.
  enum CoordDest: Hashable { case chat(String, String), settings(String, String) }
  @State private var settingsOf: CoordDest?
  /// Its view's tab: "Sessions" or "Kontext"; "direkt": the project's plain list (start a session directly).
  @State private var coordTab = 0
  static let compact = 5

  var area: Area? { store.area(areaId) }
  private var pj: ProjectList? { store.projects[areaId] }
  private var projects: [Project] { pj?.projects ?? [] }
  private var fp: Project? { projects.first { $0.id == filter } }
  /// A project the list does not know (yet) counts as none, unless the list is still loading.
  private func projOf(_ s: Session) -> String? {
    guard let p = s.project else { return nil }
    return pj == nil || projects.contains(where: { $0.id == p }) ? p : nil
  }
  private func inScope(_ s: Session) -> Bool { filter == nil || s.project == filter }
  /// The conversation of a project whose coordinator is on: never a row, never "läuft" (web lib/bereichModel.ts).
  private func isCoordinator(_ s: Session) -> Bool {
    guard let c = s.coordinator else { return false }
    return projects.contains { $0.id == c && $0.coordinated }
  }
  /// Like the web: a session another one started sits under its parent, unless it waits for Alex; a side
  /// question (/btw) always sits there; a /branch copy is a session of its own.
  private func nested(_ s: Session) -> Bool {
    guard let parent = s.parent.flatMap({ store.index[$0] }) else { return false }
    // A coordinator (on) is the project's conversation: its sessions stand in the project like any other.
    if isCoordinator(parent) { return false }
    // Its parent in another Bereich (in a project's view: another project) is not in this list: a row of its own.
    return HomeStatus.nested(s, under: parent) { $0.area == areaId && inScope($0) } && (s.side == true || s.state != .waiting)
  }
  /// From the store's index (Core/SessionIndex.swift): one lookup, not a search through every session per row.
  private func kids(_ id: String) -> [Session] {
    (store.index.children[id] ?? []).filter { $0.side == true || $0.state != .waiting }
  }
  /// Newest activity first, a parent counting its children (DESIGN.md "Sessionliste: Ordnung").
  private func lastOf(_ s: Session) -> Double { HomeStatus.lastActive(s, kids: kids(s.id)) }
  private func newest(_ ss: [Session]) -> [Session] { ss.map { ($0, lastOf($0)) }.sorted { $0.1 > $1.1 }.map(\.0) }
  private var mine: [Session] { store.sessions.filter { $0.area == areaId && !nested($0) && inScope($0) } }
  private var live: [Session] { mine.filter { $0.archived != true } }
  private var archived: [Session] { mine.filter { $0.archived == true }.sorted { HomeStatus.activeOf($0) > HomeStatus.activeOf($1) } }
  private var meetings: [MeetingRow] { store.meetings[areaId] ?? [] }
  /// Coming ones first (soonest on top), then the past (newest on top).
  private func ordered(_ ms: [MeetingRow]) -> [MeetingRow] {
    ms.sorted { a, b in
      let ua = a.upcoming == true, ub = b.upcoming == true
      if ua != ub { return ua }
      return ua ? a.startDate < b.startDate : a.startDate > b.startDate
    }
  }
  /// The Bereich's meetings for the "Meetings" section, without the empty past ones. Folded, a series is one row (its
  /// next, else newest meeting); "Alle anzeigen" lists every meeting, since the phone's meeting view has no series list.
  private var meetingsAll: [MeetingRow] { ordered(meetings.filter { !$0.empty || $0.upcoming == true }) }
  private var meetingRows: [MeetingRow] {
    let ms = meetingsAll
    if all.contains("bmeetings") { return ms }
    var seen = Set<String>()
    return ms.filter { m in
      guard let k = m.series, !k.isEmpty else { return true }
      return seen.insert(k).inserted
    }
  }
  /// Projects only where the Bereich has a vault folder or projects; else the plain list of what runs.
  private var hasProjects: Bool { pj?.vault != nil || !projects.isEmpty }

  /// An empty project's one line (DESIGN.md §9 "Leerzustände"): "Keine Sessions." and how to start one, where it starts:
  /// the composer under a pushed Bereich, the plus in the app frame. Abgeschlossen: nothing new starts, so no call to begin.
  static func emptyProject(closed: Bool, composer: Bool, agent: String) -> String {
    if closed { return "Keine Sessions." }
    return composer ? "Keine Sessions. Schreib \(agent) unten, womit er anfangen soll." : "Keine Sessions. Mit dem Plus unten startest du eine."
  }

  // MARK: Body

  var body: some View {
    let m = Perf.measure("bereich body", "\(store.sessions.count) sessions") { model }
    Group {
      if pad {
        list(m)
          .chatHead {
            ChatHeader(title: fp?.name ?? area?.label ?? "Bereich", subtitle: fp == nil ? nil : area?.label) {
              if let fp { Menu { projectMenu(fp) } label: { RoundIcon(icon: "ellipsis") }.accessibilityLabel("Mehr zu \(fp.name)") }
            }
          }
          .buzzPage()
          .safeAreaInset(edge: .bottom) { NewSessionComposer(areaId: areaId, project: filter) { self.error = $0 }.readingWidth() }
      } else if embedded { list(m).refreshable { hold = false; await reload() }.rootFrame { head(m) } } else {
        list(m)
          .overviewHead { head(m) }
          .buzzPage()
          .safeAreaInset(edge: .bottom) { NewSessionComposer(areaId: areaId, project: filter) { self.error = $0 } }
      }
    }
    .overlay(alignment: .bottom) { undoToast }
    .task(id: areaId) { await store.loadBereich(areaId) }
    .onDisappear { hold = true }
    .onChange(of: phase) { if phase == .background { hold = false } }
    .task(id: filter) {
      if let filter {
        async let d: Void = store.loadDocs(areaId, filter)
        async let p: Void = store.loadPage(areaId, filter)
        async let x: Void = store.loadArtifacts(areaId, filter)
        _ = await (d, p, x)
      }
    }
    .onAppear {
      if embedded, filter == nil { filter = nav.project }
      #if DEBUG
      if UserDefaults.standard.bool(forKey: "JeffOpenClosed") { closedOpen = true }
      #endif
    }
    .onChange(of: areaId) {
      filter = nil; all = []; hold = false
    }
    .onChange(of: filter) { coordTab = 0 }
    .navigationDestination(item: $settingsOf) { d in coordDest(d) }
    .navigationDestination(for: CoordDest.self) { d in coordDest(d) }
    .onChange(of: filter) { if embedded { nav.project = filter } }
    .alert(newFor == nil ? "Neues Projekt" : "Neues Projekt für die Session", isPresented: $adding) {
      TextField("Name des Projekts", text: $newName)
      Button("Abbrechen", role: .cancel) { newName = ""; newFor = nil }
      Button("Anlegen") { create() }
    } message: {
      if let v = pj?.vault { Text("Legt den Ordner \(v)/… mit einer context.md an.") }
    }
  }

  private func reload() async {
    await store.refresh()
    await store.loadBereich(areaId)
    if let filter { await store.loadDocs(areaId, filter); await store.loadPage(areaId, filter); await store.loadArtifacts(areaId, filter) }
  }

  private func list(_ m: BModel) -> some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 0) {
        if let c = fp?.closedDate {
          Text("Abgeschlossen am \(c.formatted(.dateTime.day().month(.wide).year().locale(Locale(identifier: "de_DE")))). Sessions, Meetings und Dokumente bleiben hier.")
            .font(T.meta).foregroundStyle(T.ink2).padding(.leading, T.inset).padding(.bottom, T.s1)
        }
        if let filter, let p = fp, p.coordinated, coordTab != 2 { coordBody(m, p) }
        else if let filter { projectBody(m, filter) } else { dashboard(m) }
        if !archived.isEmpty {
          FoldTitle(text: "\(archived.count) archiviert", open: $showArchived)
          if showArchived { ForEach(archived.prefix(60)) { s in sessionLink(s, tag: filter == nil) } }
        }
        if let error { Text(error).font(T.meta).foregroundStyle(T.red).padding(.leading, T.inset).padding(.top, T.s3) }
      }
      .padding(.horizontal, T.pad).padding(.bottom, T.s6)
      // The first section's heading brings its own space; the head's bubble already parts it from the head.
      .padding(.top, fp?.closedDate == nil ? -T.s4 : 0)
      // iPad: under the head's title and over the composer (nothing on the iPhone).
      .readingWidth(0)
      // The whole Bereich and one project are two lists: a lazy stack kept the dashboard's rows (with their project
      // chip) for the same sessions in the project's list; a new identity per scope draws each list fresh.
      .id(filter ?? "")
    }
    // Embedded, the glass tab bar and the plus float over the list: the last row stands clear above them (as Home).
    .contentMargins(.bottom, embedded ? T.barRoom : 0, for: .scrollContent)
    .scrollDismissesKeyboard(.interactively)
  }

  // MARK: Model (Alex, 22 Dec; the web's lib/bereichModel.ts, DESIGN.md "Bereichsansicht")
  //   Braucht dich   what waits for Alex
  //   Projekte       projects with open work: their running and newly answered sessions; a waiting one only counts
  //                  there ("1 wartet"), it already stands under Braucht dich
  //   Ohne Projekt   the same for sessions without a project
  //   Zuletzt fertig opened answers, closed and idle sessions
  // Every session once; the head line is the sum of the rows below (running children included).

  struct BCount { var need = 0, run = 0, neu = 0 }
  struct BRow: Identifiable {
    let s: Session
    let kind: HomeKind
    /// Running children, shown under it.
    let kids: [Session]
    var id: String { s.id }
  }
  struct BProj: Identifiable {
    let p: Project
    var rows: [BRow] = []
    var c = BCount()
    var last: Double = 0
    var id: String { p.id }
  }
  struct BModel {
    var need: [Session] = []
    var open: [BProj] = []
    var quiet: [Project] = []
    /// When something last happened in a quiet project: its newest session, else its folder.
    var quietLast: [String: Double] = [:]
    var closed: [Project] = []
    var loose: [BRow] = []
    var fertig: [Session] = []
    var counts = BCount()
  }

  private func kindOf(_ s: Session) -> HomeKind { HomeStatus.kind(s, kids: kids(s.id), now: store.clock) }

  private var model: BModel {
    var m = BModel()
    var groups: [String: BProj] = [:]
    func add(_ c: inout BCount, _ k: HomeKind) {
      switch k { case .need: c.need += 1; case .run: c.run += 1; case .neu: c.neu += 1; default: break }
    }
    for s in live where !isCoordinator(s) {
      let k = kindOf(s)
      let pid = projOf(s)
      let p = pid.flatMap { id in projects.first { $0.id == id } } ?? pid.map { Project(id: $0, area: areaId, name: $0, path: "", updated: 0) }
      var g = p.map { groups[$0.id] ?? BProj(p: $0) }
      if case .need = k {
        m.need.append(s); m.counts.need += 1
        if var x = g { x.c.need += 1; x.last = max(x.last, lastOf(s)); groups[x.p.id] = x }
        continue
      }
      if k == .run || k == .neu {
        let shown = kids(s.id).filter { HomeStatus.own($0, now: store.clock) == .run }
        let row = BRow(s: s, kind: k, kids: shown)
        for x in [k] + shown.map({ HomeStatus.own($0, now: store.clock) }) {
          add(&m.counts, x)
          if g != nil { add(&g!.c, x) }
        }
        if var x = g { x.rows.append(row); x.last = max(x.last, lastOf(s)); groups[x.p.id] = x } else { m.loose.append(row) }
        continue
      }
      if s.state == .replied || s.state == .done || s.state == .idle { m.fertig.append(s) }
    }
    // Inside a project: running before new answers, newest first.
    let byRow: (BRow, BRow) -> Bool = { a, b in (a.kind == .run) != (b.kind == .run) ? a.kind == .run : lastOf(a.s) > lastOf(b.s) }
    for k in groups.keys { groups[k]!.rows.sort(by: byRow) }
    m.loose.sort(by: byRow)
    m.need = order.arrange("need", newest(m.need), hold: hold, id: \.id)
    let open = groups.values.sorted { a, b in
      if (a.c.need > 0) != (b.c.need > 0) { return a.c.need > 0 }
      if (a.c.run > 0) != (b.c.run > 0) { return a.c.run > 0 }
      return a.last > b.last
    }
    m.open = order.arrange("projects", open, hold: hold, id: \.id)
    let busy = Set(m.open.map(\.id))
    var seen: [String: Double] = [:]
    for s in store.sessions where s.area == areaId { if let p = s.project { seen[p] = max(seen[p] ?? 0, HomeStatus.activeOf(s)) } }
    for p in projects where p.closed == nil && !busy.contains(p.id) { m.quietLast[p.id] = max(seen[p.id] ?? 0, p.updated) }
    m.quiet = projects.filter { m.quietLast[$0.id] != nil }.sorted { a, b in
      let x = m.quietLast[a.id]!, y = m.quietLast[b.id]!
      return x != y ? x > y : a.name < b.name
    }
    m.closed = projects.filter { $0.closed != nil && !busy.contains($0.id) }.sorted { ($0.closed ?? 0) > ($1.closed ?? 0) }
    m.fertig.sort { HomeStatus.activeOf($0) > HomeStatus.activeOf($1) }
    return m
  }

  static func stateLine(_ c: BCount) -> String {
    var out: [String] = []
    if c.need > 0 { out.append("\(c.need) \(c.need == 1 ? "wartet" : "warten")") }
    if c.run > 0 { out.append("\(c.run) \(c.run == 1 ? "läuft" : "laufen")") }
    if c.neu > 0 { out.append("\(c.neu) neu") }
    return out.joined(separator: " · ")
  }
  // MARK: Sections

  @ViewBuilder private func needSection(_ list: [Session]) -> some View {
    if !list.isEmpty {
      SectionTitle(text: "Braucht dich")
      ForEach(capped(list, "need")) { s in sessionLink(s, tag: filter == nil) }
      more(list.count, "need")
    }
  }

  @ViewBuilder private func workRows(_ rows: [BRow], key: String, indent: Int = 0, tag: Bool = false) -> some View {
    ForEach(capped(rows, key)) { r in
      sessionLink(r.s, tag: tag, indent: indent)
      ForEach(r.kids) { k in sessionLink(k, tag: false, indent: indent + 1, kid: true) }
    }
    more(rows.count, key, indent: indent)
  }

  // MARK: Bereich

  @ViewBuilder private func dashboard(_ m: BModel) -> some View {
    needSection(m.need)
    if hasProjects {
      HStack {
        SectionTitle(text: "Projekte")
        Spacer()
        if pj?.vault != nil {
          Button { newFor = nil; newName = ""; adding = true } label: {
            Image(systemName: "plus").font(.body.weight(.medium)).foregroundStyle(T.ink2).frame(width: T.round, height: T.round).contentShape(Rectangle())
          }
          .buttonStyle(.plain).padding(.top, T.s4).accessibilityLabel("Neues Projekt")
        }
      }
      if pj == nil { EmptyLine(text: "Lädt …") }
      ForEach(m.open) { g in projectRow(g) }
      // Projects without open work (Alex, 23 Dec): always in the list under the active ones, never folded away.
      ForEach(m.quiet) { p in quietRow(p, last: m.quietLast[p.id] ?? p.updated) }
      if pj != nil && projects.isEmpty {
        if pj?.vault != nil {
          EmptyLine(text: "Noch keine Projekte in diesem Bereich.")
          Button { newFor = nil; newName = ""; adding = true } label: {
            PlainRow(title: "Projekt anlegen") { RowSymbol(name: "plus") }
          }
          .buttonStyle(.plain)
        } else if let pj {
          EmptyLine(text: "Für \(area?.label ?? "diesen Bereich") gibt es in /ops noch keinen Ordner (\(pj.vaultWant ?? "")).")
        }
      }
      if !m.closed.isEmpty {
        FoldTitle(text: "Abgeschlossen (\(m.closed.count))", open: $closedOpen)
        if closedOpen { ForEach(m.closed) { p in quietRow(p).opacity(0.55) } }
      }
    }
    if !m.loose.isEmpty {
      SectionTitle(text: hasProjects && !projects.isEmpty ? "Ohne Projekt" : "Läuft")
      workRows(m.loose, key: "loose")
    } else if !hasProjects && m.need.isEmpty {
      SectionTitle(text: "Läuft")
      EmptyLine(text: "Keine laufenden Sessions.")
    }
    // The web's right column, on the phone below: coming meetings, what finished, what Jeff remembers.
    let ms = meetingRows.filter { $0.upcoming == true }
    if !ms.isEmpty {
      SectionTitle(text: "Meetings")
      ForEach(ms.prefix(5)) { m in meetingLink(m) }
    }
    if !m.fertig.isEmpty {
      SectionTitle(text: "Zuletzt fertig")
      ForEach(capped(Array(m.fertig.prefix(60)), "fertig")) { s in sessionLink(s) }
      more(min(m.fertig.count, 60), "fertig")
    }
    let fs = (store.facts[areaId] ?? []).filter { $0.project == nil }
    factsSection(fs, title: "Gemerkt im Bereich", key: "facts")
  }

  /// A project with open work: icon, name, one line of its Ziel, its state on the right; its sessions under it.
  @ViewBuilder private func projectRow(_ g: BProj) -> some View {
    Button { open(g.p) } label: {
      let big = dynamicType.isAccessibilitySize
      let state = Text(Self.stateLine(g.c)).font(T.meta).monospacedDigit().foregroundStyle(g.c.need > 0 ? T.stNeed : T.ink2)
      HStack(alignment: big ? .top : .center, spacing: T.gap) {
        ProjectIcon(id: g.p.id, name: g.p.name)
        VStack(alignment: .leading, spacing: T.s05) {
          Text(g.p.name).font(.body.weight(.semibold)).foregroundStyle(T.ink).lineLimit(big ? 2 : 1)
          if let goal = g.p.goal, !goal.isEmpty { Text(goal).font(T.meta).foregroundStyle(T.ink3).lineLimit(big ? 2 : 1) }
          if g.p.coordinated { Text("Koordinator").font(T.meta).foregroundStyle(T.ink3).lineLimit(1) }
          // Accessibility sizes: the state under the name, so neither is cut.
          if big { state.lineLimit(2) }
        }
        if !big {
          Spacer(minLength: T.gap)
          // The state is never cut: the goal line gives way.
          state.lineLimit(1).layoutPriority(1)
        }
      }
      .padding(.vertical, big ? T.s15 : 0)
      .padding(.leading, T.inset)
      .frame(minHeight: T.rowHeight)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityHint(g.p.coordinated ? "Öffnet den Koordinator" : "Zeigt \(g.p.name)")
    .contextMenu { projectMenu(g.p) }
    // At most three session lines (running first, the rows' order), then "+N weitere" into the project; what waits
    // for Alex stands whole under Braucht dich, the state line counts everything.
    ForEach(g.rows.prefix(Self.projectRows)) { r in
      sessionLink(r.s, tag: false, indent: 1)
      ForEach(r.kids) { k in sessionLink(k, tag: false, indent: 2, kid: true) }
    }
    if g.rows.count > Self.projectRows {
      Button { withAnimation(.snappy(duration: 0.22)) { filter = g.p.id } } label: {
        Text("+\(g.rows.count - Self.projectRows) weitere").font(T.meta).monospacedDigit().foregroundStyle(T.ink3)
          .padding(.leading, T.inset).frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .padding(.leading, T.s6)
      .accessibilityHint("Zeigt \(g.p.name)")
    }
  }
  /// Session lines per project with open work on the Bereich page (web lib/bereichModel.ts PROJECT_ROWS).
  static let projectRows = 3

  /// A project without open work: one compact line (tile, name, Ziel, "Koordinator", last activity), a tap opens it.
  /// Closed ones the same with a check and their day, under "Abgeschlossen (N)".
  private func quietRow(_ p: Project, last: Double? = nil) -> some View {
    Button { open(p) } label: {
      HStack(spacing: T.gap) {
        if p.closed != nil {
          Image(systemName: "checkmark").font(.system(size: 12, weight: .semibold)).foregroundStyle(T.ink3).frame(width: 22, height: 22)
        } else { ProjectIcon(id: p.id, name: p.name) }
        Text(p.name).font(.body.weight(.medium)).foregroundStyle(T.read).lineLimit(1).layoutPriority(1)
        if p.closed == nil, let goal = p.goal, !goal.isEmpty { Text(goal).font(T.meta).foregroundStyle(T.ink3).lineLimit(1) }
        Spacer(minLength: T.gap)
        if p.coordinated && p.closed == nil { Text("Koordinator").font(T.meta).foregroundStyle(T.ink3).lineLimit(1).fixedSize() }
        if let c = p.closedDate { Text("abgeschlossen \(c.formatted(.dateTime.day().month(.abbreviated).locale(Locale(identifier: "de_DE"))))").font(T.meta).foregroundStyle(T.ink3).lineLimit(1) }
        else if let last, last > 0 { Text(shortTime(Date(timeIntervalSince1970: last / 1000))).font(T.meta).monospacedDigit().foregroundStyle(T.ink3).lineLimit(1).fixedSize() }
      }
      .padding(.leading, T.inset)
      .frame(minHeight: 40)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .contextMenu { projectMenu(p) }
  }

  /// A tap on a project (Alex, 29 Dec): straight to its coordinator, whose head leads on to the project's page; without
  /// one this view narrows to it.
  private func open(_ p: Project) {
    if p.coordinated { settingsOf = .chat(p.area, p.id) } else { withAnimation(.snappy(duration: 0.22)) { filter = p.id } }
  }

  @ViewBuilder private func factsSection(_ fs: [Fact], title: String, key: String) -> some View {
    if !fs.isEmpty {
      SectionTitle(text: title)
      ForEach(capped(fs, key)) { f in
        DocRow(doc: VaultDoc(path: f.path, name: (f.path as NSString).lastPathComponent, updated: f.date ?? 0, size: 0, project: f.project), label: f.title, icon: "lightbulb")
      }
      more(fs.count, key)
    }
  }

  // MARK: One project (Alex, 22 Dec; DESIGN.md "Projektansicht")

  @ViewBuilder private func projectBody(_ m: BModel, _ id: String) -> some View {
    let rows = m.open.flatMap(\.rows) + m.loose
    let run = rows.filter { $0.kind == .run }
    let neu = rows.filter { $0.kind == .neu }.map(\.s)
    let fertig = neu + m.fertig
    let ms = ordered(meetings.filter { $0.project == id })
    let ds = store.docs[Store.docKey(areaId, id)] ?? []
    needSection(m.need)
    if !run.isEmpty {
      SectionTitle(text: "Läuft")
      workRows(run, key: "run")
    }
    if !fertig.isEmpty {
      SectionTitle(text: "Fertig")
      ForEach(capped(Array(fertig.prefix(60)), "pfertig")) { s in sessionLink(s, tag: false) }
      more(min(fertig.count, 60), "pfertig")
    }
    if !ms.isEmpty {
      SectionTitle(text: "Meetings")
      ForEach(capped(ms, "meetings")) { m in meetingLink(m) }
      more(ms.count, "meetings")
    }
    // One calm line for a project where nothing happened yet, not a stack of "Keine …".
    if m.need.isEmpty && run.isEmpty && fertig.isEmpty && ms.isEmpty {
      EmptyLine(text: Self.emptyProject(closed: fp?.closedDate != nil, composer: !embedded, agent: store.config?.agent.name ?? "Jeff"))
        .padding(.top, T.s4)
    }
    artifactSection(id)
    projectContext(id)
    if !ds.isEmpty {
      SectionTitle(text: "Dokumente")
      ForEach(capped(ds, "docs")) { d in DocRow(doc: d) }
      more(ds.count, "docs")
    }
  }

  // MARK: A project with its coordinator (Alex, 22 Dec; Koordinator.swift, web Coordinator.tsx)

  @ViewBuilder private func coordDest(_ d: CoordDest) -> some View {
    switch d {
    case .chat(let a, let p): CoordinatorChatView(area: a, id: p)
    case .settings(let a, let p): ProjectSettingsView(area: a, id: p)
    }
  }

  /// The conversation on top, then "Sessions" (Braucht dich, Läuft, Wartet, Fertig: every session of the project, the
  /// coordinator not) or "Kontext" (Projektkontext first, then meetings and documents).
  @ViewBuilder private func coordBody(_ m: BModel, _ p: Project) -> some View {
    CoordinatorRow(project: p).padding(.top, T.s4)
    Picker("Ansicht", selection: $coordTab) {
      Text("Sessions").tag(0)
      Text("Artefakte").tag(3)
      Text("Kontext").tag(1)
    }
    .pickerStyle(.segmented)
    .padding(.horizontal, T.inset).padding(.top, T.s4)
    if coordTab == 3 {
      artifactSection(p.id, all: true)
      if (store.artifacts[Store.docKey(areaId, p.id)] ?? []).isEmpty {
        EmptyLine(text: "Noch keine Artefakte. Was die Sessions als Claude-Artefakt veröffentlichen, erscheint hier.").padding(.top, T.s4)
      }
    } else if coordTab == 1 {
      projectContext(p.id)
      let ms = ordered(meetings.filter { $0.project == p.id })
      if !ms.isEmpty {
        SectionTitle(text: "Meetings")
        ForEach(capped(ms, "meetings")) { m in meetingLink(m) }
        more(ms.count, "meetings")
      }
      let ds = store.docs[Store.docKey(areaId, p.id)] ?? []
      if !ds.isEmpty {
        SectionTitle(text: "Dokumente")
        ForEach(capped(ds, "docs")) { d in DocRow(doc: d) }
        more(ds.count, "docs")
      }
    } else {
      let rows = m.open.flatMap(\.rows) + m.loose
      let run = rows.filter { $0.kind == .run }
      let fertig = rows.filter { $0.kind == .neu }.map(\.s) + m.fertig
      needSection(m.need)
      if !run.isEmpty {
        SectionTitle(text: "Läuft")
        workRows(run, key: "run")
      }
      CoordWaitingSection(area: areaId, project: p.id, limit: p.parallel ?? 3)
      if !fertig.isEmpty {
        SectionTitle(text: "Fertig")
        ForEach(capped(Array(fertig.prefix(60)), "pfertig")) { s in sessionLink(s, tag: false) }
        more(min(fertig.count, 60), "pfertig")
      }
      if m.need.isEmpty && run.isEmpty && fertig.isEmpty {
        EmptyLine(text: "Noch keine Sessions. Was du dem Koordinator aufträgst, erscheint hier.").padding(.top, T.s4)
      }
    }
  }

  /// "Artefakte" (Alex, 23 Dec): the Claude artifacts of the project's sessions, newest first, with their session; a
  /// tap opens one. In the plain project view the newest five, then "Alle anzeigen".
  @ViewBuilder private func artifactSection(_ id: String, all showAll: Bool = false) -> some View {
    let list = store.artifacts[Store.docKey(areaId, id)] ?? []
    if !list.isEmpty {
      SectionTitle(text: "Artefakte")
      ForEach(showAll ? list : capped(list, "arts")) { a in
        let meta = [a.kind.isEmpty ? nil : Self.kindLabel(a.kind), a.sessionTitle, shortTime(Date(timeIntervalSince1970: a.at / 1000))].compactMap { $0 }.joined(separator: " · ")
        ArtifactCard(url: a.url, title: a.title, meta: meta).padding(.horizontal, T.inset).padding(.vertical, T.s1)
      }
      if !showAll { more(list.count, "arts") }
    }
  }
  static func kindLabel(_ k: String) -> String {
    ["document": "Dokument", "presentation": "Präsentation", "spreadsheet": "Tabelle", "site": "Seite", "image": "Bild", "pdf": "PDF", "email": "E-Mail", "dashboard": "Dashboard", "diagram": "Diagramm"][k] ?? k.capitalized
  }

  /// "Projektkontext": Ziel, Stand, Regeln from context.md, the page itself, and what Jeff remembers for this project.
  @ViewBuilder private func projectContext(_ id: String) -> some View {
    if let page = store.pages[Store.docKey(areaId, id)] {
      SectionTitle(text: "Projektkontext")
      VStack(alignment: .leading, spacing: T.gap) {
        if page.empty {
          Text("Ziel und Regeln fehlen noch. \(store.config?.agent.name ?? "Jeff") bekommt sie, sobald sie auf der Projektseite stehen.")
            .font(T.ui).foregroundStyle(T.ink2)
        } else {
          ForEach([("Ziel", page.goal), ("Stand", page.state), ("Regeln", page.rules), ("Projektseite", page.goal == nil && page.state == nil && page.rules == nil ? page.intro : nil)], id: \.0) { item in
            if let t = item.1, !t.isEmpty {
              VStack(alignment: .leading, spacing: T.s05) {
                Text(item.0).font(T.meta.weight(.semibold)).foregroundStyle(T.ink2)
                Text(t).font(T.ui).foregroundStyle(T.ink).lineLimit(6)
              }
            }
          }
        }
      }
      .padding(.leading, T.inset).padding(.trailing, T.s2).padding(.vertical, T.s1)
      DocRow(doc: VaultDoc(path: page.path, name: "context.md", updated: 0, size: 0, project: id), label: "Projektseite öffnen", icon: "doc.text")
      factsSection(page.facts, title: "Gemerkt", key: "pfacts")
    }
  }

  /// The project's long-press menu (and the ••• beside its name when the view is narrowed to it).
  @ViewBuilder private func projectMenu(_ p: Project) -> some View {
    if filter != p.id { Button { withAnimation(.snappy(duration: 0.22)) { filter = p.id } } label: { Label("Nur \(p.name) zeigen", systemImage: "line.3.horizontal.decrease") } }
    if p.coordinated && filter == p.id {
      if coordTab == 2 { Button { coordTab = 0 } label: { Label("Zum Koordinator", systemImage: "bubble.left.and.text.bubble.right") } }
      else { Button { coordTab = 2 } label: { Label("Session direkt starten", systemImage: "plus") } }
    }
    Button { settingsOf = .settings(areaId, p.id) } label: { Label("Einstellungen", systemImage: "gearshape") }
    if p.closed != nil { Button { setClosed(p, false) } label: { Label("Wieder öffnen", systemImage: "arrow.uturn.backward") } }
    else { Button { setClosed(p, true) } label: { Label("Projekt abschließen", systemImage: "checkmark.circle") } }
  }


  /// The head (Bar.swift RootHeader): the Bereich's name and numbers in the bubble; in a project a round back button
  /// to the whole Bereich before it, the project's tile in it and its "…" where the Kalender stands. Pushed (from
  /// "Alle Bereiche") the back button leads out and the Bereich's tile shows, without bell and face.
  @ViewBuilder private func head(_ m: BModel) -> some View {
    let sub = countText(HomeStatus.parts(need: m.counts.need, blocked: 0, run: m.counts.run, neu: m.counts.neu))
    if let filter {
      RootHeader(back: { if filter == start { dismiss() } else { withAnimation(.snappy(duration: 0.22)) { self.filter = nil } } }, backLabel: filter == start ? "Zurück" : "Alle Projekte in \(area?.label ?? "diesem Bereich")",
                 tile: AnyView(ProjectIcon(id: fp?.id ?? filter, name: fp?.name ?? filter, size: 28)), title: fp?.name ?? filter, sub: sub, root: embedded) {
        if let fp {
          Menu { projectMenu(fp) } label: { RoundIcon(icon: "ellipsis") }
            .accessibilityLabel("Mehr zu \(fp.name)")
        }
      }
    } else if embedded {
      RootHeader(title: area?.label ?? "Bereich", sub: sub)
    } else {
      RootHeader(back: { dismiss() }, tile: area.map { AnyView(AreaTile(area: $0, size: 28)) }, title: area?.label ?? "Bereich", sub: sub, root: false) { EmptyView() }
    }
  }

  // MARK: Rows

  private func capped<X: Identifiable>(_ xs: [X], _ key: String) -> [X] { all.contains(key) ? xs : Array(xs.prefix(Self.compact)) }

  @ViewBuilder private func more(_ n: Int, _ key: String, indent: Int = 0) -> some View {
    if n > Self.compact && !all.contains(key) {
      Button { withAnimation(.snappy(duration: 0.22)) { _ = all.insert(key) } } label: {
        PlainRow(title: "Alle anzeigen (\(n))") { RowSymbol(name: "arrow.down") }
      }
      .buttonStyle(.plain)
      .padding(.leading, CGFloat(indent) * T.s6)
    }
  }

  private func sessionLink(_ s: Session, tag: Bool = true, indent: Int = 0, kid: Bool = false) -> some View {
    NavigationLink(value: s.id) {
      SessionRow(session: s, showProject: tag)
        .padding(.leading, CGFloat(indent) * T.s6)
        // An Unter-Session hangs under its parent with a tree line to its icon's middle (DESIGN.md "Hierarchie").
        .treeLine(kid, gap: 8)
    }
    .buttonStyle(.plain)
    .contextMenu {
      SessionProjectMenu(session: s) { newFor = s; newName = ""; adding = true }
      // The same lifecycle action as the session's ••• sheet (SheetAction.lifecycle): never Erledigt while it runs.
      ForEach((SheetAction.lifecycle(s, store) { f in Task { try? await f() } } + SheetAction.unread(s, store) { f in Task { try? await f() } }).filter { $0.label != "Anhalten" }, id: \.label) { a in
        Button { a.run() } label: { Label(a.label, systemImage: a.icon) }
      }
    }
  }

  private func meetingLink(_ m: MeetingRow, indent: Int = 0) -> some View {
    NavigationLink(value: m) { MeetingRowView(meeting: m).padding(.leading, CGFloat(indent) * T.s6) }.buttonStyle(.plain)
  }

  // MARK: Actions

  private func create() {
    let name = newName.trimmingCharacters(in: .whitespacesAndNewlines)
    let s = newFor
    newName = ""; newFor = nil
    guard !name.isEmpty else { return }
    Task {
      do {
        let p = try await store.createProject(areaId, name)
        if let s { try await store.setProject(s, p.id) } else { withAnimation(.snappy(duration: 0.22)) { filter = p.id } }
        error = nil
      } catch { self.error = error.localizedDescription }
    }
  }

  /// Abschließen / Wieder öffnen at once, no question; the toast says it (and how many sessions still run in
  /// it, since closing does not stop them) and takes it back for 8 s.
  private func setClosed(_ p: Project, _ closed: Bool) {
    Task {
      do {
        try await store.setProjectClosed(p, closed)
        let busy = store.sessions.filter { $0.area == areaId && $0.project == p.id && $0.archived != true && ($0.state == .running || $0.state == .waiting) }.count
        let still = closed && busy > 0 ? (busy == 1 ? " Eine Session läuft noch." : " \(busy) Sessions laufen noch.") : ""
        let u = Undo(project: p, closed: closed, text: "„\(p.name)“ \(closed ? "abgeschlossen" : "wieder geöffnet").\(still)", t0: Date())
        withAnimation(.snappy(duration: 0.25)) { undo = u }
        try? await Task.sleep(for: .seconds(8))
        if undo == u { withAnimation(.snappy(duration: 0.25)) { undo = nil } }
      } catch { self.error = "Hat nicht geklappt: \(error.localizedDescription)" }
    }
  }

  @ViewBuilder private var undoToast: some View {
    if let u = undo {
      UndoToast(icon: u.closed ? "checkmark" : "arrow.uturn.backward", text: u.text) {
        withAnimation(.snappy(duration: 0.25)) { undo = nil }
        Task { try? await store.setProjectClosed(u.project, !u.closed) }
      }
      .id(u.t0)
    }
  }
}

/// A session's project, for its long-press menu and its ••• sheet: the open projects (a closed one only when
/// it is already the session's), "Ohne Projekt", and "Neues Projekt …" once the Bereich has a vault folder.
struct SessionProjectMenu: View {
  @Environment(Store.self) private var store
  let session: Session
  let newProject: () -> Void
  var body: some View {
    if let a = session.area, let pj = store.projects[a], pj.vault != nil || !pj.projects.isEmpty {
      Menu {
        ForEach(pj.pickable(session.project)) { p in
          Button { Task { try? await store.setProject(session, p.id) } } label: {
            Label(p.closed != nil ? "\(p.name) · abgeschlossen" : p.name, systemImage: session.project == p.id ? "checkmark" : "folder")
          }
        }
        Button { Task { try? await store.setProject(session, nil) } } label: {
          if session.project == nil { Label("Ohne Projekt", systemImage: "checkmark") } else { Text("Ohne Projekt") }
        }
        if pj.vault != nil {
          Divider()
          Button(action: newProject) { Label("Neues Projekt …", systemImage: "plus") }
        }
      } label: {
        Label(store.project(a, session.project)?.name ?? "Projekt", systemImage: "folder")
      }
    }
  }
}

/// A meeting in a list: the calendar mark, the title (or the people), when; a blue dot when promises of Alex's are open.
struct MeetingRowView: View {
  let meeting: MeetingRow
  var body: some View {
    let open = meeting.summary.mineOpen
    let sub = [meeting.upcoming == true ? "kommt" : nil, meeting.label == meeting.title ? MeetingRow.names(meeting.people, max: 3) : meeting.title,
               open > 0 ? (open == 1 ? "Eine Zusage offen" : "\(open) Zusagen offen") : nil].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    PlainRow(title: meeting.label, subtitle: sub.isEmpty ? nil : sub, strong: open > 0) {
      Image(systemName: meeting.isTalk ? "waveform" : "calendar").font(.system(size: 17)).foregroundStyle(T.ink2)
    } trailing: {
      HStack(spacing: T.gapIcon) {
        if open > 0 { Circle().fill(T.blue).frame(width: 8, height: 8).accessibilityLabel("Zusagen offen") }
        Text(meeting.when).font(T.meta).monospacedDigit().foregroundStyle(T.ink2).lineLimit(1)
      }
    }
    .opacity(meeting.empty && meeting.upcoming != true ? 0.6 : 1)
  }
}

/// One meeting: when and who, then Jeff's summary (Kernpunkte, Entscheidungen, Zusagen to tick off, offene Fragen).
/// A conversation with Jeff (server/meetings/talk.ts) also links back to its session, lists the sessions started
/// from it with their state now, shows the transcript (Alex and Jeff, no tools) and lets Alex change its Bereich.
struct MeetingView: View {
  @Environment(Store.self) private var store
  let meeting: MeetingRow
  @State private var detail: MeetingDetail?
  @State private var error: String?
  @State private var transcript = false
  private var row: MeetingRow { detail?.meeting ?? meeting }
  /// The list's copy of this meeting: when it changes (summary, ticks, live), the detail loads again.
  private var listed: MeetingRow? { store.meetings.values.lazy.compactMap { $0.first { $0.id == meeting.id } }.first }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 0) {
        LargeTitle(text: row.label)
        Text(subtitle).font(T.ui).foregroundStyle(T.ink2).padding(.leading, T.inset)
        if let error { Text(error).font(T.meta).foregroundStyle(T.red).padding(.leading, T.inset).padding(.top, T.s3) }
        if let d = detail {
          if let s = d.summary {
            if d.talk?.stale == true {
              Text("Seit der Zusammenfassung weitergeredet.").font(T.meta).foregroundStyle(T.ink2).padding(.leading, T.inset).padding(.top, T.s2)
            }
            list("Kernpunkte", s.kernpunkte)
            list("Entscheidungen", s.entscheidungen)
            if !s.zusagen.isEmpty {
              SectionTitle(text: row.isTalk ? "Offene Punkte" : "Zusagen")
              ForEach(Array(s.zusagen.enumerated()), id: \.offset) { i, z in promise(d, i, z) }
            }
            list("Offene Fragen", s.fragen.map(\.text))
          } else if let desc = d.desc, !desc.isEmpty {
            SectionTitle(text: "Einladung")
            Text(desc).font(T.body).foregroundStyle(T.read).padding(.leading, T.inset)
          } else {
            EmptyLine(text: row.empty ? "Keine Aufnahme." : row.isTalk ? "Keine Zusammenfassung. Jeff schreibt sie, sobald das Gespräch ruht." : "Keine Zusammenfassung. Am Mac lässt sie sich erstellen.").padding(.top, T.s4)
          }
          if let t = d.talk { talk(t) }
          if row.isTalk && !d.transcript.isEmpty { lines(d) }
        } else if error == nil {
          EmptyLine(text: "Lädt …").padding(.top, T.s4)
        }
      }
      .padding(.horizontal, T.pad).padding(.bottom, T.s8)
    }
    .overviewHead {
      OverviewBar { BackButton() } trailing: {
        if row.isTalk, let areas = store.config?.areas, !areas.isEmpty {
          Menu {
            Section("Bereich") {
              ForEach(areas) { a in
                Button { move(a.id) } label: { if a.id == row.area { Label(a.label, systemImage: "checkmark") } else { Text(a.label) } }
              }
            }
          } label: { RoundIcon(icon: "ellipsis") }
          .accessibilityLabel("Bereich ändern")
        }
      }
    }
    .buzzPage()
    .task(id: listed) { await load() }
  }

  private var subtitle: String {
    if row.isTalk {
      let area = store.area(row.area)?.label
      return ["Gespräch mit Jeff", row.when, area].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }
    return [row.when, MeetingRow.names(row.people, max: 4)].filter { !$0.isEmpty }.joined(separator: " · ")
  }

  private func load() async {
    do { detail = try await API.get("/api/meetings/\(API.esc(meeting.id))", as: MeetingDetail.self); error = nil } catch { self.error = error.localizedDescription }
  }

  private func isMe(_ who: String) -> Bool {
    let me = Set((detail?.me ?? []).map { $0.lowercased() })
    return who.split(separator: ",").contains { me.contains($0.trimmingCharacters(in: .whitespaces).lowercased()) }
  }

  /// One promise: tap ticks it off (or opens it again); the server keeps it for every device.
  private func promise(_ d: MeetingDetail, _ i: Int, _ z: MeetingPromise) -> some View {
    let done = d.done.contains(i)
    let who = z.wer.isEmpty ? nil : (isMe(z.wer) ? "Du:" : "\(z.wer):")
    return Button {
      detail?.done = done ? d.done.filter { $0 != i } : d.done + [i]
      Task { try? await store.setPromiseDone(meeting.id, i, !done) }
    } label: {
      HStack(alignment: .firstTextBaseline, spacing: T.gap) {
        Image(systemName: done ? "checkmark.circle.fill" : "circle").foregroundStyle(done ? T.green : isMe(z.wer) ? T.blue : T.ink2)
        Text([who, z.text, z.bis.map { "(bis \($0))" }].compactMap { $0 }.joined(separator: " "))
          .font(T.body).foregroundStyle(done ? T.ink3 : T.ink).strikethrough(done).multilineTextAlignment(.leading)
        Spacer(minLength: 0)
      }
      .padding(.leading, T.inset).padding(.vertical, T.s15).frame(minHeight: 44).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(done ? .isSelected : [])
    .accessibilityHint(done ? "Wieder offen" : "Erledigt")
  }

  /// The session itself and the sessions started from it, each with its state now.
  @ViewBuilder private func talk(_ t: MeetingDetail.Talk) -> some View {
    SectionTitle(text: "Session")
    ref(t.session, sub: t.saved == true ? "von dir gespeichert" : "überwiegend gesprochen")
    SectionTitle(text: "Daraus gestartet")
    if t.children.isEmpty { EmptyLine(text: "Keine Sessions daraus gestartet.") }
    ForEach(t.children, id: \.id) { c in ref(c, sub: nil) }
  }

  @ViewBuilder private func ref(_ r: MeetingDetail.Talk.Ref, sub: String?) -> some View {
    if let s = store.sessions.first(where: { $0.id == r.id }) {
      NavigationLink(value: s.id) {
        PlainRow(title: s.title, subtitle: sub ?? store.area(s.area)?.label, call: s.call == true) {
          RunnerMark(t3: s.isT3)
        } trailing: { HStack(spacing: T.gap) { ServerTag(session: s); StatusLabel(session: s) } }
      }
      .buttonStyle(.plain)
    } else {
      PlainRow(title: r.title, subtitle: sub) { Image(systemName: "bubble.left").font(.system(size: 17)).foregroundStyle(T.ink2) } trailing: { EmptyView() }
        .opacity(0.6)
    }
  }

  /// Alex's messages and Jeff's answers, folded.
  @ViewBuilder private func lines(_ d: MeetingDetail) -> some View {
    FoldTitle(text: "Transkript · \(d.transcript.count) Nachrichten", open: $transcript)
    if transcript {
      ForEach(Array(d.transcript.enumerated()), id: \.offset) { _, l in
        VStack(alignment: .leading, spacing: T.s05) {
          HStack(spacing: T.gapIcon) {
            Text(isMe(l.who ?? "") ? "Du" : (l.who ?? "")).font(T.meta.weight(.semibold)).foregroundStyle(T.ink)
            if let ts = l.ts, !ts.isEmpty { Text(ts).font(T.micro).foregroundStyle(T.ink3) }
          }
          // Jeff answers in Markdown: bold and links inline, his line breaks kept.
          Text((try? AttributedString(markdown: l.text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(l.text))
            .font(T.body).foregroundStyle(T.read).textSelection(.enabled)
        }
        .padding(.leading, T.inset).padding(.vertical, T.s15)
      }
    }
  }

  private func move(_ area: String) {
    guard area != row.area else { return }
    Task {
      do {
        try await store.setMeetingArea(meeting.id, area)
        await store.loadMeetings(area)
        if let a = row.area { await store.loadMeetings(a) }
        await load()
      } catch { self.error = error.localizedDescription }
    }
  }

  @ViewBuilder private func list(_ title: String, _ items: [String]) -> some View {
    if !items.isEmpty {
      SectionTitle(text: title)
      ForEach(Array(items.enumerated()), id: \.offset) { _, t in
        HStack(alignment: .firstTextBaseline, spacing: T.gap) {
          Text("•").foregroundStyle(T.ink3)
          Text(t).font(T.body).foregroundStyle(T.ink)
        }
        .padding(.leading, T.inset).padding(.vertical, T.s1)
      }
    }
  }
}

/// "Als Gespräch speichern" in a Hermes session's ••• sheet (server/meetings/talk.ts); off again when it is one.
extension SheetAction {
  @MainActor static func conversation(_ s: Session, _ store: Store) -> [SheetAction] {
    guard !s.isT3, s.side != true else { return [] }
    return [s.isTalk
      ? SheetAction(icon: "waveform.slash", label: "Kein Gespräch") { Task { try? await store.setConversation(s, false) } }
      : SheetAction(icon: "waveform", label: "Als Gespräch speichern") { Task { try? await store.setConversation(s, true) } }]
  }
}

/// A file in the project's folder: a tap loads it from mini1 and opens it in Quick Look.
struct DocRow: View {
  let doc: VaultDoc
  /// A note shown by its title (a remembered fact, the project's page) instead of its file name and size.
  var label: String? = nil
  var icon: String? = nil
  @State private var preview: URL?
  @State private var loading = false
  var body: some View {
    Button(action: open) {
      PlainRow(title: label ?? doc.name, subtitle: label != nil ? (doc.updated > 0 ? "\(doc.name) · \(shortTime(doc.date))" : doc.name) : [shortTime(doc.date), ByteCountFormatter.string(fromByteCount: Int64(doc.size), countStyle: .file)].joined(separator: " · ")) {
        Image(systemName: icon ?? fileIcon).font(.system(size: 17)).foregroundStyle(T.ink2)
      } trailing: {
        if loading { Spinner(size: 12) }
      }
    }
    .buttonStyle(.plain)
    .docPreview($preview)
  }
  private var fileIcon: String {
    switch (doc.name as NSString).pathExtension.lowercased() {
    case "pdf": "doc.richtext"
    case "png", "jpg", "jpeg", "gif", "webp", "heic": "photo"
    case "csv", "xlsx", "numbers": "tablecells"
    default: "doc"
    }
  }
  private func open() {
    guard !loading else { return }
    loading = true
    Task {
      defer { loading = false }
      var c = URLComponents(url: API.url("/api/vault/file"), resolvingAgainstBaseURL: false)!
      c.queryItems = [URLQueryItem(name: "path", value: doc.path)]
      guard let src = c.url, let (tmp, res) = try? await API.uploads.download(from: src),
        ((res as? HTTPURLResponse)?.statusCode ?? 0) == 200 else { return }
      let dir = FileManager.default.temporaryDirectory.appendingPathComponent("doc-\(UUID().uuidString)")
      try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      let dest = dir.appendingPathComponent(doc.name)
      guard (try? FileManager.default.moveItem(at: tmp, to: dest)) != nil else { return }
      preview = dest
    }
  }
}

/// A project's app icon (DESIGN.md "Hierarchie", as the web's session tree): its initial in white on the project's
/// own colour; "Ohne Projekt" neutral.
struct ProjectIcon: View {
  let id: String?
  let name: String
  var size: CGFloat = 22
  var body: some View {
    let letter = id == nil ? "–" : String(name.trimmingCharacters(in: .whitespaces).prefix(1)).uppercased()
    Text(letter)
      .font(.system(size: size * 0.52, weight: .semibold))
      .foregroundStyle(id == nil ? T.ink3 : .white)
      .frame(width: size, height: size)
      .background(id.map { T.projectColor($0) } ?? T.chip, in: RoundedRectangle(cornerRadius: size * 0.3, style: .continuous))
      .accessibilityHidden(true)
  }
}

/// The elbow from a parent session down into one of its Unter-Sessions.
struct TreeLine: View {
  /// Where the line turns to the icon: the icon's middle, from the row's top.
  var to: CGFloat = 24
  var body: some View {
    Path { p in
      p.move(to: CGPoint(x: 0, y: 0))
      p.addLine(to: CGPoint(x: 0, y: max(0, to - 6)))
      p.addQuadCurve(to: CGPoint(x: 6, y: to), control: CGPoint(x: 0, y: to))
      p.addLine(to: CGPoint(x: 10, y: to))
    }
    .stroke(T.ink4, style: StrokeStyle(lineWidth: 1.5, lineCap: .round))
    .frame(width: 10, height: to + 2)
    .accessibilityHidden(true)
  }
}

/// The icon a tree line points at (a row's runner mark).
struct TreeAnchorKey: PreferenceKey {
  static let defaultValue: Anchor<CGRect>? = nil
  static func reduce(value: inout Anchor<CGRect>?, nextValue: () -> Anchor<CGRect>?) { value = value ?? nextValue() }
}

extension View {
  func treeAnchor() -> some View { anchorPreference(key: TreeAnchorKey.self, value: .bounds) { $0 } }
  /// An Unter-Session's tree line: from the row's top to the middle of its marked icon, `gap` before the icon. It
  /// follows the icon at every type size and row height.
  func treeLine(_ on: Bool, gap: CGFloat) -> some View {
    overlayPreferenceValue(TreeAnchorKey.self, alignment: .topLeading) { a in
      if on, let a {
        GeometryReader { g in
          let r = g[a]
          TreeLine(to: r.midY).offset(x: r.minX - gap - 10)
        }
      }
    }
  }
}
