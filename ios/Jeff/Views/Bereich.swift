// A Bereich on the phone, like the web's (web/src/ui/views/Bereich.tsx). Its dashboard (Alex, 19 Dec): a line with
// the state, "Braucht dich", "Läuft" (last step, Unter-Sessions), the projects as tiles, Meetings, "Zuletzt fertig".
// A tap on a tile narrows to the project. Earlier, the project list:
// "Braucht dich" on top, then the projects
// (folded, a count, a blue dot only when something waits for Alex) with their sessions as child rows (only sessions:
// meetings sit in their own "Meetings" section below, the phone's place for the web's context column, a series as
// one row), "Ohne Projekt" for the rest, closed ones folded at the bottom as "Abgeschlossen (N)". A tap on a project narrows
// this same view to it (its sessions, meetings, documents); "‹ Bereich" widens it again. Long press: abschließen /
// wieder öffnen, with Rückgängig. At most five rows per section, then "Alle anzeigen".
import QuickLook
import SwiftUI

struct BereichView: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  let areaId: String
  /// Shown in place of Home's overview (the Bereich pill chose it): no back button, no composer; the frame's head
  /// and plus ("Neue Session in …") take their place.
  var embedded = false

  @State private var filter: String?
  @State private var error: String?
  @State private var showDone = false
  @State private var showArchived = false
  @State private var closedOpen = false
  @State private var fold: [String: Bool] = [:]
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

  struct Undo: Equatable { let project: Project; let closed: Bool; let text: String; let t0: Date }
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
  /// Like the web: a session another one started sits under its parent, unless it waits for Alex; a side
  /// question (/btw) always sits there; a /branch copy is a session of its own.
  private func nested(_ s: Session) -> Bool {
    guard let p = s.parent, s.branch != true, let parent = store.index[p] else { return false }
    return parent.archived != true && (s.side == true || s.state != .waiting)
  }
  private func kids(_ id: String) -> [Session] {
    (store.index.children[id] ?? []).filter { $0.side == true || $0.state != .waiting }
  }
  /// Newest activity first, a parent counting its children (DESIGN.md "Sessionliste: Ordnung").
  private func lastOf(_ s: Session) -> Double { HomeStatus.lastActive(s, kids: kids(s.id)) }
  private func newest(_ ss: [Session]) -> [Session] { ss.map { ($0, lastOf($0)) }.sorted { $0.1 > $1.1 }.map(\.0) }
  private var mine: [Session] { store.sessions.filter { $0.area == areaId && !nested($0) && inScope($0) } }
  private var live: [Session] { mine.filter { $0.archived != true } }
  private var need: [Session] { order.arrange("need", newest(live.filter(\.needsYou)), hold: hold, id: \.id) }
  private var run: [Session] { order.arrange("run", newest(live.filter { !$0.needsYou && !$0.finished }), hold: hold, id: \.id) }
  private var done: [Session] { newest(live.filter(\.finished)) }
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

  // MARK: Groups

  struct PGroup: Identifiable {
    let id: String?
    let name: String
    let sessions: [Session]
    let waits: Bool
    /// Its sessions that wait for Alex (they show up top, but count here too).
    var waiting = 0
    let last: Double
    var closed: Date? = nil
    var key: String { id ?? "-" }
    var count: Int { waiting + sessions.count }
  }

  private func group(_ id: String?, name: String, updated: Double = 0, closed: Date? = nil, run: [Session], need: [Session]) -> PGroup {
    let ss = run.filter { projOf($0) == id }
    let waiting = need.filter { projOf($0) == id }.count
    // With sessions: their newest activity (a child's counts), never the folder's date; else the folder's date.
    let last = ss.isEmpty ? updated : (ss.map(lastOf).max() ?? 0)
    return PGroup(id: id, name: name, sessions: ss, waits: waiting > 0, waiting: waiting, last: last, closed: closed)
  }

  /// Open projects with sessions by their newest activity ("Ohne Projekt" among them), then those without a session
  /// (most recently changed first); and the closed ones, most recently closed first.
  private var groups: (open: [PGroup], closed: [PGroup]) {
    // The lists once, not per project.
    let run = run, need = need
    var open = projects.filter { $0.closed == nil }.map { group($0.id, name: $0.name, updated: $0.updated, run: run, need: need) }
    let rest = group(nil, name: "Ohne Projekt", run: run, need: need)
    if !rest.sessions.isEmpty || rest.waiting > 0 || open.isEmpty { open.append(rest) }
    open.sort { a, b in a.sessions.isEmpty != b.sessions.isEmpty ? !a.sessions.isEmpty : a.last > b.last }
    open = order.arrange("projects", open, hold: hold, id: \.key)
    let closed = projects.filter { $0.closed != nil }.sorted { ($0.closed ?? 0) > ($1.closed ?? 0) }
      .map { group($0.id, name: $0.name, updated: $0.updated, closed: $0.closedDate, run: run, need: need) }
    return (open, closed)
  }

  private func isOpen(_ g: PGroup, only: Bool) -> Bool { fold[g.key] ?? (g.closed == nil && only) }
  private func toggle(_ key: String, _ now: Bool) {
    withAnimation(.snappy(duration: 0.22)) { fold[key] = !now }
    if let d = try? JSONEncoder().encode(fold) { UserDefaults.standard.set(d, forKey: "jeff.fold.\(areaId)") }
  }

  // MARK: Body

  var body: some View {
    Group {
      if embedded { list.refreshable { hold = false; await reload() } } else {
        list
          .overviewHead { OverviewBar { BackButton() } trailing: { EmptyView() } }
          .buzzPage()
          .safeAreaInset(edge: .bottom) { NewSessionComposer(areaId: areaId, project: filter) { self.error = $0 } }
      }
    }
    .overlay(alignment: .bottom) { undoToast }
    .task(id: areaId) { await store.loadBereich(areaId) }
    .onDisappear { hold = true }
    .onChange(of: phase) { if phase == .background { hold = false } }
    .task(id: filter) { if let filter { await store.loadDocs(areaId, filter) } }
    .onAppear {
      if let d = UserDefaults.standard.data(forKey: "jeff.fold.\(areaId)"), let f = try? JSONDecoder().decode([String: Bool].self, from: d) { fold = f }
      if embedded, filter == nil { filter = nav.project }
      #if DEBUG
      if UserDefaults.standard.bool(forKey: "JeffOpenClosed") { closedOpen = true }
      #endif
    }
    .onChange(of: areaId) {
      filter = nil; all = []; hold = false
      fold = (UserDefaults.standard.data(forKey: "jeff.fold.\(areaId)")).flatMap { try? JSONDecoder().decode([String: Bool].self, from: $0) } ?? [:]
    }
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
    if let filter { await store.loadDocs(areaId, filter) }
  }

  private var list: some View { Perf.measure("bereich body", "\(store.sessions.count) sessions") { listBody } }
  private var listBody: some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 0) {
        if let filter { projectHead(filter) } else if !embedded {
          HStack(spacing: 8) {
            if let area { AreaTile(area: area, size: 30).padding(.leading, T.inset) }
            Text(area?.label ?? "Bereich").font(T.largeTitle).foregroundStyle(T.ink).lineLimit(1).minimumScaleFactor(0.7)
              .accessibilityAddTraits(.isHeader)
          }
          .padding(.bottom, 8)
        }
        if filter == nil { Text(dashLine).font(T.meta).foregroundStyle(T.ink2).padding(.leading, T.inset) }
        needSection
        if filter != nil {
          projectBody
          if !done.isEmpty {
            FoldTitle(text: "\(done.count) fertig", open: $showDone)
            if showDone { ForEach(done.prefix(60)) { s in sessionLink(s, tag: false) } }
          }
        } else { dashboard }
        if !archived.isEmpty {
          FoldTitle(text: "\(archived.count) archiviert", open: $showArchived)
          if showArchived { ForEach(archived.prefix(60)) { s in sessionLink(s, tag: filter == nil) } }
        }
        if let error { Text(error).font(T.meta).foregroundStyle(T.red).padding(.leading, T.inset).padding(.top, 12) }
      }
      .padding(.horizontal, T.pad).padding(.bottom, 24)
      // The whole Bereich and one project are two lists: a lazy stack kept the dashboard's rows (with their project
      // chip) for the same sessions in the project's list; a new identity per scope draws each list fresh.
      .id(filter ?? "")
    }
    // Embedded, the glass tab bar and the plus float over the list: the last row stands clear above them (as Home).
    .contentMargins(.bottom, embedded ? 120 : 0, for: .scrollContent)
    .scrollDismissesKeyboard(.interactively)
  }

  // MARK: Sections

  @ViewBuilder private var needSection: some View {
    let list = need
    if !list.isEmpty {
      SectionTitle(text: "Braucht dich")
      ForEach(capped(list, "need")) { s in
        sessionLink(s, tag: filter == nil)
        ForEach(kids(s.id)) { k in sessionLink(k, tag: false, indent: 1, kid: true) }
      }
      more(list.count, "need")
    }
  }

  // MARK: Dashboard (Alex, 19 Dec; as the web's Bereich-Dashboard, DESIGN.md "Bereich-Dashboard")

  /// What runs, by Home's rule (HomeStatus.rowKind: a running Unter-Session makes its parent "läuft").
  private var running: [Session] { run.filter { store.index.rowKind($0, now: store.clock) == .run } }
  private var fertig: [Session] { fertig(running: Set(running.map(\.id))) }
  private func fertig(running: Set<String>) -> [Session] {
    newest(live.filter { s in !s.needsYou && !running.contains(s.id) && (s.finished || s.state == .replied || s.state == .idle) })
  }
  private var dashLine: String { dashLine(fertig) }
  private func dashLine(_ fertig: [Session]) -> String {
    let today = Calendar.current.startOfDay(for: Date()).timeIntervalSince1970 * 1000
    let d = fertig.filter { HomeStatus.activeOf($0) >= today }.count
    // The same counts as the Bereich's group on Home (child rows included, "as on the Mac"), then today's done ones.
    let g = HomeStatus.group(areaId, store.sessions, areas: store.config?.areas ?? [], now: store.clock)
    let parts = (g?.parts.map(\.text) ?? []) + (d > 0 ? ["\(d) heute fertig"] : [])
    return parts.isEmpty ? "Alles ruhig" : parts.joined(separator: " · ")
  }

  @ViewBuilder private var dashboard: some View {
    let rs = running
    let runIds = Set(rs.map(\.id))
    if !rs.isEmpty {
      SectionTitle(text: "Läuft")
      // Each with its last step (the row's preview line), Unter-Sessions under it with line and badge.
      ForEach(rs) { s in
        sessionLink(s)
        ForEach(kids(s.id).prefix(4)) { k in sessionLink(k, tag: false, indent: 1, kid: true) }
      }
    }
    projectTiles(running: runIds)
    let ms = meetingRows.filter { $0.upcoming == true }
    if !ms.isEmpty {
      SectionTitle(text: "Meetings")
      ForEach(ms.prefix(5)) { m in meetingLink(m) }
    }
    let week = Date().timeIntervalSince1970 * 1000 - 7 * 86_400_000
    let all = fertig(running: runIds)
    let recent = all.filter { HomeStatus.activeOf($0) >= week }
    if !all.isEmpty {
      SectionTitle(text: "Zuletzt fertig")
      ForEach((showDone ? all : Array(recent.prefix(12))).prefix(60)) { s in sessionLink(s) }
      if all.count > min(12, recent.count) {
        Button { withAnimation(.snappy(duration: 0.22)) { showDone.toggle() } } label: {
          Text(showDone ? "Weniger" : "\(all.count - min(12, recent.count)) weitere fertig").font(T.meta).foregroundStyle(T.ink2)
            .padding(.leading, T.inset).frame(minHeight: T.rowHeight).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
      }
    }
  }

  /// The projects as tiles: the same coloured icon as the web's side list, open sessions, last activity, next step.
  /// Projects without an open session are small grey chips at the end; closed ones after them.
  @ViewBuilder private func projectTiles(running: Set<String>) -> some View {
    let live = live
    let open = projects.filter { $0.closed == nil }.map { p -> (p: Project, open: Int, last: Double, next: (String, Color)?) in
      let ss = live.filter { $0.project == p.id }
      let n = ss.filter { HomeStatus.own($0) != .off }.count
      let last = ss.map(lastOf).max() ?? p.updated
      let w = ss.first(where: \.needsYou), r = ss.first(where: { running.contains($0.id) }), u = ss.first(where: { HomeStatus.own($0) == .neu })
      let next: (String, Color)? = w.map { ("Wartet auf dich: \($0.title)", T.stNeed) } ?? r.map { ("Läuft: \($0.title)", T.stRun) } ?? u.map { ("Antwort lesen: \($0.title)", T.stDone) }
      return (p, n, last, next)
    }
    let full = open.filter { $0.open > 0 }.sorted { $0.last > $1.last }
    let empty = open.filter { $0.open == 0 }
    let closed = projects.filter { $0.closed != nil }
    if !open.isEmpty || !closed.isEmpty || pj?.vault != nil {
      HStack {
        SectionTitle(text: "Projekte")
        Spacer()
        if pj?.vault != nil {
          Button { newFor = nil; newName = ""; adding = true } label: {
            Image(systemName: "plus").font(.body.weight(.medium)).foregroundStyle(T.ink2).frame(width: T.round, height: T.round).contentShape(Rectangle())
          }
          .buttonStyle(.plain).padding(.top, 14).accessibilityLabel("Neues Projekt")
        }
      }
      LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 10, alignment: .top)], spacing: 10) {
        ForEach(full, id: \.p.id) { t in
          Button { withAnimation(.snappy(duration: 0.22)) { filter = t.p.id } } label: {
            VStack(alignment: .leading, spacing: 6) {
              HStack(spacing: 8) {
                ProjectIcon(id: t.p.id, name: t.p.name, size: 22)
                Text(t.p.name).font(.subheadline.weight(.semibold)).foregroundStyle(T.ink).lineLimit(1)
              }
              Text("\(t.open) offen · \(shortTime(Date(timeIntervalSince1970: t.last / 1000)))").font(T.time).foregroundStyle(T.ink3)
              if let n = t.next {
                HStack(spacing: 6) {
                  Circle().fill(n.1).frame(width: 6, height: 6)
                  Text(n.0).font(T.meta).foregroundStyle(T.ink2).lineLimit(1)
                }
              }
            }
            // Every tile the same height (a tile without a next step no longer floats lower beside one with it).
            .frame(maxWidth: .infinity, minHeight: 72, alignment: .topLeading)
            .padding(12)
            .background(T.surface, in: RoundedRectangle(cornerRadius: T.cardRadius, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: T.cardRadius, style: .continuous))
          }
          .buttonStyle(.plain)
        }
      }
      if !empty.isEmpty || !closed.isEmpty {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 6) {
            ForEach(empty, id: \.p.id) { t in chip(t.p, closed: false) }
            ForEach(closed) { p in chip(p, closed: true) }
          }
          .padding(.vertical, 6)
        }
      }
    }
  }

  private func chip(_ p: Project, closed: Bool) -> some View {
    Button { withAnimation(.snappy(duration: 0.22)) { filter = p.id } } label: {
      HStack(spacing: 6) {
        if closed { Image(systemName: "checkmark").font(.system(size: 10, weight: .semibold)) } else { ProjectIcon(id: p.id, name: p.name, size: 14).grayscale(1).opacity(0.6) }
        Text(p.name).font(T.meta).lineLimit(1)
      }
      .foregroundStyle(T.ink3)
      .padding(.horizontal, 10).frame(height: 30)
      .overlay(Capsule().stroke(T.ink4.opacity(0.5), lineWidth: 1))
      .contentShape(Capsule())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(closed ? "\(p.name), abgeschlossen" : p.name)
  }

  /// A Bereich without a vault folder and without projects: what runs, as before.
  @ViewBuilder private var plainRun: some View {
    SectionTitle(text: "Läuft")
    if run.isEmpty { EmptyLine(text: need.isEmpty ? "Keine laufenden Sessions." : "Keine weiteren Sessions.") }
    ForEach(capped(run, "run")) { s in
      sessionLink(s)
      ForEach(kids(s.id)) { k in sessionLink(k, indent: 1, kid: true) }
    }
    more(run.count, "run")
  }

  @ViewBuilder private var projectsSection: some View {
    let (open, closed) = groups
    // A single group (only "Ohne Projekt", or one project) opens by itself.
    let only = open.count == 1
    SectionTitle(text: "Projekte")
    if pj == nil { EmptyLine(text: "Lädt …") }
    ForEach(capped(open, "groups")) { g in groupView(g, open: isOpen(g, only: only)) }
    more(open.count, "groups")
    if pj?.vault != nil {
      Button { newFor = nil; newName = ""; adding = true } label: {
        HStack(spacing: 14) {
          Image(systemName: "plus").font(.system(size: 17, weight: .regular)).frame(width: 24, height: 24)
          Text("Neues Projekt").font(.body)
          Spacer(minLength: 0)
        }
        .foregroundStyle(T.ink2)
        .padding(.leading, 4).frame(minHeight: T.rowHeight)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
    } else if let pj, projects.isEmpty {
      EmptyLine(text: "Für \(area?.label ?? "diesen Bereich") gibt es in /ops noch keinen Ordner (\(pj.vaultWant ?? "")).")
    }
    if !closed.isEmpty {
      FoldTitle(text: "Abgeschlossen (\(closed.count))", open: $closedOpen)
      if closedOpen {
        ForEach(closed) { g in groupView(g, open: isOpen(g, only: false)).opacity(0.55) }
      }
    }
    let ms = meetingRows
    if !ms.isEmpty {
      let shown = capped(ms, "bmeetings")
      let total = meetingsAll.count
      SectionTitle(text: "Meetings")
      ForEach(shown) { m in meetingLink(m) }
      if total > shown.count && !all.contains("bmeetings") {
        Button { withAnimation(.snappy(duration: 0.22)) { _ = all.insert("bmeetings") } } label: {
          PlainRow(title: "Alle anzeigen (\(total))") { RowSymbol(name: "arrow.down") }
        }
        .buttonStyle(.plain)
      }
    }
  }

  /// One project: its row (fold chevron, name, blue dot, count) and, open, its sessions.
  @ViewBuilder private func groupView(_ g: PGroup, open: Bool) -> some View {
    let p = projects.first { $0.id == g.id }
    HStack(spacing: 0) {
      Button { toggle(g.key, open) } label: {
        Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(T.ink2)
          .rotationEffect(.degrees(open ? 90 : 0))
          .frame(width: 28, height: T.rowHeight)
          .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel(open ? "\(g.name) zuklappen" : "\(g.name) aufklappen")
      Button { if let id = g.id { withAnimation(.snappy(duration: 0.22)) { filter = id } } else { toggle(g.key, open) } } label: {
        HStack(spacing: 10) {
          ProjectIcon(id: g.id, name: g.name)
          Text(g.name).font(.body.weight(g.waits || g.sessions.contains { $0.homeState == .running } ? .semibold : .regular))
            .foregroundStyle(g.waits || !g.sessions.isEmpty ? T.ink : T.read).lineLimit(1)
          if g.waits { Circle().fill(T.stNeed).frame(width: 8, height: 8).accessibilityLabel("braucht dich") }
          Spacer(minLength: 8)
          if let c = g.closed { Text("abgeschlossen \(c.formatted(.dateTime.day().month(.abbreviated).locale(Locale(identifier: "de_DE"))))").font(T.meta).foregroundStyle(T.ink3).lineLimit(1) }
          else if g.count > 0 { Text("\(g.count)").font(T.meta).monospacedDigit().foregroundStyle(T.ink2) }
        }
        .frame(minHeight: T.rowHeight)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityHint(g.id == nil ? "" : "Zeigt nur \(g.name)")
    }
    .contextMenu { if let p { projectMenu(p) } }
    if open {
      let rows = capped(g.sessions, "g:" + g.key)
      ForEach(rows) { s in
        sessionLink(s, tag: false, indent: 1)
        ForEach(kids(s.id)) { k in sessionLink(k, tag: false, indent: 2, kid: true) }
      }
      more(g.sessions.count, "g:" + g.key, indent: 1)
      if g.sessions.isEmpty {
        EmptyLine(text: need.contains { projOf($0) == g.id } ? "Keine weiteren Sessions." : "Keine offenen Sessions.")
          .padding(.leading, 62)
      }
    }
  }

  /// The project's long-press menu (and the ••• beside its name when the view is narrowed to it).
  @ViewBuilder private func projectMenu(_ p: Project) -> some View {
    if filter != p.id { Button { withAnimation(.snappy(duration: 0.22)) { filter = p.id } } label: { Label("Nur \(p.name) zeigen", systemImage: "line.3.horizontal.decrease") } }
    if p.closed != nil { Button { setClosed(p, false) } label: { Label("Wieder öffnen", systemImage: "arrow.uturn.backward") } }
    else { Button { setClosed(p, true) } label: { Label("Projekt abschließen", systemImage: "checkmark.circle") } }
  }

  // MARK: One project

  /// The project's title line: one quiet way back (only the chevron; the head's pill already names the Bereich, so its
  /// icon and name are not repeated), the project's own icon, its name, its menu.
  @ViewBuilder private func projectHead(_ id: String) -> some View {
    HStack(spacing: 8) {
      BackChevron(label: "Alle Projekte in \(area?.label ?? "diesem Bereich")") { withAnimation(.snappy(duration: 0.22)) { filter = nil } }
        // The chevron's glyph sits on the content edge; its 44 pt reach right, under the project's icon (which lets
        // taps through), so the icon stays close to it.
        .padding(.leading, -T.inset)
        .padding(.trailing, -20)
      ProjectIcon(id: fp?.id ?? id, name: fp?.name ?? id, size: 30).allowsHitTesting(false)
      Text(fp?.name ?? id).font(T.largeTitle).foregroundStyle(T.ink).lineLimit(2).minimumScaleFactor(0.7)
        .accessibilityAddTraits(.isHeader)
      Spacer(minLength: 0)
      if let fp {
        Menu { projectMenu(fp) } label: { RoundIcon(icon: "ellipsis") }
          .accessibilityLabel("Mehr zu \(fp.name)")
      }
    }
    .padding(.bottom, 4)
    if let c = fp?.closedDate {
      Text("Abgeschlossen am \(c.formatted(.dateTime.day().month(.wide).year().locale(Locale(identifier: "de_DE")))). Sessions, Meetings und Dokumente bleiben hier.")
        .font(T.meta).foregroundStyle(T.ink2).padding(.leading, T.inset)
    }
  }

  @ViewBuilder private var projectBody: some View {
    SectionTitle(text: "Sessions")
    if run.isEmpty { EmptyLine(text: need.isEmpty ? "Keine Sessions." : "Keine weiteren Sessions.") }
    ForEach(capped(run, "run")) { s in
      sessionLink(s, tag: false)
      ForEach(kids(s.id)) { k in sessionLink(k, tag: false, indent: 1, kid: true) }
    }
    more(run.count, "run")
    let ms = ordered(meetings.filter { $0.project == filter })
    SectionTitle(text: "Meetings")
    if ms.isEmpty { EmptyLine(text: store.meetings[areaId] == nil ? "Lädt …" : "Keine Meetings.") }
    ForEach(capped(ms, "meetings")) { m in meetingLink(m) }
    more(ms.count, "meetings")
    let ds = store.docs[Store.docKey(areaId, filter)]
    SectionTitle(text: "Dokumente")
    if (ds ?? []).isEmpty { EmptyLine(text: ds == nil ? "Lädt …" : "Keine Dokumente.") }
    ForEach(capped(ds ?? [], "docs")) { d in DocRow(doc: d) }
    more(ds?.count ?? 0, "docs")
  }

  // MARK: Rows

  private func capped<X: Identifiable>(_ xs: [X], _ key: String) -> [X] { all.contains(key) ? xs : Array(xs.prefix(Self.compact)) }

  @ViewBuilder private func more(_ n: Int, _ key: String, indent: Int = 0) -> some View {
    if n > Self.compact && !all.contains(key) {
      Button { withAnimation(.snappy(duration: 0.22)) { _ = all.insert(key) } } label: {
        PlainRow(title: "Alle anzeigen (\(n))") { RowSymbol(name: "arrow.down") }
      }
      .buttonStyle(.plain)
      .padding(.leading, CGFloat(indent) * 24)
    }
  }

  private func sessionLink(_ s: Session, tag: Bool = true, indent: Int = 0, kid: Bool = false) -> some View {
    NavigationLink(value: s.id) {
      SessionRow(session: s, showProject: tag)
        .padding(.leading, CGFloat(indent) * 24)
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
    NavigationLink(value: m) { MeetingRowView(meeting: m).padding(.leading, CGFloat(indent) * 24) }.buttonStyle(.plain)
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
      HStack(spacing: 6) {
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
        if let error { Text(error).font(T.meta).foregroundStyle(T.red).padding(.leading, T.inset).padding(.top, 12) }
        if let d = detail {
          if let s = d.summary {
            if d.talk?.stale == true {
              Text("Seit der Zusammenfassung weitergeredet.").font(T.meta).foregroundStyle(T.ink2).padding(.leading, 4).padding(.top, 8)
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
            Text(desc).font(T.body).foregroundStyle(T.read).padding(.leading, 4)
          } else {
            EmptyLine(text: row.empty ? "Keine Aufnahme." : row.isTalk ? "Keine Zusammenfassung. Jeff schreibt sie, sobald das Gespräch ruht." : "Keine Zusammenfassung. Am Mac lässt sie sich erstellen.").padding(.top, 16)
          }
          if let t = d.talk { talk(t) }
          if row.isTalk && !d.transcript.isEmpty { lines(d) }
        } else if error == nil {
          EmptyLine(text: "Lädt …").padding(.top, 16)
        }
      }
      .padding(.horizontal, T.pad).padding(.bottom, 32)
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
      HStack(alignment: .firstTextBaseline, spacing: 10) {
        Image(systemName: done ? "checkmark.circle.fill" : "circle").foregroundStyle(done ? T.green : isMe(z.wer) ? T.blue : T.ink2)
        Text([who, z.text, z.bis.map { "(bis \($0))" }].compactMap { $0 }.joined(separator: " "))
          .font(T.body).foregroundStyle(done ? T.ink3 : T.ink).strikethrough(done).multilineTextAlignment(.leading)
        Spacer(minLength: 0)
      }
      .padding(.leading, 4).padding(.vertical, 6).frame(minHeight: 44).contentShape(Rectangle())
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
        PlainRow(title: s.title, subtitle: sub ?? store.area(s.area)?.label) {
          RunnerMark(t3: s.isT3)
        } trailing: { HStack(spacing: 8) { ServerTag(session: s); StatusLabel(session: s) } }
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
        VStack(alignment: .leading, spacing: 2) {
          HStack(spacing: 6) {
            Text(isMe(l.who ?? "") ? "Du" : (l.who ?? "")).font(T.meta.weight(.semibold)).foregroundStyle(T.ink)
            if let ts = l.ts, !ts.isEmpty { Text(ts).font(T.micro).foregroundStyle(T.ink3) }
          }
          // Jeff answers in Markdown: bold and links inline, his line breaks kept.
          Text((try? AttributedString(markdown: l.text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(l.text))
            .font(T.body).foregroundStyle(T.read).textSelection(.enabled)
        }
        .padding(.leading, 4).padding(.vertical, 6)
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
        HStack(alignment: .firstTextBaseline, spacing: 10) {
          Text("•").foregroundStyle(T.ink3)
          Text(t).font(T.body).foregroundStyle(T.ink)
        }
        .padding(.leading, 4).padding(.vertical, 3)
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
  @State private var preview: URL?
  @State private var loading = false
  var body: some View {
    Button(action: open) {
      PlainRow(title: doc.name, subtitle: [shortTime(doc.date), ByteCountFormatter.string(fromByteCount: Int64(doc.size), countStyle: .file)].joined(separator: " · ")) {
        Image(systemName: icon).font(.system(size: 17)).foregroundStyle(T.ink2)
      } trailing: {
        if loading { Spinner(size: 12) }
      }
    }
    .buttonStyle(.plain)
    .docPreview($preview)
  }
  private var icon: String {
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
