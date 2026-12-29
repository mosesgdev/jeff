// The start page (DESIGN.md §12 "Startseite"; Alex, 29 Dec): a greeting, at most one block with what counts right now, one
// line each for "Heute" and "Sessions", and at the foot Jeff's field. Everything else is one tap further. The same page is
// the iPhone's first tab and the iPad's tab "Jeff".
import SwiftUI

/// The iPhone's (and a narrow iPad window's) start page in the app frame.
struct StartPage: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  var body: some View {
    StartContent { nav.side = true }
      .refreshable { await store.refresh(); await store.tag.load() }
      .rootFrame { RootHeader(title: "") { StartGhost() } } foot: { StartField(asks: true) }
  }
}

/// The Wegwerf-Chat's ghost, top right.
struct StartGhost: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  var body: some View {
    GhostButton(on: nav.start.ghost, open: store.openGhost) { nav.start.ghost.toggle() } show: { s in
      nav.start.hand(to: s.id)
      nav.open(s.id)
    }
  }
}

struct StartContent: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  @Environment(\.accessibilityReduceMotion) private var still
  /// "Sessions": the Seitenleiste, on a wide iPad every open session.
  let sessions: () -> Void
  @State private var today = false
  @State private var telling = false
  /// The rest of the page's height, so an empty day stands in its middle.
  @State private var room: CGFloat = 0

  var body: some View {
    let now = store.clock, tag = store.tag
    let list = SideList(store.sessions, areas: store.config?.areas ?? [], now: now)
    let events = tag.events ?? [], open = tag.open, evening = tag.evening(now)
    let waits = StartNeed.first(store)
    let block = Tag.block(need: waits?.session.id, more: waits?.more ?? 0, events: events, open: open, now: now, evening: evening)
    let loaded = store.sessionsLoaded && tag.zusagen != nil && tag.events != nil
    let quiet = loaded && block == nil && open.isEmpty && !events.contains { $0.e > now } && list.running == 0 && list.fresh == 0 && store.count == 0
    ScrollView {
      Group {
        if quiet {
          VStack(spacing: T.gap) {
            greeting(now).multilineTextAlignment(.center)
            Text("Heute steht nichts an, und auf dich wartet nichts.").font(.body).foregroundStyle(T.ink2)
              .multilineTextAlignment(.center).frame(maxWidth: 230)
          }
          .padding(.horizontal, T.pad)
          .frame(maxWidth: .infinity, minHeight: room)
        } else {
          VStack(alignment: .leading, spacing: 0) {
            greeting(now).padding(.horizontal, T.inset).padding(.top, T.s3).padding(.bottom, T.s6)
            if let e = store.error { Text(e).font(T.meta).foregroundStyle(T.red).padding(.horizontal, T.inset).padding(.bottom, T.s3) }
            if let block { card(block, now: now, events: events, open: open).padding(.bottom, T.s3).transition(.opacity) }
            let r = Tag.row(open: open, events: events, now: now)
            StartLine(name: "Heute", value: tag.zusagen == nil && tag.events == nil ? "" : r.text, late: r.late) { today = true }
            Rectangle().fill(T.hair).frame(height: 1).padding(.horizontal, T.inset)
            StartLine(name: "Sessions", value: store.sessionsLoaded || !store.sessions.isEmpty ? list.line : store.online ? "Lädt …" : "Verbinde …", action: sessions)
          }
          .padding(.horizontal, T.pad).padding(.bottom, T.s6)
          .readingWidth(0)
        }
      }
      .animation(still ? nil : .easeOut(duration: 0.2), value: block)
    }
    .scrollDismissesKeyboard(.interactively)
    .scrollBounceBehavior(.basedOnSize)
    // A tap beside the field puts the keyboard away.
    .background { Color.clear.contentShape(Rectangle()).onTapGesture { Keyboard.dismiss() } }
    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { room = $0 }
    .sheet(isPresented: $today) { TagSheet(tell: { today = false; Task { try? await Task.sleep(for: .milliseconds(450)); telling = true } }) }
    .sheet(isPresented: $telling) { EveningSheet() }
    // The day turns while the app is open.
    .onChange(of: Tag.key(now)) { Task { await tag.load() } }
    #if DEBUG
    .onReceive(NotificationCenter.default.publisher(for: .jeffStartSheet)) { n in
      if n.object as? String == "heute" { today = true } else if n.object as? String == "abend" { telling = true }
    }
    #endif
  }

  private func greeting(_ now: Double) -> some View {
    Text(Tag.greeting(now, store.config?.user.name ?? "")).font(.title.bold()).foregroundStyle(T.ink)
      .fixedSize(horizontal: false, vertical: true)
      .accessibilityAddTraits(.isHeader)
  }

  // MARK: The one block

  @ViewBuilder private func card(_ b: Tag.Block, now: Double, events: [TagEvent], open: [Zusage]) -> some View {
    switch b {
    case .need(let id, let more):
      if let s = store.index[id] { NeedCard(session: s, more: more) }
    case .event(let e, let live):
      let brief = store.tag.zusagen?.brief.flatMap { $0.meeting.title == e.title && abs($0.meeting.start - e.s) < 60_000 ? $0 : nil }
      Button { today = true } label: {
        StartCard(label: Tag.eventLabel(e, live: live, now: now), color: live ? T.red : T.ink2, title: e.title,
                  text: live || brief == nil ? Tag.eventLine(e, events: events) : brief!.count == 1 ? "1 offener Punkt mit \(brief!.with)" : "\(brief!.count) offene Punkte mit \(brief!.with)") { EmptyView() }
      }
      .buttonStyle(CardPress())
    case .evening:
      StartCard(label: "Zum Feierabend", color: T.ink2, title: "Wie war dein Tag?", text: "In 60 Sekunden erzählt, Jeff sortiert danach.") {
        CardButtons {
          OutButton(label: "Erzählen", icon: "mic") { telling = true }
        } trail: {
          PlainButton(label: "Heute nicht") { withAnimation(still ? nil : .easeOut(duration: 0.2)) { store.tag.skipEvening(store.clock) } }
        }
      }
    case .zusage(let id):
      if let z = open.first(where: { $0.id == id }) {
        Button { today = true } label: {
          StartCard(label: z.overdue ? "Überfällig" : "Heute zugesagt", color: z.overdue ? T.stNeed : T.ink2, dot: z.overdue, title: z.text,
                    text: [z.overdue ? Tag.due(z) : nil, z.to.isEmpty ? nil : "an \(Tag.firstNames(z.to))"].compactMap { $0 }.joined(separator: " · ")) { EmptyView() }
        }
        .buttonStyle(CardPress())
      }
    }
  }
}

/// The session that waits for Alex longest, and how much else the Eingang holds.
@MainActor enum StartNeed {
  static func first(_ store: Store) -> (session: Session, more: Int)? {
    let items = store.eingang
    let ss = items.compactMap { it -> Session? in
      guard case .session(let id) = it.open, let s = store.index[id], s.needsYou else { return nil }
      return s
    }
    guard let s = ss.min(by: { ($0.stateAt ?? $0.updatedAt) < ($1.stateAt ?? $1.updatedAt) }) else { return nil }
    return (s, items.count - 1)
  }
  /// What the card offers as buttons: a question's own answers when they are few and short.
  nonisolated static func answers(_ s: Session) -> [SessionAsk.Option] {
    guard !s.isT3, !s.isApproval, let a = s.ask, a.groups == nil, (1...3).contains(a.options.count), a.options.allSatisfy({ $0.label.count <= 18 }) else { return [] }
    return a.options
  }
}

private struct NeedCard: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  let session: Session
  let more: Int
  @State private var busy = false
  @State private var error: String?
  var body: some View {
    let answers = StartNeed.answers(session)
    let text = (session.ask?.question ?? session.preview ?? "Die Session wartet auf dich.").trimmingCharacters(in: .whitespacesAndNewlines)
    StartCard(label: session.state == .failed ? "Hängt fest" : "Braucht dich", color: session.state == .failed ? T.stFail : T.stNeed, dot: true, title: session.title, text: text) {
      CardButtons {
        ForEach(answers, id: \.label) { o in OutButton(label: o.label) { reply(o) } }
        // An approval is read before it is given: never a blind "Erlauben" here.
        if answers.isEmpty { OutButton(label: session.isApproval || session.state == .failed ? "Ansehen" : "Antworten") { nav.open(session.id) } }
      } trail: {
        if more > 0 { PlainButton(label: more == 1 ? "1 weiteres" : "\(more) weitere") { nav.tapTab(1) }.accessibilityHint("Öffnet den Eingang") }
      }
      if let error { Text(error).font(T.meta).foregroundStyle(T.red).padding(.top, T.s2) }
    }
    .disabled(busy)
    .contentShape(RoundedRectangle(cornerRadius: T.startCard, style: .continuous))
    .onTapGesture { nav.open(session.id) }
    .accessibilityAction(named: "Session öffnen") { nav.open(session.id) }
    .id(session.id)
  }
  private func reply(_ o: SessionAsk.Option) {
    busy = true; error = nil
    Task {
      do { try await store.send(session, o.reply ?? o.label) } catch { self.error = error.localizedDescription }
      busy = false
    }
  }
}

/// The one card: what it is, its title, a line, maybe buttons.
struct StartCard<Foot: View>: View {
  let label: String
  let color: Color
  var dot = false
  let title: String
  let text: String
  @ViewBuilder var foot: () -> Foot
  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      VStack(alignment: .leading, spacing: T.gapDense) {
        HStack(spacing: T.gapIcon) {
          if dot { Circle().fill(color).frame(width: 8, height: 8).accessibilityHidden(true) }
          Text(label).font(T.ui).foregroundStyle(color).monospacedDigit()
        }
        Text(title).font(.title3.weight(.semibold)).foregroundStyle(T.ink).lineLimit(3)
        if !text.isEmpty { Text(text).font(T.ui).foregroundStyle(T.ink2).lineLimit(3).monospacedDigit() }
      }
      .multilineTextAlignment(.leading)
      .accessibilityElement(children: .combine)
      foot()
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(T.s4)
    .background(T.surface, in: RoundedRectangle(cornerRadius: T.startCard, style: .continuous))
  }
}

/// The card's buttons in one line, the quiet one at its end; under each other when the type is too big for that.
private struct CardButtons<L: View, R: View>: View {
  @ViewBuilder var lead: () -> L
  @ViewBuilder var trail: () -> R
  var body: some View {
    ViewThatFits(in: .horizontal) {
      HStack(spacing: T.gap) { lead(); Spacer(minLength: T.gap); trail() }
      VStack(alignment: .leading, spacing: T.gap) { HStack(spacing: T.gap) { lead() }; trail() }
      VStack(alignment: .leading, spacing: T.gap) { lead(); trail() }
    }
    .padding(.top, T.s4)
  }
}

/// A light button with a hairline on a card.
struct OutButton: View {
  let label: String
  var icon: String? = nil
  var fill = T.out
  let action: () -> Void
  var body: some View {
    Button(action: action) {
      HStack(spacing: T.gap) {
        if let icon { Image(systemName: icon).font(.system(size: 16)).contentTransition(.symbolEffect(.replace)).accessibilityHidden(true) }
        Text(label).font(.callout.weight(.medium)).lineLimit(1)
      }
      .foregroundStyle(T.ink)
      .padding(.leading, icon == nil ? T.s4 : T.s3).padding(.trailing, T.s4).frame(minHeight: T.round)
      .background(fill, in: RoundedRectangle(cornerRadius: T.outRadius, style: .continuous))
      .overlay { RoundedRectangle(cornerRadius: T.outRadius, style: .continuous).strokeBorder(T.ink.opacity(0.1), lineWidth: 1) }
      .contentShape(RoundedRectangle(cornerRadius: T.outRadius, style: .continuous))
    }
    .buttonStyle(ComposerPress())
  }
}

private struct PlainButton: View {
  let label: String
  let action: () -> Void
  var body: some View {
    Button(action: action) {
      Text(label).font(T.ui).foregroundStyle(T.ink2).monospacedDigit().lineLimit(1).frame(minHeight: T.round).contentShape(Rectangle())
    }
    .buttonStyle(ComposerPress())
  }
}

private struct CardPress: ButtonStyle {
  @Environment(\.accessibilityReduceMotion) private var still
  func makeBody(configuration c: Configuration) -> some View {
    c.label.opacity(c.isPressed ? 0.75 : 1).scaleEffect(c.isPressed && !still ? 0.98 : 1).animation(.easeOut(duration: 0.15), value: c.isPressed)
  }
}

/// "Heute" and "Sessions": the name, what is up, a chevron.
struct StartLine: View {
  let name: String
  let value: String
  var late = false
  let action: () -> Void
  var body: some View {
    Button(action: action) {
      HStack(spacing: T.gapBar) {
        ViewThatFits(in: .horizontal) {
          HStack(spacing: T.gapBar) { title; Spacer(minLength: 0); info }
          VStack(alignment: .leading, spacing: T.s05) { title; info }.frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, T.s2)
        }
        Image(systemName: "chevron.right").font(.system(size: 13, weight: .medium)).foregroundStyle(T.ink3).accessibilityHidden(true)
      }
      .padding(.horizontal, T.inset)
      .frame(minHeight: T.startRow).contentShape(Rectangle())
    }
    .buttonStyle(ComposerPress())
    .accessibilityLabel(name).accessibilityValue(value)
  }
  private var title: some View { Text(name).font(.body.weight(.medium)).foregroundStyle(T.ink).lineLimit(1) }
  private var info: some View { Text(value).font(.body).foregroundStyle(late ? T.stNeed : T.ink2).monospacedDigit().lineLimit(1) }
}

// MARK: - The field

/// Jeff's field over the navigation: what Alex writes here becomes a session of its own. `asks`: over it Jeff's question
/// where a session belongs.
struct StartField: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  @Environment(GPTLive.self) private var live
  @Environment(\.accessibilityReduceMotion) private var still
  @Environment(\.tabShown) private var tabShown
  var asks = false
  @State private var picking = false
  @FocusState private var typing: Bool

  /// The newest session Jeff could not place.
  static func question(_ store: Store) -> Session? {
    let areas = store.config?.areas ?? []
    return store.sessions.filter { $0.ghost != true && $0.autoHidden != true && !AreaAskRow.options($0, areas: areas).isEmpty }.max { ($0.createdAt ?? $0.updatedAt) < ($1.createdAt ?? $1.updatedAt) }
  }

  var body: some View {
    @Bindable var start = nav.start
    let place = start.at(store), own = place == nav.home
    VStack(alignment: .leading, spacing: T.gap) {
      if asks, !typing, start.isEmpty, !start.ghost, let s = Self.question(store) {
        WhereCard(session: s).padding(.horizontal, T.padRowX).transition(.opacity.combined(with: .scale(scale: 0.98, anchor: .bottom))).id(s.id)
      }
      if let e = start.error { Text(e).font(T.meta).foregroundStyle(T.red).padding(.horizontal, T.pad + T.inset) }
      if start.ghost { GhostLine().padding(.bottom, -T.s2) }
      Composer(text: $start.text, place: StartDraft.key, placeholder: start.ghost || own && place == .auto || !own ? "Frag Jeff" : "Neue Session in \(name(place))",
               busy: start.pending != nil, focus: $typing, files: $start.files, commands: store.commands["default"], ghost: start.ghost,
               start: ComposerStart(at: name(place), pick: start.ghost ? nil : { picking = true },
                                    chip: own || start.ghost ? nil : .init(label: name(place), area: area(place)) { start.place = nav.home },
                                    talk: start.ghost ? nil : { typing = false; live.talk(start.target(store), store) })) { send() }
    }
    .animation(still ? nil : .snappy(duration: 0.22), value: start.ghost)
    .animation(still ? nil : .snappy(duration: 0.22), value: typing)
    .animation(still ? nil : .snappy(duration: 0.22), value: Self.question(store)?.id)
    .sheet(isPresented: $picking) { PlaceSheet(place: $start.place) }
    .task { await store.loadCommands() }
    .onChange(of: start.wants) {
      guard tabShown else { return }
      // After the page is back in front (a pushed screen or the Seitenleiste goes first).
      Task { try? await Task.sleep(for: .milliseconds(350)); typing = true }
    }
    #if DEBUG
    .onReceive(NotificationCenter.default.publisher(for: .jeffStartSheet)) { n in if n.object as? String == "wohin" { picking = true } }
    #endif
  }

  private func send() {
    typing = false
    Task {
      guard let s = await nav.start.send(store) else { return }
      nav.start.place = nav.home
      nav.started(s.id)
    }
  }
  private func area(_ p: StartDraft.Place) -> Area? { if case .area(let a, _) = p { store.area(a) } else { nil } }
  private func name(_ p: StartDraft.Place) -> String {
    switch p {
    case .auto: "Automatisch"
    case .loose: "Ohne Bereich"
    case .area(let a, let p): store.project(a, p)?.name ?? store.area(a)?.label ?? "Bereich"
    }
  }
}

/// "Wohin gehört „…“?": Jeff's suggestions for a session he could not place; one tap moves it.
private struct WhereCard: View {
  @Environment(Store.self) private var store
  let session: Session
  @State private var busy = false
  @State private var error: String?
  var body: some View {
    VStack(alignment: .leading, spacing: T.gapBar) {
      Text("Wohin gehört „\(session.title)“?").font(T.ui.weight(.semibold)).foregroundStyle(T.ink).lineLimit(3)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityAddTraits(.isHeader)
      FlowRow(spacing: T.gapIcon) {
        ForEach(AreaAskRow.options(session, areas: store.config?.areas ?? []), id: \.self) { o in
          let a = store.area(o.area)
          chip([a?.label, o.projectName].compactMap { $0 }.joined(separator: " · "), a) { try await store.move(session, o.area, o.project) }
        }
        chip("Ohne Bereich", nil) { try await store.move(session, nil) }
      }
      if let error { Text(error).font(T.meta).foregroundStyle(T.red) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(T.s3)
    .background { RoundedRectangle(cornerRadius: T.startCard, style: .continuous).fill(T.bluebg).shadow(color: .black.opacity(0.08), radius: 12, y: 3) }
    .overlay { RoundedRectangle(cornerRadius: T.startCard, style: .continuous).strokeBorder(T.blue.opacity(0.45), lineWidth: 1) }
    .disabled(busy)
  }
  private func chip(_ label: String, _ area: Area?, _ f: @escaping () async throws -> Void) -> some View {
    Button {
      busy = true; error = nil
      Task {
        do { try await f() } catch { self.error = error.localizedDescription }
        busy = false
      }
    } label: {
      HStack(spacing: T.gapIcon) {
        if let area { AreaTile(area: area, size: 18) }
        Text(label).font(T.ui.weight(.medium)).foregroundStyle(T.ink).lineLimit(1)
      }
      .padding(.horizontal, T.s2).frame(minHeight: T.round)
      .background(T.out, in: RoundedRectangle(cornerRadius: T.cardRadius, style: .continuous))
      .overlay { RoundedRectangle(cornerRadius: T.cardRadius, style: .continuous).strokeBorder(T.ink.opacity(0.1), lineWidth: 1) }
      .contentShape(Rectangle())
    }
    .buttonStyle(ComposerPress())
  }
}

/// Sent, the session on its way: Alex's message and the working line, as the session will show them.
struct SendingPage: View {
  @Environment(AppNav.self) private var nav
  @Environment(\.pad) private var pad
  /// It stays while the session that takes its place slides in.
  @State private var line: ChatLine?
  var body: some View {
    Transcript(lines: (nav.start.pending ?? line).map { [$0] } ?? [], working: true, runnable: false) { EmptyView() }
      .chatFoot { PillStrip(input: PillInput(turn: true)) }
      .chatHead { ChatHeader(title: "Neue Session", subtitle: nil, avatar: nil) { EmptyView() } }
      .buzzChat()
      .onAppear { line = nav.start.pending }
  }
}

#if DEBUG
extension Notification.Name {
  /// Screenshots: "heute", "abend" or "wohin" opens that sheet (nothing is sent).
  static let jeffStartSheet = Notification.Name("jeffStartSheet")
}
#endif
