// The first tab: what runs and waits, grouped by Bereich ("Alle"), or the Bereich chosen with the capsule's Bereich
// button. The head's bubble carries the title and the numbers; Jeff's main chat is a long press on the plus
// (DESIGN.md §12 "iPhone").
import QuickLook
import SwiftUI

struct HomeView: View {
  @Environment(Store.self) private var store
  @Environment(Chat.self) private var chat
  @Environment(AppNav.self) private var nav
  @Environment(\.scenePhase) private var phase
  @State private var path = NavigationPath()
  /// DESIGN.md "Sessionliste: Ordnung": once Alex opens something from Home, its order holds (opening only takes
  /// "neu" away, a live update only changes the mark), so he comes back to the list he left. It sorts again on
  /// pull to refresh, after the app was in the background, or when he leaves the tab from Home itself.
  @State private var order = HeldOrder()
  @State private var hold = false
  private var router = PushRouter.shared

  var body: some View {
    NavigationStack(path: $path) {
      Group {
        // A Bereich chosen with the Bereich button replaces the overview in place (it brings its own head).
        if let id = nav.area, store.area(id) != nil { BereichView(areaId: id, embedded: true) }
        else { overview.rootFrame { RootHeader(title: "Alle", sub: countText(totals)) } }
      }
      .navigationDestination(for: Dest.self) { d in
        switch d {
        case .jeff: JeffChatView()
        case .jeffAsk: JeffChatView(focus: true)
        case .newJeff: JeffChatView(focus: true, fresh: true)
        case .area(let id): BereichView(areaId: id)
        case .areas: AreasView()
        case .newSession(let id):
          NewSessionView(areaId: id) { sid in
            // The new session takes this screen's place: back leads to the Bereich, not to an empty form.
            path = NavigationPath(); path.append(sid)
          }
        }
      }
      .navigationDestination(for: String.self) { SessionView(id: $0) }
      .navigationDestination(for: MeetingRow.self) { MeetingView(meeting: $0) }
      .navigationDestination(for: ProjectPlace.self) { ProjectPlaceView(place: $0) }
    }
    .task(id: store.config?.areas.map(\.id)) { await store.loadAllProjects() }
    .task {
      // Debug builds only: open one session the way "Zuletzt" does (to compare the ways in on screenshots).
      #if DEBUG
      if let id = UserDefaults.standard.string(forKey: "JeffOpenSession"), !id.isEmpty { path.append(id) }
      // A Bereich (and one of its projects) as the pill would choose it.
      if let a = UserDefaults.standard.string(forKey: "JeffOpenArea"), !a.isEmpty {
        nav.area = a
        nav.project = UserDefaults.standard.string(forKey: "JeffOpenProject").flatMap { $0.isEmpty ? nil : $0 }
      }
      #endif
    }
    // The Bereich button and the plus (Bar.swift): back to the overview, a new session where the capsule stands
    // (Jeff without a Bereich under "Alle"), Jeff's main chat with the keyboard up.
    .onChange(of: nav.go, initial: true) { _, g in
      guard let g else { return }
      nav.go = nil
      path = NavigationPath()
      switch g {
      case .overview: break
      case .newSession:
        if let a = nav.target(known: { store.area($0) != nil }).area { path.append(Dest.newSession(a)) } else { path.append(Dest.newJeff) }
      case .ask: path.append(Dest.jeffAsk)
      case .project(let p): path.append(p)
      }
    }
    // A tapped notice about a session: the shared session view, on top of the overview (back leads there).
    .onChange(of: router.pending, initial: true) { _, t in
      guard let id = t?.session else { return }
      router.pending = nil
      nav.tab = 0
      nav.area = nil
      path = NavigationPath()
      path.append(id)
    }
    .onChange(of: path.count) { if path.count > 0 { hold = true } }
    .onChange(of: phase) { if phase == .background { hold = false } }
    .onChange(of: nav.tab) { if nav.tab != 0 && path.isEmpty { hold = false } }
    // "Solo-Chat mit Jeff" from a Buzz message: a fresh conversation that starts with the message as material.
    .onReceive(NotificationCenter.default.publisher(for: .jeffSolo)) { n in
      guard let t = n.object as? String else { return }
      path = NavigationPath()
      chat.open(nil, store: store)
      path.append(Dest.jeff)
      Task { await chat.send(t, files: [], store: store) }
    }
  }

  private var overview: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 0) {
        if let e = store.error { Text(e).font(T.meta).foregroundStyle(T.red).padding(.leading, T.inset).padding(.bottom, T.s2) }
        groupsView
        allAreas
      }
      .padding(.horizontal, T.pad)
    }
    // The last row stands clear above the glass tab bar and the plus (they float over the list).
    .contentMargins(.bottom, T.barRoom, for: .scrollContent)
    // the scroll indicator ends where the content does, above the tab bar
    .contentMargins(.bottom, T.barRoom, for: .scrollIndicators)
    .refreshable { hold = false; await store.refresh() }
  }

  enum Dest: Hashable { case jeff, jeffAsk, newJeff, area(String), areas, newSession(String) }

  /// The head's numbers, as on the Mac: "N brauchen dich · N laufen · N neu" (the sum of the groups below).
  private var totals: [(text: String, blue: Bool)] {
    let t = groups.reduce(into: (need: 0, run: 0, neu: 0)) { $0.need += $1.need + $1.blocked; $0.run += $1.run; $0.neu += $1.neu }
    return HomeStatus.parts(need: t.need, blocked: 0, run: t.run, neu: t.neu)
  }

  /// Home grouped by Bereich (web: views/Home.tsx, DESIGN.md "Jeff-Hauptansicht"): what needs Alex, runs or is
  /// new; never a "Fertig" row as "braucht dich".
  private var groups: [HomeGroup] {
    let gs = Perf.measure("home groups", "\(store.sessions.count) sessions") { HomeStatus.groups(store.sessions, areas: store.config?.areas ?? [], now: store.clock) }
    return order.arrange("groups", gs, hold: hold, id: \.id).map { g in
      var g = g
      g.rows = order.arrange("rows:\(g.id)", g.rows, hold: hold, id: \.id).map { r in
        HomeRow(session: r.session, kind: r.kind, kids: order.arrange("kids:\(r.id)", r.kids, hold: hold, id: \.id))
      }
      return g
    }
  }
  @State private var allLoose = false

  @ViewBuilder private var groupsView: some View {
    let gs = groups
    if gs.isEmpty {
      EmptyLine(text: store.online || !store.sessions.isEmpty ? "Keine offenen Sessions." : "Verbinde …").padding(.top, T.gapSec)
    }
    ForEach(gs) { g in
      HomeGroupView(group: g, color: g.id.isEmpty ? T.stNoArea : areaColor(store.area(g.id), in: store.config?.areas ?? []), all: g.id.isEmpty && allLoose, first: g.id == gs.first?.id, open: { path.append($0) }) {
        if g.id.isEmpty { allLoose = true } else { withAnimation(.snappy(duration: 0.22)) { nav.area = g.id } }
      }
    }
  }

  /// Every Bereich stays one tap away (the pill above does the same).
  @ViewBuilder private var allAreas: some View {
    if !(store.config?.areas ?? []).isEmpty {
      NavigationLink(value: Dest.areas) { PlainRow(title: "Alle Bereiche") { RowSymbol(name: "square.grid.2x2") } }
        .buttonStyle(.plain).padding(.top, T.gapSec)
    }
  }
}

/// "1 braucht dich · 3 laufen · 6 neu": the parts that wait for Alex in the "braucht dich" amber.
struct CountLine: View {
  let parts: [(text: String, blue: Bool)]
  var body: some View { (countText(parts) ?? Text("")).lineLimit(1) }
}

/// One Bereich on Home: its name and counts, then one card with its rows (hairlines between them, never a card
/// per row). Five rows, then "N weitere in …", which opens the Bereich (`more`).
struct HomeGroupView: View {
  let group: HomeGroup
  /// The Bereich's colour: an 8pt dot before its name (the only colour in the heading; "Ohne Bereich" grey).
  let color: Color
  var all = false
  /// The first group sits right under the head's bubble.
  var first = false
  let open: (String) -> Void
  let more: () -> Void
  static let max = 5
  private var dot: some View {
    Circle().fill(color).frame(width: 8, height: 8).alignmentGuide(.firstTextBaseline) { $0.height / 2 + 6 }.accessibilityHidden(true)
  }
  var body: some View {
    let rows = all ? group.rows : Array(group.rows.prefix(Self.max))
    let rest = group.rows.count - rows.count
    VStack(alignment: .leading, spacing: T.gap) {
      // Name and count on one line; when they don't fit (large type), the count goes under the name, never cut.
      ViewThatFits(in: .horizontal) {
        HStack(alignment: .firstTextBaseline, spacing: T.gap) {
          dot
          Text(group.name).font(T.section).foregroundStyle(T.ink).lineLimit(1)
          CountLine(parts: group.parts).font(T.meta).monospacedDigit()
        }
        .fixedSize(horizontal: true, vertical: false)
        VStack(alignment: .leading, spacing: T.s05) {
          HStack(alignment: .firstTextBaseline, spacing: T.gap) {
            dot
            Text(group.name).font(T.section).foregroundStyle(T.ink).lineLimit(2)
          }
          CountLine(parts: group.parts).font(T.meta).monospacedDigit().padding(.leading, T.s4)
        }
      }
      .rowInset()
      .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
      VStack(spacing: 0) {
        ForEach(Array(rows.enumerated()), id: \.element.id) { i, r in
          if i > 0 { Divider().overlay(T.hair).padding(.leading, T.s3) }
          Button { open(r.session.id) } label: { HomeRowView(session: r.session, kind: r.kind) }.buttonStyle(HomeRowStyle())
          ForEach(r.kids) { k in
            Divider().overlay(T.hair).padding(.leading, T.s3)
            Button { open(k.id) } label: { HomeRowView(session: k, kind: HomeStatus.own(k), kid: true) }.buttonStyle(HomeRowStyle())
          }
        }
        if rest > 0 {
          Divider().overlay(T.hair).padding(.leading, T.s3)
          Button(action: more) {
            Text("\(rest) weitere in \(group.name)").font(T.meta).foregroundStyle(T.ink2)
              .frame(maxWidth: .infinity, minHeight: 40, alignment: .leading).padding(.horizontal, T.padCtl).contentShape(Rectangle())
          }
          .buttonStyle(HomeRowStyle())
        }
      }
      .background(T.surface, in: RoundedRectangle(cornerRadius: T.cardRadius, style: .continuous))
      .clipShape(RoundedRectangle(cornerRadius: T.cardRadius, style: .continuous))
    }
    .padding(.top, first ? T.s15 : T.gapSec)
  }
}

/// A row on Home: title (no preview, no Bereich chip), then the status mark and the time in fixed columns. The status
/// word is gone (space audit, 20 Dec): it took 92pt and cut titles to a dozen letters; VoiceOver still reads it.
struct HomeRowView: View {
  let session: Session
  let kind: HomeKind
  var kid = false
  @Environment(\.dynamicTypeSize) private var dynamicType
  var body: some View {
    Group {
      // At accessibility sizes the state and the time go under the title, which then has the row's full width
      // (beside it they took a column the whole row high and cut every title).
      if dynamicType.isAccessibilitySize {
        HStack(alignment: .top, spacing: T.gap) {
          lead
          VStack(alignment: .leading, spacing: T.gapDense) {
            title.lineLimit(3)
            HStack(spacing: T.gap) { ServerTag(session: session); mark; time }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, T.s2)
      } else {
        HStack(spacing: T.gap) {
          lead
          title.lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
          ServerTag(session: session)
          mark
          // At least the column's width, more when the word needs it ("Gestern" at large type ran into the mark).
          time.frame(minWidth: 52, alignment: .trailing)
        }
      }
    }
    .padding(.leading, kid ? T.s4 : 0).padding(.horizontal, T.padRowX)
    .frame(minHeight: kid ? 38 : 48)
    .treeLine(kid, gap: T.gap)
    .contentShape(Rectangle())
    .accessibilityElement(children: .combine)
  }

  /// An Unter-Session: tree line from its parent and its runner as the one mark, T3's logo or Jeff (DESIGN.md §12
  /// "Runner einmal pro Zeile"; the same mark as in every other row); a side question's tag.
  @ViewBuilder private var lead: some View {
    if kid {
      Color.clear.frame(width: 10, height: 1)
      RunnerMark(t3: session.isT3, size: 18).treeAnchor()
    }
    if HomeStatus.btwTitle(session).btw { MiniTag(text: "btw") }
    if session.call == true { CallMark() }
  }

  private var title: some View {
    Text(HomeStatus.btwTitle(session).title)
      .font(kid ? .subheadline : .body.weight(kind.rank == 0 ? .semibold : .medium))
      // A seen answer stays, quieter than a new one (HomeStatus "gesehen").
      .foregroundStyle(kid ? T.read : kind == .seen ? T.ink2 : T.ink)
  }

  private var mark: some View { StatusLabel(session: session, kind: kind, compact: true).frame(width: 16) }

  private var time: some View {
    Text(shortTime(Date(timeIntervalSince1970: HomeStatus.activeOf(session) / 1000)))
      .font(T.time).foregroundStyle(T.ink2)
      .lineLimit(1).fixedSize()
  }
}

/// Pressed: the row's background darkens a little (the whole row is the hit area).
struct HomeRowStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label.background(configuration.isPressed ? T.chip : Color.clear)
  }
}

/// Every Bereich, pushed from "Alle anzeigen" on Home.
struct AreasView: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 0) {
        LargeTitle(text: "Bereiche")
        ForEach(store.config?.areas ?? []) { a in
          Button { nav.area = a.id; dismiss() } label: { AreaRow(area: a) }.buttonStyle(.plain)
        }
      }
      .padding(.horizontal, T.pad).padding(.bottom, T.s8)
    }
    .overviewHead { OverviewBar { BackButton() } trailing: { EmptyView() } }
    .buzzPage()
  }
}

/// The owner's face from the server (the profile button top right), a person symbol until it loads.
struct ProfileFace: View {
  var size: CGFloat = T.round
  var body: some View {
    AsyncImage(url: API.url("/api/user/avatar")) { phase in
      if let img = phase.image { img.resizable().scaledToFill() }
      else { Image(systemName: "person.fill").font(.system(size: 17, weight: .semibold)).foregroundStyle(T.ink) }
    }
    .frame(width: size, height: size)
    .glassEffect(.regular.interactive(), in: Circle())
    .clipShape(Circle())
  }
}

/// A Bereich's identity tile: its logo as set in Jeff (like the web's rail), else its colour with the initial.
struct AreaTile: View {
  @Environment(Store.self) private var store
  let area: Area
  var size: CGFloat = 22
  var body: some View {
    let shape = RoundedRectangle(cornerRadius: size * 0.26, style: .continuous)
    let letter = shape.fill(areaColor(area, in: store.config?.areas ?? []))
      .overlay(Text(String(area.label.prefix(1))).font(.system(size: size * 0.5, weight: .semibold)).foregroundStyle(.white))
    Group {
      if let l = area.logo, l.hasPrefix("/api/") {
        AsyncImage(url: API.url(l)) { phase in
          if let img = phase.image {
            if area.logoFull == true {
              // An app icon: edge to edge in the tile's shape, a hairline on top so a light edge never runs into
              // the ground.
              img.resizable().scaledToFill().overlay(shape.strokeBorder(Color.primary.opacity(0.1), lineWidth: 0.5))
            } else {
              // A little white margin, so a round crop (the session head) never cuts the logo.
              img.resizable().scaledToFit().frame(width: size * 0.72, height: size * 0.72).frame(width: size, height: size).background(Color.white)
            }
          } else { letter }
        }
      } else { letter }
    }
    .frame(width: size, height: size)
    .clipShape(shape)
    .accessibilityHidden(true)
  }
}

struct AreaRow: View {
  @Environment(Store.self) private var store
  let area: Area
  var body: some View {
    let list = store.sessions.filter { $0.area == area.id && $0.archived != true }
    let need = list.filter(\.needsYou).count
    let running = list.filter { $0.homeState == .running }.count
    PlainRow(title: area.label, strong: need > 0 || running > 0) {
      AreaTile(area: area)
    } trailing: {
      // The same mark as a session's (StatusMark): amber "Braucht dich", the blue ring "Läuft".
      if need > 0 { StatusMark(kind: .need(.wartet)) }
      else if running > 0 { StatusMark(kind: .run) }
    }
  }
}

/// The conversation with Jeff: a private Hermes session without a Bereich. "Neu" starts over; the clock
/// lists earlier ones.
struct JeffChatView: View {
  @Environment(Store.self) private var store
  @Environment(Chat.self) private var main
  @Environment(GPTLive.self) private var live
  @Environment(PadNav.self) private var pad: PadNav?
  /// A conversation opened from a list, or a new one ("Neue Session" under "Alle"): a chat of its own, so Jeff's
  /// main chat (the plus's long press, the Jeff chat) stays what it was.
  @State private var own = Chat(remember: false)
  /// The ghost is on, or its chat is shown here (Ghost.swift): never Jeff's remembered main chat.
  @State private var ghosted = false
  private var chat: Chat { open != nil || fresh || ghosted ? own : main }
  private var blank: Bool { chat.sessionId == nil && !chat.sending }
  private var ghostNext: Bool { ghosted && chat.sessionId == nil }
  @Environment(\.dismiss) private var dismiss
  @State private var text = ""
  @State private var files: [Upload] = []
  @FocusState private var typing: Bool

  var session: Session? { chat.sessionId.flatMap { id in store.sessions.first { $0.id == id } } }
  var earlier: [Session] { store.sessions.filter { $0.area == nil && $0.harness == "hermes" && $0.archived != true }.sorted { $0.updatedAt > $1.updatedAt } }

  /// Throwaway questions that were put away: still here, one tap opens them (the iPad's search finds them too).
  var hidden: [Session] { store.sessions.filter { $0.autoHidden == true && $0.harness == "hermes" }.sorted { $0.updatedAt > $1.updatedAt } }

  /// Opened by the plus or "Jeff fragen": the keyboard comes up at once.
  var focus = false
  /// A Jeff session without a Bereich opened from anywhere (Eingang, lists, Zuletzt): this chat shows it.
  var open: String? = nil
  /// A new, empty conversation with Jeff without a Bereich (the plus menu's "Neue Session" under "Alle").
  var fresh = false
  @State private var actions = false
  /// The sheet with this conversation's artifacts (UnterSessions.swift).
  @State private var artifacts = false
  @State private var toProject: ProjectPlace?
  @State private var justDone = false
  @State private var openKid: String?
  @State private var mockStep = 0

  var body: some View {
    Transcript(lines: chat.lines(store) + mockLines, working: working, waiting: session?.state == .waiting ? session : nil, error: chat.error, sessionId: chat.sessionId) {
      // The live Jeff sits in the head (one web view per screen); the empty chat only asks.
      Text("Was kann ich für dich tun?").font(T.title()).foregroundStyle(T.ink)
        .frame(maxWidth: .infinity).padding(.top, T.s8)
    }
    .chatFoot {
      PillStrip(input: pill, openSession: { openKid = $0 })
      if let session { AreaAskRow(session: session) { if let pad { pad.show(.new(0)) } else { dismiss() } } }
      if ghostNext { GhostLine() }
      Composer(text: $text, place: chat.place, placeholder: open != nil ? "Nachricht an Jeff" : "Frag Jeff", busy: chat.sending, focus: $typing, files: $files, commands: store.commands[session?.profile ?? "default"], ghost: ghostNext || session?.ghost == true, live: ghostNext || session?.ghost == true ? nil : {
        typing = false
        let c = chat
        Task { await live.start(context: c.remember ? "Jeffs Hauptsession" : "Ein Gespräch mit Jeff", stand: .of(store) { c.sessionId }) { t, still, more in try await c.ask(t, still: still, more: more, store: store) } }
      }) {
        let t = text, f = files
        text = ""; files = []
        let g = ghostNext
        Task { await chat.send(t, files: f, ghost: g, store: store) }
      }
    }
    .chatHead {
      // The live Jeff (as on Home), in the floating head so it never scrolls; a tap makes him react.
      let place = session.flatMap { ProjectPlace.of($0, store) }
      ChatHeader(title: session?.title ?? "Jeff", subtitle: session.flatMap { store.place($0) }, avatar: AnyView(JeffAvatar(size: T.headerAvatar, mode: mode)), avatarRound: false, status: session.map { AnyView(StatusLabel(session: $0, quiet: true)) }, session: session,
                 onPill: place.map { p in { toProject = p } } ?? (session?.placedByJeff == true ? { actions = true } : nil), pillHint: place?.label(store) ?? "Zuordnung ändern") {
        HStack(spacing: T.gap) {
          let arts = chat.sessionId.flatMap { store.sessionArtifacts[$0]?.count } ?? 0
          if arts > 0 { UnterButton(kids: [], artifacts: arts) { artifacts = true } }
          if blank {
            GhostButton(on: ghosted, open: store.openGhost) { ghosted.toggle() } show: { s in
              // Opened right here: what stands in the field stays.
              ghosted = true
              own.open(s.id, store: store)
            }
          }
          RoundButton(icon: "ellipsis", label: "Gespräche") { actions = true }
        }
      }
    }
    .navigationDestination(item: $openKid) { SessionView(id: $0) }
    .buzzChat()
    .navigationDestination(item: $toProject) { ProjectPlaceView(place: $0) }
    .sheet(isPresented: $artifacts) { if let id = chat.sessionId { UnterSheet(parentId: id, open: { _ in }, onlyArtifacts: true) } }
    .task(id: "\(chat.sessionId ?? "")|\(session?.stateAt ?? 0)") { if let id = chat.sessionId { await store.loadSessionArtifacts(id) } }
    .sheet(isPresented: $actions) {
      ActionSheet(
        title: session?.harnessLabel,
        tiles: [SheetAction(icon: "square.and.pencil", label: "Neues Gespräch") { ghosted = false; chat.open(nil, store: store); typing = true }] + sessionTiles,
        groups: groups.map(\.1), groupTitles: groups.map(\.0)
      )
    }
    .onChange(of: session?.stateAt) { Task { await chat.reload(store) } }
    // iPad: a new conversation is the list's chosen row as soon as it has its session.
    .onChange(of: chat.sessionId) { if fresh, let id = chat.sessionId { pad?.show(.session(id)) } }
    .onChange(of: store.reloads) { Task { await chat.reload(store) } }
    // Sent and not stored yet: read again until it is (Core/SentNow.swift).
    .task(id: chat.sessionId.flatMap { store.missing($0) }?.line.id) { await chat.history.follow(chat.sessionId, store) }
    .task { await store.loadCommands(session?.profile ?? "default") }
    .task(id: session?.area) { if let a = session?.area { await store.loadProjects(a) } }
    .task(id: session?.stateAt) { if let s = session { await store.seen(s) } }
    .readTracking(session)
    .task {
      if let open, chat.sessionId != open { chat.open(open, store: store) }
      if let open, let held = GhostCarry.take(open) { text = text.isEmpty ? held.text : text + "\n\n" + held.text; files += held.files }
      if focus { try? await Task.sleep(for: .milliseconds(350)); typing = true }
      #if DEBUG
      while UserDefaults.standard.bool(forKey: "JeffMockWorking") && !Task.isCancelled {
        try? await Task.sleep(for: .seconds(2.5)); mockStep += 1
      }
      #endif
    }
    // "done" for a moment after an answer, then back to idle or need.
    .onChange(of: working) { was, now in
      guard was, !now else { return }
      justDone = true
      Task { try? await Task.sleep(for: .seconds(3)); justDone = false }
    }
  }

  /// The sheet's groups: where this conversation belongs, then the others, then what was put away.
  private var groups: [(String?, [SheetAction])] {
    let run: (@escaping () async throws -> Void) -> Void = { f in Task { do { try await f() } catch { chat.error = error.localizedDescription } } }
    let rows = { (l: [Session]) in l.prefix(25).map { s in SheetAction(icon: "clock", label: s.title) { chat.open(s.id, store: store) } } }
    // A Wegwerf-Chat has no Bereich and no project; "Behalten" gives it one.
    let placed = session?.ghost == true ? nil : session
    let all: [(String?, [SheetAction])] = [
      (nil, placed.flatMap { ProjectPlace.of($0, store) }.map { w in [SheetAction(icon: w.icon, label: w.label(store)) { toProject = w }] } ?? []),
      ("Projekt", placed.map { SheetAction.projects($0, store, run: run) } ?? []),
      ("Bereich", placed.map { SheetAction.areas($0, store, run: run) } ?? []),
      ("Gespräche", rows(earlier)), ("Ausgeblendet", rows(hidden)),
    ]
    return all.filter { !$0.1.isEmpty }
  }

  private var pill: PillInput {
    guard var x = session.map({ PillInput.hermes($0, store: store, busy: working) }) else { return PillInput(turn: working, status: mockStatus) }
    if let m = mockStatus { x.status = m }
    return x
  }

  private var working: Bool { chat.sending || session?.agentTurn == true || mockStatus != nil }

  /// Debug builds only: `defaults write dev.mosesgdev.jeff JeffMockMedia -bool YES` adds an answer with a MEDIA
  /// video, a MEDIA file and inline code, to check how they render without asking Jeff for one.
  private var mockLines: [ChatLine] {
    #if DEBUG
    guard UserDefaults.standard.bool(forKey: "JeffMockMedia") else { return [] }
    return [ChatLine(id: "mock-media", role: .jeff, text: "Das Video liegt jetzt unter `~/Downloads/jeff-demo.mp4`, die Notizen daneben.\n\nMEDIA:/Users/me/Downloads/jeff-demo.mp4\nMEDIA:/Users/me/Downloads/notizen.pdf\n\nSag Bescheid, wenn ich es kürzen soll.")]
    #else
    return []
    #endif
  }

  /// What a session already offers (Anhalten, Als erledigt markieren / Wieder öffnen), as in every session's ••• sheet.
  private var sessionTiles: [SheetAction] {
    guard let s = session else { return [] }
    if s.ghost == true { return HomeStatus.own(s.asListed) == .run ? SheetAction.lifecycle(s.asListed, store) { f in Task { try? await f() } } : [] }
    var out = SheetAction.lifecycle(s, store) { f in Task { try? await f() } }
    out += SheetAction.unread(s, store) { f in Task { try? await f() } }
    out += SheetAction.conversation(s, store)
    return out
  }

  /// Debug builds only: `defaults write dev.mosesgdev.jeff JeffMockWorking -bool YES` shows a running turn with
  /// changing steps, so the head and the status pill can be checked without sending Jeff anything.
  private var mockStatus: String? {
    #if DEBUG
    guard UserDefaults.standard.bool(forKey: "JeffMockWorking") else { return nil }
    return ["denkt nach", "mcp__gmail__search_threads", "search_files", "schreibt"][mockStep % 4]
    #else
    return nil
    #endif
  }
  /// The same state as on Home: works while Jeff answers, needs while something waits for Alex.
  private var mode: JeffMode {
    if working { return .work }
    if justDone { return .done }
    if store.count > 0 { return .need }
    return .idle
  }
}

/// One transcript shape for Jeff and every session: Alex's bubbles on the right, Jeff's prose on the stage.
struct Transcript<Empty: View>: View {
  let lines: [ChatLine]
  var working = false
  var waiting: Session?
  var error: String?
  /// The session shown (Hermes), so files its answers name outside Hermes' cache load (MediaFile).
  var sessionId: String? = nil
  /// Shell blocks get "Ausführen" in the session's terminal (not in a side question, like the web).
  var runnable = true
  /// Under each of Jeff's answers (a side question's Übernehmen / Verwerfen): the index of its last line and its text.
  var after: ((Int, String) -> AnyView)? = nil
  @ViewBuilder var empty: () -> Empty
  @Environment(Store.self) private var store
  @State private var doneLines = 0

  /// A widget's button (after Alex's tap): its text as a turn in exactly this session (Design/Widget.swift).
  private var widgetSend: ((String) -> Void)? {
    if GenUIMock.on { return { t in print("[JeffMockGenUI] widget would send:", t) } }
    guard let id = sessionId, let s = store.sessions.first(where: { $0.id == id }) else { return nil }
    let store = store
    return { t in Task { try? await store.send(s, t) } }
  }
  /// Widgets read their file again when a turn has ended, not on every delta.
  private var epoch: Int { working ? doneLines : lines.count }

  /// Alex's lines one by one; Jeff's consecutive lines as one card.
  private var turns: [(id: String, me: ChatLine?, jeff: [ChatLine])] {
    var out: [(id: String, me: ChatLine?, jeff: [ChatLine])] = []
    for l in lines + (runnable ? ShellMock.lines : []) + GenUIMock.lines {
      if l.role == .me { out.append((l.id, l, [])) }
      // A command's answer stands on its own line; Jeff's prose never joins it.
      else if l.role != .note, let last = out.last, last.me == nil, last.jeff.first?.role != .note { out[out.count - 1].jeff.append(l) }
      else { out.append((l.id, nil, [l])) }
    }
    return out
  }

  /// The answer still being written: the last line, or followed only by what Alex sent into the running turn.
  private var running: String? {
    guard let i = lines.lastIndex(where: { $0.role == .jeff }) else { return nil }
    let sent = sessionId.flatMap { store.sent[$0] } ?? []
    return lines[(i + 1)...].allSatisfy { l in sent.contains { $0.line.id == l.id && !$0.idle } } ? lines[i].id : nil
  }

  var body: some View {
    ScrollViewReader { proxy in
      ScrollView {
        VStack(alignment: .leading, spacing: T.gapCard) {
          if lines.isEmpty && !working { empty() }
          TurnRows(rows: turns, id: \.id) { _, t in
            // A child's report, a note, a failed queued start (the app sent it, not Alex): one short line.
            if let me = t.me, let r = Report.parse(me.text) { ReportLine(report: r) }
            else if let me = t.me { MyBubble(line: me) }
            else if let n = t.jeff.first, n.role == .note { CommandNote(line: n) }
            else {
              AgentCard(who: "Jeff", named: false) {
                ForEach(t.jeff) { l in
                  if l.items.isEmpty { MarkdownText(text: l.text).environment(\.chatMarkBase, l.id) }
                  else { AgentRunView(run: AgentRun(id: l.id, items: l.items, took: l.took), live: working && l.id == running) }
                }
              }
              .environment(\.softTail, working)
              .environment(\.mediaSession, sessionId)
              .environment(\.termSession, runnable ? sessionId : nil)
              .environment(\.widgetSend, widgetSend)
              .environment(\.chatEpoch, epoch)
              if let after, let last = t.jeff.last, let i = lines.firstIndex(where: { $0.id == last.id }) {
                after(i, t.jeff.map(\.text).joined(separator: "\n\n"))
              }
            }
          }
          // What he does stands on the status pill above the composer; at the running turn stays only his live face.
          // Only the face fades: with the page animated, the text would run while steps fold.
          Group { if working && waiting == nil { WorkingFace().transition(.opacity) } }.animation(.easeOut(duration: 0.25), value: working)
          if let w = waiting { WaitingCard(session: w) }
          if let error { Text(error).font(T.meta).foregroundStyle(T.red) }
          // The end after the newest answer: in view for 2 s = read (Core/ReadState.swift).
          ReadEnd().id("end")
        }
        .padProbe("page.text")
        .padding(.horizontal, T.padRowX).padding(.vertical, T.padRowY)
        .readingWidth()
        .chatText()
      }
      .scrollDismissesKeyboard(.interactively)
      // The one that scrolls (Core/ChatFollow.swift).
      .keepsPlace(sessionId, rows: lines.count, proxy: proxy)
      .chatFollows(sessionId, sent: sessionId.flatMap { store.sent[$0]?.last?.line.id })
      .onChange(of: working, initial: true) { if !working { doneLines = lines.count } }
    }
  }
}

/// A transcript's turns (Jeff and T3): the older ones lazy, the last ones always laid out. One turn can be many screens
/// high; with all of them lazy the first scroll to the end landed on an estimate where no row was drawn, and the page
/// stayed empty (nearly always at large type sizes). Where the laid-out part starts is fixed while the page is open, so
/// no row changes sides under Alex's eyes.
struct TurnRows<Row, Content: View>: View {
  let rows: [Row]
  let id: KeyPath<Row, String>
  @ViewBuilder let content: (Int, Row) -> Content
  @State private var first: String?
  private static var laidOut: Int { 8 }
  private struct Numbered: Identifiable { let id: String; let i: Int; let row: Row }

  private var start: Int {
    let least = max(0, rows.count - Self.laidOut)
    return rows.firstIndex { $0[keyPath: id] == first }.map { min($0, least) } ?? least
  }
  var body: some View {
    let all = rows.enumerated().map { Numbered(id: $1[keyPath: id], i: $0, row: $1) }, cut = start
    if cut > 0 {
      LazyVStack(alignment: .leading, spacing: T.gapCard) {
        ForEach(all[..<cut]) { content($0.i, $0.row).chatMark($0.id).placeRow($0.id) }
      }
    }
    ForEach(all[cut...]) { content($0.i, $0.row).chatMark($0.id).placeRow($0.id) }
      .onChange(of: rows.count, initial: true) { first = rows.isEmpty ? nil : rows[start][keyPath: id] }
  }
}

/// A slash command's answer (/usage, /compact …): a calm block across the transcript, the command above the
/// text; red when it was refused or failed (web: .rd-cmdnote).
struct CommandNote: View {
  let line: ChatLine
  var body: some View {
    VStack(alignment: .leading, spacing: T.s05) {
      if let c = line.cmd { Text(c).font(.caption.monospaced()).foregroundStyle(T.ink3).lineLimit(1).truncationMode(.tail) }
      Text(line.text).font(T.meta).foregroundStyle(line.bad ? T.red : T.ink2).textSelection(.enabled)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.horizontal, T.padRowX).padding(.vertical, T.padRowY)
    .background(T.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    .accessibilityElement(children: .combine)
  }
}

/// Alex's message: dark bubble on the right, pictures and files above it. A tap on a picture or a stored
/// file loads it from mini1 and opens it in Quick Look (zoom, share, save).
struct MyBubble: View {
  let line: ChatLine
  @State private var preview: URL?
  /// iPad: a narrow picture ends on the bubble's edge, not in the middle of its room.
  @Environment(\.pad) private var pad
  /// A quiet edge, so a white screenshot does not run into the page.
  private var edge: some View { RoundedRectangle(cornerRadius: 14).strokeBorder(Color.primary.opacity(0.1), lineWidth: 1) }

  private func open(_ path: String, name: String) {
    Task {
      guard let src = URL(string: path, relativeTo: Server.base)?.absoluteURL,
        let (tmp, res) = try? await API.uploads.download(from: src),
        ((res as? HTTPURLResponse)?.statusCode ?? 0) == 200 else { return }
      let dir = FileManager.default.temporaryDirectory.appendingPathComponent("anhang-\(UUID().uuidString)")
      try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      let dest = dir.appendingPathComponent(name.isEmpty ? "Anhang" : name)
      guard (try? FileManager.default.moveItem(at: tmp, to: dest)) != nil else { return }
      preview = dest
    }
  }

  var body: some View {
    HStack {
      Spacer(minLength: T.bubbleRoom)
      VStack(alignment: .trailing, spacing: T.s15) {
        // His own picture stays when the message is stored (Core/SentNow.swift); a tap then opens the stored one.
        ForEach(Array(line.local.enumerated()), id: \.offset) { i, d in
          if let img = UIImage(data: d) {
            Image(uiImage: img).resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius: 14)).overlay(edge).padProbe("me.image").frame(maxWidth: 220, maxHeight: 260, alignment: pad ? .trailing : .center)
              .contentShape(Rectangle())
              .onTapGesture { if line.images.indices.contains(i) { open(line.images[i], name: "Bild") } }
          }
        }
        ForEach(line.local.isEmpty ? line.images : [], id: \.self) { path in
          AsyncImage(url: URL(string: path, relativeTo: Server.base)) { img in
            img.resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius: 14)).overlay(edge).padProbe("me.image")
          } placeholder: { RoundedRectangle(cornerRadius: 14).fill(T.field).frame(width: 160, height: 120) }
          .frame(maxWidth: 220, maxHeight: 260, alignment: pad ? .trailing : .center)
          .contentShape(Rectangle())
          .onTapGesture { open(path, name: URL(string: path)?.lastPathComponent ?? "Bild") }
        }
        ForEach(line.files, id: \.self) { f in
          HStack(spacing: T.gapIcon) {
            Image(systemName: "doc").font(.system(size: 12))
            Text(f.name).lineLimit(1).truncationMode(.middle)
            if let s = f.sizeLabel { Text(s).foregroundStyle(T.ink3).monospacedDigit() }
          }
          .font(T.meta).foregroundStyle(T.ink)
          .padding(.horizontal, T.padRowX).padding(.vertical, T.padRowY)
          .background(T.field, in: RoundedRectangle(cornerRadius: 12))
          .contentShape(Rectangle())
          .onTapGesture { if let u = f.url { open(u, name: f.name) } }
        }
        if !line.text.isEmpty { MeText(text: line.text).padProbe("me.text") }
      }
    }
    .docPreview($preview)
  }
}

/// The text part of Alex's bubble (also used by T3 sessions): Buzz blue, links white and underlined.
struct MeText: View {
  let text: String
  var body: some View {
    MineBubble {
      Text(linkified(text)).font(T.body).foregroundStyle(.white).tint(.white).textSelection(.enabled)
    }
  }
}

/// Jeff's (or T3's) turn: the face bottom-left, the name above the bubble, the bubble like a person's in Buzz.
/// With no content yet it shows "Läuft" inside the bubble.
struct AgentCard<Content: View>: View {
  let who: String
  var working = false
  /// The name above the bubble; off in a 1:1 chat with Jeff or T3 (only where several speak).
  var named = true
  @ViewBuilder var content: () -> Content
  var body: some View {
    HStack(alignment: .bottom, spacing: T.gap) {
      AgentFace(who: who)
      VStack(alignment: .leading, spacing: T.gapDense) {
        if named {
          HStack(spacing: T.gapIcon) {
            Text(who)
            if working && Content.self != EmptyView.self { Spinner(size: 9) }
          }
          .font(T.meta).foregroundStyle(T.ink2).padding(.leading, T.inset)
        }
        OtherBubble {
          if Content.self == EmptyView.self { Spinner(label: "Läuft") } else { content() }
        }
      }
      Spacer(minLength: T.s3)
    }
    // The whole column: a lazy stack sizes to its widest row and centres it, so a card must not move sideways
    // when a widget in it grows.
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// A question or approval from a session, as a blue card (DESIGN.md: blue = Braucht dich).
struct WaitingCard: View {
  @Environment(Store.self) private var store
  let session: Session
  var body: some View {
    VStack(alignment: .leading, spacing: T.s3) {
      Text(session.isApproval ? "Freigabe" : "Frage").font(T.rowTitle).foregroundStyle(T.blue)
      if let p = session.preview { Text(p).font(T.body).foregroundStyle(T.ink) }
      if session.isApproval && !session.isT3 {
        HStack {
          Button("Erlauben") { Task { try? await store.decide(session, allow: true) } }.buttonStyle(PillButtonStyle())
          Button("Ablehnen") { Task { try? await store.decide(session, allow: false) } }.buttonStyle(PillButtonStyle(primary: false))
        }
      } else if session.isApproval {
        Text("Diese Freigabe entscheidest du noch am Mac.").font(T.meta).foregroundStyle(T.ink2)
      }
    }
    .padding(T.padCard)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(T.bluebg, in: RoundedRectangle(cornerRadius: T.bubbleRadius, style: .continuous))
  }
}

extension Notification.Name {
  static let jeffAsk = Notification.Name("jeffAsk")
  /// A side question's answer for its session's composer (object: [session id, quote]).
  static let jeffBtwTake = Notification.Name("jeffBtwTake")
}

/// Debug builds only: `defaults write dev.mosesgdev.jeff JeffMockShell -bool YES` adds an answer with a bash, a json
/// and a ts block to every session's transcript, to check "Ausführen" (only on the bash block) and its sheet.
enum ShellMock {
  static let text = "So prüfst du es:\n\n```bash\necho hallo && pwd\n```\n\n```json\n{ \"ok\": true }\n```\n\n```ts\nconst x = 1;\n```"
  static var on: Bool {
    #if DEBUG
    UserDefaults.standard.bool(forKey: "JeffMockShell")
    #else
    false
    #endif
  }
  static var lines: [ChatLine] { on ? [ChatLine(id: "mock-shell", role: .jeff, text: text)] : [] }
}
