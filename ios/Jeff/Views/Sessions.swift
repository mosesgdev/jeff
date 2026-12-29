// Starting a session in a Bereich (composer with the project pick) and one session with its transcript.
// The Bereich itself is Views/Bereich.swift.
// Sessions are private: nothing here posts to Buzz.
import PhotosUI
import SwiftUI

/// "Neue Session in <Bereich>": the composer that starts a session there (below a pushed Bereich, or on the
/// plus's "Neue Session" screen), with the project pick above it once the Bereich has a vault folder or projects.
struct NewSessionComposer: View {
  @Environment(Store.self) private var store
  @Environment(\.pad) private var pad
  let areaId: String
  var autofocus = false
  var started: () -> Void = {}
  var failed: (String?) -> Void = { _ in }
  /// Called with the new session's id (to open it).
  var opened: ((String) -> Void)? = nil
  /// The project the pick starts on (the project the Bereich is narrowed to).
  var project: String? = nil
  /// The ghost is on: the start is a Wegwerf-Chat without Bereich and project (Ghost.swift).
  var ghost = false
  /// The words in the field, for the screen (the ghost takes them to the open Wegwerf-Chat).
  var typed: (String, [Upload]) -> Void = { _, _ in }
  /// While the start is on its way: Alex's message (nil again when it failed), so the screen shows it at once.
  var sending: ((ChatLine?) -> Void)? = nil
  @State private var text = ""
  @State private var files: [Upload] = []
  @State private var busy = false
  @State private var pick: String?
  /// Alex chose the project himself: "Automatisch" no longer replaces it when the projects load.
  @State private var touched = false
  @FocusState private var typing: Bool
  /// "Automatisch" (Alex, 22 Dec; web lib/autoProject.ts): the server's small model picks the project.
  static let auto = "@auto"
  private var place: String { "neu:\(areaId)/\(project ?? "")" }
  private var hasOpen: Bool { store.projects[areaId]?.projects.contains { $0.closed == nil } ?? false }

  init(areaId: String, project: String? = nil, autofocus: Bool = false, started: @escaping () -> Void = {}, failed: @escaping (String?) -> Void = { _ in }, opened: ((String) -> Void)? = nil, ghost: Bool = false, typed: @escaping (String, [Upload]) -> Void = { _, _ in }, sending: ((ChatLine?) -> Void)? = nil) {
    self.ghost = ghost; self.typed = typed
    self.areaId = areaId; self.project = project; self.autofocus = autofocus; self.started = started; self.failed = failed; self.opened = opened; self.sending = sending
    _pick = State(initialValue: project)
  }
  init(areaId: String, project: String? = nil, failed: @escaping (String?) -> Void) { self.init(areaId: areaId, project: project, autofocus: false, started: {}, failed: failed) }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if ghost { GhostLine() }
      else { ProjectPick(areaId: areaId, value: Binding(get: { pick }, set: { pick = $0; touched = true }), auto: hasOpen, failed: failed)
        .padding(.horizontal, pad ? T.padRowX : T.composerSide + T.inset).padding(.bottom, T.s15) }
      Composer(text: $text, place: place, placeholder: ghost ? "Frag Jeff" : opened != nil ? "Aufgabe beschreiben" : "Neue Session in \((pick == Self.auto ? nil : store.project(areaId, pick)?.name) ?? store.area(areaId)?.label ?? "diesem Bereich")", busy: busy, focus: $typing, files: $files, commands: store.commands["default"], ghost: ghost) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let f = files
        busy = true; failed(nil)
        let command = f.isEmpty && Slash.isCommand(t)
        let p = ChatLine.pending(t, f), at = Date().timeIntervalSince1970 * 1000
        // Shown at once (the screen's transcript); on failure the words and files come back into the composer.
        if let sending, !command { sending(p); text = ""; files = [] }
        Task {
          do {
            var body: [String: any Sendable] = ["area": areaId, "title": Chat.title(t, f), "prompt": t, "files": f.map(\.json), "voice": Spoken.most(of: t)]
            if ghost { body["area"] = NSNull(); body["ghost"] = true } else if let pick { body["project"] = pick }
            let data = try await API.post("/api/sessions/start", body)
            let made = try JSONDecoder().decode(Session.self, from: data)
            // Opened next: Alex's message and the working line at once, never an empty transcript.
            if !command { store.started(made.id, p, at: at) }
            store.upsert(made)
            Dictation.shared.move(from: place, to: made.id)
            text = ""; files = []
            started()
            opened?(made.id)
          } catch {
            if sending != nil, !command { sending?(nil); text = t; files = f }
            failed(error.localizedDescription)
          }
          busy = false
        }
      }
    }
    .onChange(of: text) { typed(text, files) }
    .onChange(of: files) { typed(text, files) }
    .task { await store.loadProjects(areaId) }
    .task { await store.loadCommands() }
    .task { if autofocus { try? await Task.sleep(for: .milliseconds(300)); typing = true } }
    .onChange(of: project) { pick = project ?? (hasOpen ? Self.auto : nil); touched = false }
    // In the Bereich: "Automatisch" once it has an open project, unless Alex chose.
    .onChange(of: hasOpen, initial: true) { if !touched, project == nil { pick = hasOpen ? Self.auto : nil } }
  }
}

/// The project of the next session, a quiet capsule above the composer: the open projects, "Ohne Projekt" and,
/// once the Bereich has a vault folder, "Neues Projekt" (also with 0 projects). Hidden without either.
struct ProjectPick: View {
  @Environment(Store.self) private var store
  let areaId: String
  @Binding var value: String?
  /// "Automatisch" on offer (the Bereich has an open project).
  var auto = false
  var failed: (String?) -> Void = { _ in }
  @State private var adding = false
  @State private var name = ""
  var body: some View {
    if let pj = store.projects[areaId], pj.vault != nil || !pj.projects.isEmpty {
      let isAuto = auto && value == NewSessionComposer.auto
      let cur = isAuto ? nil : store.project(areaId, value)
      let label = isAuto ? "Automatisch" : cur?.name ?? "Ohne Projekt"
      Menu {
        let ps = pj.pickable(value)
        if auto {
          Section {
            Button { value = NewSessionComposer.auto } label: {
              if isAuto { Label("Automatisch", systemImage: "checkmark") } else { Label("Automatisch", systemImage: "sparkles") }
            }
          } footer: { Text("Jeff ordnet die Session nach der ersten Nachricht einem Projekt zu.") }
        }
        Section("Projekt") {
          ForEach(ps) { p in
            Button { value = p.id } label: {
              if value == p.id { Label(p.closed != nil ? "\(p.name) · abgeschlossen" : p.name, systemImage: "checkmark") } else { Text(p.closed != nil ? "\(p.name) · abgeschlossen" : p.name) }
            }
          }
          Button { value = nil } label: { if value == nil { Label("Ohne Projekt", systemImage: "checkmark") } else { Text("Ohne Projekt") } }
        }
        if pj.vault != nil {
          Section { Button { name = ""; adding = true } label: { Label("Neues Projekt", systemImage: "plus") } }
        }
      } label: {
        HStack(spacing: T.gapIcon) {
          Image(systemName: isAuto ? "sparkles" : "folder").font(.system(size: 12, weight: .semibold))
          Text(label).lineLimit(1)
          Image(systemName: "chevron.up.chevron.down").font(.system(size: 9, weight: .semibold))
        }
        .font(.footnote.weight(.medium))
        .foregroundStyle(T.ink)
        .padding(.horizontal, T.padCtl).frame(height: 30)
        .background(T.surface, in: Capsule())
        .overlay(Capsule().stroke(T.ink.opacity(0.08), lineWidth: 1))
      }
      .accessibilityLabel("Projekt der neuen Session: \(label)")
      .alert("Neues Projekt", isPresented: $adding) {
        TextField("Name des Projekts", text: $name)
        Button("Abbrechen", role: .cancel) {}
        Button("Anlegen") {
          let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
          guard !n.isEmpty else { return }
          Task {
            do { value = try await store.createProject(areaId, n).id } catch { failed(error.localizedDescription) }
          }
        }
      } message: {
        if let v = pj.vault { Text("Legt den Ordner \(v)/… mit einer context.md an.") }
      }
    }
  }
}

/// The plus in a Bereich: a chat screen like Jeff's (the Bereich in the head, the composer at the foot with the
/// keyboard up); sending starts the session there and opens it in place of this screen.
struct NewSessionView: View {
  @Environment(Store.self) private var store
  @Environment(AppNav.self) private var nav
  let areaId: String
  /// The keyboard comes up at once (not on the iPad's first, empty page).
  var focus = true
  let opened: (String) -> Void
  @State private var error: String?
  /// Sent, the session not open yet: Alex's message and the pill, as the session will show them.
  @State private var pending: ChatLine?
  @State private var ghosted = false
  @State private var typed: (text: String, files: [Upload]) = ("", [])
  @Environment(\.pad) private var pad
  @ViewBuilder private func hint(_ ask: String) -> some View {
    Text(ask).font(T.title()).foregroundStyle(T.ink)
      .multilineTextAlignment(.center)
    if !ghosted { Text("Jeff startet dafür eine neue Session.").font(T.ui).foregroundStyle(T.ink2) }
    if let error { Text(error).font(T.meta).foregroundStyle(T.red) }
  }
  var body: some View {
    let area = store.area(areaId)
    // The plus inside a project: the session starts there.
    let project = nav.area == areaId ? nav.project : nil
    Group {
      if let pending {
        Transcript(lines: [pending], working: true, runnable: false) { EmptyView() }
      } else {
        let ask = ghosted ? "Was kann ich für dich tun?" : "Was soll in \(store.project(areaId, project)?.name ?? area?.label ?? "diesem Bereich") passieren?"
        if pad {
          // Over the keyboard an iPad on its side has little height: then only the question, so the field stays in view.
          ViewThatFits(in: .vertical) {
            VStack(spacing: T.gap) { JeffFace(size: 56); hint(ask) }
            Text(error ?? ask).font(.headline).foregroundStyle(error == nil ? T.ink : T.red).lineLimit(1)
            Color.clear
          }
          .multilineTextAlignment(.center).padding(.horizontal, T.s8)
          .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
          VStack(spacing: T.gap) {
            Spacer()
            hint(ask)
            Spacer()
          }
          .padding(.horizontal, T.s8)
          .frame(maxWidth: .infinity)
        }
      }
    }
    .chatFoot {
      PillStrip(input: PillInput(turn: pending != nil))
      NewSessionComposer(areaId: areaId, project: project, autofocus: focus, started: {}, failed: { error = $0 }, opened: opened, ghost: ghosted, typed: { typed = ($0, $1) }, sending: { pending = $0 })
    }
    .chatHead {
      ChatHeader(title: "Neue Session", subtitle: ghosted ? "ohne Bereich" : area?.label,
                 avatar: area.map { a in AnyView(GlyphAvatar(letter: String(a.label.prefix(1)), color: areaColor(a, in: store.config?.areas ?? []))) }) {
        if pending == nil {
          GhostButton(on: ghosted, open: store.openGhost) { ghosted.toggle() } show: { s in
            if !typed.text.isEmpty || !typed.files.isEmpty { GhostCarry.held = (s.id, typed.text, typed.files) }
            opened(s.id)
          }
        }
      }
    }
    .buzzChat()
  }
}

/// One session as an overview row, the same from every way in (Bereich, project, Unter-Sessions, a meeting): who works
/// in it (Jeff or T3) in the icon column and nowhere else, the title (semibold while it waits or works), one quiet line
/// below in one pattern, the state as icon + word at the end. The line (DESIGN.md §12 "Unterzeilen"): [Bereich ·] time
/// [· last answer]; the time always, so a parent and its Unter-Sessions read alike.
struct SessionRow: View {
  @Environment(Store.self) private var store
  let session: Session
  var showArea = false
  /// The project chip (off where the list already is the project).
  var showProject = true
  var body: some View {
    let project = showProject ? store.project(session.area, session.project)?.name : nil
    let place = showArea ? (store.area(session.area)?.label ?? "Jeff") : nil
    let named = HomeStatus.btwTitle(session)
    // The same word as on Home: a running or waiting Unter-Session counts for its parent (HomeStatus.rowKind).
    let kind = store.index.rowKind(session, now: store.clock)
    let strong = kind.rank <= 1
    PlainRow(title: named.title, subtitle: Self.line(session, place: place), strong: strong, tag: project, badge: named.btw ? "btw" : nil, call: session.call == true) {
      RunnerMark(t3: session.isT3)
    } trailing: {
      HStack(spacing: T.gap) { ServerTag(session: session); StatusLabel(session: session, kind: kind == HomeStatus.own(session, now: store.clock) ? nil : kind) }
    }
  }

  /// "[Bereich · ]14:07[ · last answer]".
  static func line(_ s: Session, place: String? = nil) -> String {
    let time = shortTime(Date(timeIntervalSince1970: HomeStatus.activeOf(s) / 1000))
    let preview = s.preview.flatMap { $0.isEmpty ? nil : oneLine($0, 120) }
    return [place, time, preview].compactMap { $0 }.joined(separator: " · ")
  }
}

struct SessionView: View {
  @Environment(Store.self) private var store
  let id: String
  /// A side question to show at once in its sheet (its row under this session was tapped).
  var openBtw: String? = nil
  @State private var btw = BtwHost()
  @State private var text = ""
  @State private var files: [Upload] = []
  @State private var busy = false
  @State private var error: String?
  @State private var history = History()
  @FocusState private var typing: Bool

  @State private var actions = false
  /// The Unter-Sessions sheet (UnterSessions.swift), only on a tap; "Ganz öffnen" pushes that session.
  @State private var unter = false
  @State private var openKid: String?
  /// The coordinator or the project's page, over this session: back leads here again (Wege.swift).
  @State private var toProject: ProjectPlace?
  /// Not in the list: looked again (SessionView's fallback).
  @State private var looked = false
  @State private var adding = false
  @State private var newName = ""
  /// Which of the two chats this screen shows, decided when it opens: a Bereich that Jeff or Alex sets meanwhile never
  /// swaps the chat under the words being typed.
  private struct Kept { let id: String; let jeff: Bool }
  @State private var jeffs: Kept?
  private func asJeff(_ s: Session) -> Bool { if let jeffs, jeffs.id == s.id { return jeffs.jeff }; return s.area == nil && !s.isT3 }

  var body: some View {
    // One rule for every way in: a Jeff session without a Bereich is Jeff's chat (live Jeff in the head, the
    // working line, "Nachricht an Jeff"), never a second look.
    if let s = store.sessions.first(where: { $0.id == id }), s.isSide, let p = s.parent, store.sessions.contains(where: { $0.id == p }) {
      // A side question is never a screen of its own: its session, with the side question in the sheet.
      SessionView(id: p, openBtw: s.id)
    } else if let s = store.sessions.first(where: { $0.id == id }), asJeff(s) {
      JeffChatView(open: s.id)
        .onAppear { jeffs = Kept(id: s.id, jeff: true) }
        .btwSheet(btw, parent: s) { _ in }
        .onAppear { if let openBtw { btw.open = openBtw } }
        .onAppear { PushRouter.shared.opened(s.id); Push.presence(need: store.count) }
        .onDisappear { if PushRouter.shared.closed(s.id) { Push.presence(need: store.count) } }
    } else if let s = store.sessions.first(where: { $0.id == id }) {
      let place = ProjectPlace.of(s, store)
      let arts = store.sessionArtifacts[s.id]?.count ?? 0
      content(s)
        .onAppear { jeffs = Kept(id: s.id, jeff: false) }
        .chatHead {
          // The pill leads to the coordinator or the project; only a Bereich that Jeff chose: to its choice.
          ChatHeader(title: s.title, subtitle: subtitle(s), avatar: AnyView(face(s)), status: AnyView(StatusLabel(session: s, quiet: true)), session: s,
                     onPill: place.map { p in { toProject = p } } ?? (s.placedByJeff ? { actions = true } : nil), pillHint: place?.label(store) ?? "Zuordnung ändern") {
            HStack(spacing: T.gap) {
              let kids = s.kids(in: store.sessions)
              if !kids.isEmpty || arts > 0 { UnterButton(kids: kids, artifacts: arts) { unter = true } }
              RoundButton(icon: "ellipsis", label: "Mehr") { actions = true }
            }
          }
        }
        .sheet(isPresented: $unter) {
          UnterSheet(parentId: s.id) { k in
            if k.isSide { Task { try? await Task.sleep(for: .milliseconds(350)); btw.open = k.id } } else { openKid = k.id }
          }
          .leavesForLinks()
        }
        .navigationDestination(item: $openKid) { SessionView(id: $0) }
        .navigationDestination(item: $toProject) { ProjectPlaceView(place: $0) }
        .task(id: s.stateAt) { await store.loadSessionArtifacts(s.id) }
        .buzzChat()
        .sheet(isPresented: $actions) {
          // The way there first, then the choice of project and Bereich ("automatisch" is changed here too).
          let way = place.map { w in [SheetAction(icon: w.icon, label: w.label(store)) { toProject = w }] } ?? []
          let g = [(String?.none, way), ("Projekt", projectActions(s)), ("Bereich", SheetAction.areas(s, store) { f in run(f) })].filter { !$0.1.isEmpty }
          ActionSheet(title: s.harnessLabel, tiles: tiles(s), groups: g.map(\.1), groupTitles: g.map(\.0))
        }
        .task(id: s.area) { if let a = s.area { await store.loadProjects(a) } }
        .btwSheet(btw, parent: s) { q in NotificationCenter.default.post(name: .jeffBtwTake, object: [s.id, q]) }
        .onAppear { if let openBtw { btw.open = openBtw } }
        // Open: a new answer is no longer "neu" on Home (Core/HomeStatus.swift).
        .task(id: s.stateAt) { await store.seen(s) }
        // Read after 2 s with the answer's end in view; the Eingang card goes when Alex leaves (Core/ReadState.swift).
        .readTracking(s)
        // On screen: no notice about it while Alex reads it (here and on the Mac).
        .onAppear { PushRouter.shared.opened(s.id); Push.presence(need: store.count) }
        .onDisappear { if PushRouter.shared.closed(s.id) { Push.presence(need: store.count) } }
        .alert("Neues Projekt", isPresented: $adding) {
          TextField("Name des Projekts", text: $newName)
          Button("Abbrechen", role: .cancel) {}
          Button("Anlegen") {
            let n = newName.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !n.isEmpty, let a = s.area else { return }
            run { let p = try await store.createProject(a, n); try await store.setProject(s, p.id) }
          }
        } message: {
          if let v = s.area.flatMap({ store.projects[$0]?.vault }) { Text("Legt den Ordner \(v)/… mit einer context.md an und ordnet die Session zu.") }
        }
    } else {
      // A tapped notice can come before the list (cold start) or name a session newer than it (the app was in the
      // background): load once more before saying it is gone.
      VStack {
        if looked { Text("Diese Session gibt es nicht mehr.").font(T.ui).foregroundStyle(T.ink2) } else { ProgressView("Lädt …").font(T.ui) }
      }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .chatHead { ChatHeader(title: "Session") }
        .buzzChat()
        .task(id: store.sessionsLoaded) {
          guard store.sessionsLoaded, !looked else { return }
          await store.refresh()
          looked = true
        }
    }
  }

  /// The session's face in its head: T3's code mark, else the Bereich's tile, else Jeff.
  @ViewBuilder private func face(_ s: Session) -> some View {
    if s.isT3 { GlyphAvatar(image: "Logo-t3") }
    else if let a = store.area(s.area) { AreaTile(area: a, size: T.headerAvatar) }
    else { GlyphAvatar(jeff: true) }
  }

  /// "Bereich · Projekt" under the title.
  private func subtitle(_ s: Session) -> String {
    // Chosen by Jeff: quietly marked until Alex changes it (in the ••• sheet).
    store.place(s) ?? (s.isT3 ? "T3 Code" : "Jeff")
  }

  /// The session's project in the ••• sheet (as on the web's session menu): the open projects, "Ohne Projekt",
  /// "Neues Projekt …"; shown once the Bereich has a vault folder, also with 0 projects.
  private func projectActions(_ s: Session) -> [SheetAction] {
    guard let a = s.area, let pj = store.projects[a], pj.vault != nil || !pj.projects.isEmpty else { return [] }
    var out = SheetAction.projects(s, store) { f in run(f) }
    if pj.vault != nil {
      out.append(SheetAction(icon: "plus", label: "Neues Projekt …") {
        newName = ""
        // After the sheet is gone, so the alert has somewhere to show.
        Task { try? await Task.sleep(for: .milliseconds(450)); adding = true }
      })
    }
    return out
  }

  /// What the ••• sheet offers: only what a session already has (Anhalten, Als erledigt markieren / Wieder öffnen).
  /// Both come from the state the header shows (HomeStatus.own, as StatusLabel), so "Läuft" never sits beside
  /// Erledigt: a running session can only be stopped, a closed one reopened.
  private func tiles(_ s: Session) -> [SheetAction] {
    var out = SheetAction.lifecycle(s, store) { f in run(f) }
    out += SheetAction.unread(s, store) { f in run(f) }
    out += SheetAction.conversation(s, store)
    return out
  }

  @ViewBuilder private func content(_ s: Session) -> some View {
    if s.isT3 {
      T3SessionView(session: s, host: btw, open: { openKid = $0 })
    } else {
      // Working only for a real turn; batch workers after it stand on the pill as "Arbeitet im Hintergrund" (homeStatus.ts).
      Transcript(lines: store.shown(s.id, history.stored), working: busy || s.agentTurn, waiting: s.state == .waiting ? s : nil, error: error, sessionId: s.id) {
        VStack(alignment: .leading, spacing: T.gap) {
          if history.stored == nil, let p = s.preview, !p.isEmpty { MarkdownText(text: p) }
        }
      }
      .chatFoot {
        PillStrip(input: .hermes(s, store: store, busy: busy), openSession: { openKid = $0 })
        AreaAskRow(session: s)
        // One menu: Jeff's own /btw and /branch, then Hermes' commands of the session's profile.
        Composer(text: $text, place: s.id, placeholder: s.state == .waiting && !s.isApproval ? "Antworten" : "Nachricht an Jeff", busy: busy, focus: $typing, files: s.isT3 ? nil : $files, commands: SlashCommand.session + (store.commands[s.profile ?? "default"] ?? [])) {
          let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
          if btw.handle(t, parent: s, store: store) { text = ""; return }
          let f = files
          // A slash command: its answer comes back as a note in the transcript (or it starts a turn), so no bubble.
          if f.isEmpty && Slash.isCommand(t) {
            text = ""
            run {
              do { try await store.send(s, t) } catch { text = t; throw error }
              try? await history.read(store)
            }
            return
          }
          // Shown at once and until Hermes has it stored (Core/SentNow.swift); the server stages the files and hands
          // the message on meanwhile. On failure the bubble goes and the words and files come back into the composer.
          text = ""; files = []
          run {
            do { try await store.send(s, t, files: f) } catch { text = t; files = f; throw error }
          }
        }
      }
      // Read again on every state change and every full reload (reconnect, back in front).
      .task(id: "\(s.stateAt ?? 0)|\(store.reloads)") { if history.id != id { history.open(id) }; try? await history.read(store) }
      // Sent and not stored yet: read again until it is.
      .task(id: store.missing(id)?.line.id) { await history.follow(id, store) }
      .task { await store.loadCommands(s.profile ?? "default") }
      .onReceive(NotificationCenter.default.publisher(for: .jeffBtwTake)) { n in
        guard let a = n.object as? [String], a.count == 2, a[0] == s.id else { return }
        text = a[1] + text; typing = true
      }
      .onChange(of: btw.error) { if btw.open == nil, let e = btw.error { error = e } }
    }
  }

  private func run(_ f: @escaping () async throws -> Void) {
    busy = true; error = nil
    Task {
      do { try await f() } catch { self.error = error.localizedDescription }
      busy = false
    }
  }
}

/// One shape everywhere: a floating capsule, plus on the left, on the right the mic (dictation, always there) and beside
/// it the send arrow, or GPT Live's waveform while the field is empty in Jeff's own chat; grows to five lines and follows
/// the keyboard (DESIGN.md "iPhone"). While Alex dictates its row becomes the DictationBar, at the same height.
struct Composer: View {
  @Binding var text: String
  /// Where this composer writes to (a session id, "buzz:…", "mail:…"): a dictation only ever lands in the place it was
  /// spoken in (Core/Dictation.swift).
  let place: String
  let placeholder: String
  var busy = false
  var focus: FocusState<Bool>.Binding
  /// Pictures and files for the message; nil = this composer sends text only.
  var files: Binding<[Upload]>? = nil
  /// Slash commands (Jeff's /btw, /branch and Hermes' own): `/` at the start opens a menu above the field that
  /// filters while typing; a tap takes one. nil = no menu (Buzz, mail).
  var commands: [SlashCommand]? = nil
  /// The dashed edge of a Wegwerf-Chat (Ghost.swift).
  var ghost = false
  /// GPT Live: talk with Jeff (only where the conversation is Jeff's own).
  var live: (() -> Void)? = nil
  /// The start page's field: one line at rest, on focus or with words the text on top and its buttons below; its plus
  /// also offers the place, the commands and a voice chat (Views/Start.swift).
  var start: ComposerStart? = nil
  let send: () -> Void

  @State private var picking = false
  @State private var photos: [PhotosPickerItem] = []
  @State private var importing = false
  @State private var camera = false
  @State private var problem: String?
  @Environment(\.tabShown) private var tabShown
  @Environment(\.pad) private var pad
  @Environment(\.accessibilityReduceMotion) private var still
  /// On screen itself (the page is not under another one).
  @State private var shown = false
  private var desk: Dictation { .shared }
  /// Alex can see this composer: only then a dictation's text goes into it.
  private var visible: Bool { shown && tabShown }

  private var empty: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && (files?.wrappedValue.isEmpty ?? true) }
  /// The menu's rows while the field holds `/word`.
  private var slashRows: [SlashCommand] {
    guard let commands, !commands.isEmpty, let q = Slash.query(text) else { return [] }
    return Slash.filter(commands, q)
  }

  var body: some View {
    parts
      .padProbe("page.composer")
      .padding(.horizontal, pad || start != nil ? T.padRowX : T.composerSide).padding(.bottom, start != nil && !Keyboard.shared.up ? 0 : T.s2)
      .keepsDraft(place, text: $text, files: files)
      .sendKey(place, visible && !busy && !empty, go)
      .onAppear { shown = true; take() }
      .onDisappear { shown = false; ChatKeep.shared.leave(place) }
      .onChange(of: tabShown) { if tabShown { take() } else { desk.leave(place) } }
      .onChange(of: place) { was, _ in desk.leave(was); take() }
      .onChange(of: desk.ready(place)) { take() }
  }

  private var parts: some View {
    let take = desk.active(place)
    return VStack(alignment: .leading, spacing: T.gap) {
      DictationNotices(place: place)
      if !slashRows.isEmpty { SlashMenu(rows: slashRows) { c in text = "/\(c.name) " } }
      if let problem { Text(problem).font(T.meta).foregroundStyle(T.red).padding(.horizontal, T.s15) }
      if start == nil { chips }
      VStack(spacing: 0) {
        if start != nil { chips.padding(.horizontal, T.s2) }
        if start != nil { startRow } else { row }
      }
        .opacity(take == nil ? 1 : 0)
        .allowsHitTesting(take == nil)
        .accessibilityHidden(take != nil)
        .overlay(alignment: .bottom) {
          if let take { DictationBar(take: take).transition(.opacity) }
        }
        .animation(.easeOut(duration: 0.18), value: take == nil)
      .padding(start != nil ? 0 : T.s1)
      .frame(minHeight: start != nil ? T.startHeight : T.composerHeight)
      // Solid like Buzz's composer (glass let the list read through behind the words).
      // The shadow is the capsule's alone: on the whole row it also fell from every icon and letter.
      .background { RoundedRectangle(cornerRadius: radius, style: .continuous).fill(start != nil ? T.lift : T.surface).shadow(color: .black.opacity(start != nil ? 0.1 : 0.25), radius: start != nil ? 14 : 12, y: 4) }
      .overlay {
        let edge = RoundedRectangle(cornerRadius: radius, style: .continuous)
        if ghost { edge.strokeBorder(T.ink3, style: StrokeStyle(lineWidth: 1.5, dash: [5, 4])) } else { edge.stroke(T.ink.opacity(0.08), lineWidth: 1) }
      }
    }
    .photosPicker(isPresented: $picking, selection: $photos, maxSelectionCount: 20, matching: .images)
    .onChange(of: photos) {
      let items = photos
      photos = []
      Task {
        for item in items {
          if let raw = try? await item.loadTransferable(type: Data.self), let u = Upload.image(raw) { add(u) }
          else { problem = "Ein Foto ließ sich nicht laden." }
        }
      }
    }
    .fileImporter(isPresented: $importing, allowedContentTypes: [.item], allowsMultipleSelection: true) { r in
      problem = nil
      switch r {
      case .success(let urls):
        Task {
          for url in urls {
            do { add(try await Upload.file(url)) } catch { problem = error.localizedDescription }
          }
        }
      case .failure(let e): problem = e.localizedDescription
      }
    }
    .fullScreenCover(isPresented: $camera) {
      CameraPicker { raw in if let raw, let u = Upload.image(raw) { add(u) } }.ignoresSafeArea()
    }
  }

  private var radius: CGFloat { (start != nil ? T.startHeight : T.composerHeight) / 2 }

  @ViewBuilder private var chips: some View {
    if let files, !files.wrappedValue.isEmpty {
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: T.gap) {
          ForEach(files.wrappedValue) { f in Chip(upload: f) { files.wrappedValue.removeAll { $0.id == f.id } } }
        }
        .padding(.top, T.s1)
      }
    }
  }

  /// The same views in both shapes (StartRow places them), so the cursor stays while the field opens.
  private var startRow: some View {
    let open = focus.wrappedValue || !empty
    return StartRow(open: open) {
      startPlus.layoutValue(key: StartRow.Part.self, value: .plus)
      if let c = start?.chip {
        PlaceChip(chip: c).layoutValue(key: StartRow.Part.self, value: .chip)
      }
      TextField("", text: Binding(get: { text }, set: { if desk.active(place) == nil { text = $0 } }), prompt: Text(placeholder).foregroundStyle(T.ink2), axis: .vertical)
        .accessibilityLabel(placeholder)
        .lineLimit(1...6).focused(focus).font(T.body).tint(T.blue)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .layoutValue(key: StartRow.Part.self, value: .field)
      micButton.layoutValue(key: StartRow.Part.self, value: .mic)
      if open { startSend.transition(swap).layoutValue(key: StartRow.Part.self, value: .send) }
    }
    .contentShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
    .onTapGesture { focus.wrappedValue = true }
    .animation(still ? nil : .snappy(duration: 0.22), value: open)
  }

  private var startSend: some View {
    Button(action: go) {
      Image(systemName: "arrow.up").font(.system(size: 17, weight: .semibold)).foregroundStyle(T.onInk)
        .frame(width: 40, height: 40).background(T.ink, in: Circle())
        .frame(width: T.round, height: T.round).contentShape(Circle())
    }
    .buttonStyle(ComposerPress())
    .disabled(busy || empty)
    .opacity(busy || empty ? 0.3 : 1)
    .animation(.easeOut(duration: 0.15), value: busy || empty)
    .accessibilityLabel("Senden")
  }

  private var startPlus: some View {
    Menu {
      Section {
        if UIImagePickerController.isSourceTypeAvailable(.camera) {
          Button { camera = true } label: { Label("Kamera", systemImage: "camera") }
        }
        Button { picking = true } label: { Label("Fotos", systemImage: "photo.on.rectangle") }
        Button { importing = true } label: { Label("Datei", systemImage: "doc") }
      }
      Section {
        if let s = start, let pick = s.pick {
          Button(action: pick) {
            Text("Bereich")
            Text(s.at)
            Image(systemName: "sparkles")
          }
        }
        if commands?.isEmpty == false {
          Button { text = "/"; focus.wrappedValue = true } label: { Label("Befehle", systemImage: "command") }
        }
        if let talk = start?.talk {
          Button(action: talk) { Label("Mit Jeff sprechen", systemImage: "waveform") }.disabled(AudioUse.shared.call)
        }
      }
    } label: {
      Image(systemName: "plus").font(.system(size: 20, weight: .regular))
        .frame(width: T.round, height: T.round).foregroundStyle(T.ink).contentShape(Circle())
    }
    .menuOrder(.fixed)
    .accessibilityLabel("Hinzufügen")
    .accessibilityHint("Dateien, Bereich, Befehle und Sprachmodus")
  }

  private var row: some View {
    HStack(alignment: .bottom, spacing: T.s05) {
      if files != nil {
        Menu {
          Button { picking = true } label: { Label("Fotos", systemImage: "photo.on.rectangle") }
          if UIImagePickerController.isSourceTypeAvailable(.camera) {
            Button { camera = true } label: { Label("Kamera", systemImage: "camera") }
          }
          Button { importing = true } label: { Label("Datei", systemImage: "doc") }
        } label: {
          Image(systemName: "plus").font(.system(size: 20, weight: .regular))
            .frame(width: 40, height: 40)
            .foregroundStyle(T.ink)
            .contentShape(Circle())
        }
        .accessibilityLabel("Anhang")
      }
      // The field keeps the keyboard and its height under the dictation; what is typed meanwhile goes nowhere.
      TextField(placeholder, text: Binding(get: { text }, set: { if desk.active(place) == nil { text = $0 } }), axis: .vertical)
        .lineLimit(1...5)
        .focused(focus)
        .font(T.body)
        .tint(T.ink)
        .padding(.vertical, T.s2).frame(minHeight: 40)
        .padding(.leading, files != nil ? T.s05 : T.s3)
      micButton
      sendOrLive
    }
  }

  /// Diktieren, in every composer, also beside text.
  private var micButton: some View {
    Button { problem = nil; desk.start(place, cursor: focus.wrappedValue ? FieldCursor.read() : nil) } label: {
      Image(systemName: "mic").font(.system(size: 19, weight: .regular))
        .frame(width: start != nil ? T.round : 40, height: start != nil ? T.round : 40)
        .foregroundStyle(T.ink)
        .contentShape(Circle())
    }
    .buttonStyle(ComposerPress())
    .disabled(AudioUse.shared.call)
    .opacity(AudioUse.shared.call ? 0.3 : 1)
    .accessibilityLabel("Diktieren")
    .accessibilityHint(AudioUse.shared.call ? "Während eines Anrufs nicht möglich" : "")
  }

  /// Senden; GPT Live while the field is empty (only in Jeff's own chat).
  private var sendOrLive: some View {
    ZStack {
      if let live, empty {
        Button(action: live) {
          Image(systemName: "waveform").font(.system(size: 19, weight: .regular))
            .frame(width: 40, height: 40)
            .foregroundStyle(T.ink)
            .contentShape(Circle())
        }
        .buttonStyle(ComposerPress())
        .accessibilityLabel("GPT Live: mit Jeff sprechen")
        .transition(swap)
      } else {
        Button(action: go) {
          Image(systemName: "arrow.up").font(.system(size: 15, weight: .semibold))
            .frame(width: 32, height: 32)
            .background(T.ink, in: Circle())
            .foregroundStyle(T.onInk)
            .frame(width: 40, height: 40)
            .contentShape(Circle())
        }
        .buttonStyle(ComposerPress())
        .disabled(busy || empty)
        .opacity(busy || empty ? 0.3 : 1)
        .animation(.easeOut(duration: 0.15), value: busy || empty)
        .accessibilityLabel("Senden")
        .transition(swap)
      }
    }
    .animation(.spring(duration: 0.3, bounce: 0), value: empty)
  }

  private func go() {
    // Only the start of a command ("/", "/b"): send takes the command instead (as Enter in the web's menu).
    if let q = Slash.query(text), let c = slashRows.first, !slashRows.contains(where: { $0.name.lowercased() == q.lowercased() }) { text = "/\(c.name) " }
    else { send() }
  }

  /// The icon at the end changes in place: small, faint and blurred in and out; only faded with Reduce Motion.
  private var swap: AnyTransition {
    still ? .opacity : .modifier(active: IconSwap(gone: true), identity: IconSwap(gone: false))
  }

  /// Written down here (or waiting since Alex was last here): into the field, never sent.
  private func take() {
    guard visible else { return }
    for t in desk.ready(place) {
      guard case .written(let words) = t.phase else { continue }
      let r = DictationText.insert(words, into: text, at: t.cursor)
      text = r.text
      desk.taken(t.id)
      AccessibilityNotification.Announcement("Diktat eingefügt").post()
      if focus.wrappedValue { Task { FieldCursor.set(r.cursor) } }
    }
  }

  private func add(_ u: Upload) {
    guard let files else { return }
    if files.wrappedValue.count >= 20 { problem = "Höchstens 20 Anhänge."; return }
    problem = nil
    files.wrappedValue.append(u)
  }

  /// One attachment in the composer: a thumbnail for a picture, the name for a file; × removes it.
  struct Chip: View {
    let upload: Upload
    let remove: () -> Void
    var body: some View {
      ZStack(alignment: .topTrailing) {
        Group {
          if upload.isImage, let img = UIImage(data: upload.data) {
            Image(uiImage: img).resizable().scaledToFill().frame(width: 56, height: 56).clipShape(RoundedRectangle(cornerRadius: 12))
          } else {
            HStack(spacing: T.gapIcon) {
              Image(systemName: "doc").foregroundStyle(T.ink2)
              Text(upload.name).font(T.meta).foregroundStyle(T.ink).lineLimit(1).frame(maxWidth: 140, alignment: .leading)
            }
            .padding(.horizontal, T.padCtl).frame(height: 56)
            .background(T.field, in: RoundedRectangle(cornerRadius: 12))
          }
        }
        .padding(T.s15)
        Button(action: remove) {
          Image(systemName: "xmark").font(.system(size: 9, weight: .bold)).foregroundStyle(.white)
            .frame(width: 20, height: 20).background(T.ink, in: Circle())
            // 44pt to tap, 20pt to see; it takes no room in the layout.
            .padding(T.s3).contentShape(Rectangle()).padding(-T.s3)
        }
        .accessibilityLabel("\(upload.name) entfernen")
      }
    }
  }
}

/// What the start page's field offers besides words and files.
struct ComposerStart {
  struct Chip { let label: String; let area: Area?; let clear: () -> Void }
  /// Where it goes, for the plus menu ("Automatisch").
  var at = ""
  /// Opens "Wohin damit?"; nil while the ghost is on.
  var pick: (() -> Void)?
  /// Alex's own pick, shown in the field.
  var chip: Chip?
  var talk: (() -> Void)?
}

private struct PlaceChip: View {
  let chip: ComposerStart.Chip
  var body: some View {
    HStack(spacing: T.gapIcon) {
      if let a = chip.area { AreaTile(area: a, size: 18) }
      Text(chip.label).font(T.ui.weight(.medium)).foregroundStyle(T.ink).lineLimit(1)
      Button(action: chip.clear) {
        Image(systemName: "xmark").font(.system(size: 11, weight: .semibold)).foregroundStyle(T.ink)
          .padding(T.s4).contentShape(Rectangle()).padding(-T.s4)
      }
      .buttonStyle(.plain).accessibilityLabel("\(chip.label) entfernen")
    }
    .padding(.horizontal, T.padCtl).frame(height: 36)
    .background(T.liftCard, in: Capsule())
  }
}

/// The start field's two shapes. At rest: plus, [chip,] text, mic in one line. Open: the text over the whole width, the
/// buttons in a row below it.
private struct StartRow: Layout {
  enum Role { case plus, chip, field, mic, send }
  struct Part: LayoutValueKey { static let defaultValue = Role.field }
  let open: Bool
  private func at(_ s: Subviews, _ r: Role) -> LayoutSubview? { s.first { $0[Part.self] == r } }
  private static let edge = T.s1, side: CGFloat = 18, top: CGFloat = 14, foot = T.round + T.s1 + T.s05

  /// The chip never takes more than its share, so words still fit beside it.
  private func chip(_ s: Subviews, _ width: CGFloat) -> CGSize {
    guard let c = at(s, .chip) else { return .zero }
    let want = c.sizeThatFits(.unspecified), most = max(80, (width - 2 * (T.round + Self.edge)) * (open ? 0.6 : 0.58))
    return CGSize(width: min(want.width, most), height: want.height)
  }
  private func field(_ s: Subviews, _ width: CGFloat) -> (x: CGFloat, size: CGSize) {
    let c = open ? .zero : chip(s, width)
    let x = open ? Self.side : Self.edge + T.round + (c.width > 0 ? c.width + T.s3 : T.s1)
    let w = max(0, width - x - (open ? Self.side : T.round + Self.edge + T.s1))
    return (x, CGSize(width: w, height: at(s, .field)?.sizeThatFits(ProposedViewSize(width: w, height: nil)).height ?? 0))
  }
  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let w = proposal.width.flatMap { $0.isFinite ? $0 : nil } ?? 360
    let h = field(subviews, w).size.height
    return CGSize(width: w, height: open ? Self.top + h + T.s1 + Self.foot : max(T.startHeight, h + 2 * T.s3))
  }
  func placeSubviews(in b: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let f = field(subviews, b.width), c = chip(subviews, b.width)
    let y = open ? b.maxY - Self.foot + T.round / 2 : b.midY
    let end = b.maxX - Self.edge - T.s05
    at(subviews, .plus)?.place(at: CGPoint(x: b.minX + Self.edge, y: y), anchor: .leading, proposal: .unspecified)
    at(subviews, .chip)?.place(at: CGPoint(x: b.minX + Self.edge + T.round, y: y), anchor: .leading, proposal: ProposedViewSize(width: c.width, height: c.height))
    at(subviews, .field)?.place(at: CGPoint(x: b.minX + f.x, y: open ? b.minY + Self.top : b.midY - f.size.height / 2), anchor: .topLeading, proposal: ProposedViewSize(f.size))
    at(subviews, .send)?.place(at: CGPoint(x: end, y: y), anchor: .trailing, proposal: .unspecified)
    at(subviews, .mic)?.place(at: CGPoint(x: open ? end - T.round - T.s05 : end, y: y), anchor: .trailing, proposal: .unspecified)
  }
}

private struct IconSwap: ViewModifier {
  let gone: Bool
  func body(content: Content) -> some View { content.scaleEffect(gone ? 0.25 : 1).opacity(gone ? 0 : 1).blur(radius: gone ? 4 : 0) }
}

/// The slash menu over a composer: name and one line of what it does, about eight rows, the rest scrolls. A tap
/// takes the command into the field (web: SlashMenu in ui.tsx).
struct SlashMenu: View {
  let rows: [SlashCommand]
  let pick: (SlashCommand) -> Void
  private let rowHeight: CGFloat = 44

  var body: some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 0) {
        ForEach(rows) { c in
          Button { pick(c) } label: {
            HStack(spacing: T.gap) {
              Text("/\(c.name)").font(.subheadline.monospaced()).foregroundStyle(T.ink).lineLimit(1).truncationMode(.tail)
                .layoutPriority(1)
              Text(c.desc).font(T.meta).foregroundStyle(T.ink2).lineLimit(1).truncationMode(.tail)
              Spacer(minLength: 0)
              if c.skill == true { Text("Skill").font(.caption2).foregroundStyle(T.ink3) }
            }
            .padding(.horizontal, T.padCtl)
            .frame(height: rowHeight)
            .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .accessibilityLabel("/\(c.name), \(c.desc)")
        }
      }
    }
    .scrollBounceBehavior(.basedOnSize)
    .frame(height: CGFloat(min(rows.count, 8)) * rowHeight - (rows.count > 8 ? rowHeight / 2 : 0))
    .padding(.vertical, T.s1)
    .background(T.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(T.ink.opacity(0.08), lineWidth: 1))
    .shadow(color: .black.opacity(0.12), radius: 10, y: 3)
    .accessibilityLabel("Befehle")
  }
}

/// The camera, as UIKit offers it.
struct CameraPicker: UIViewControllerRepresentable {
  let done: (Data?) -> Void
  func makeUIViewController(context: Context) -> UIImagePickerController {
    let c = UIImagePickerController()
    c.sourceType = .camera
    c.delegate = context.coordinator
    return c
  }
  func updateUIViewController(_ c: UIImagePickerController, context: Context) {}
  func makeCoordinator() -> Coordinator { Coordinator(done: done) }
  final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    let done: (Data?) -> Void
    init(done: @escaping (Data?) -> Void) { self.done = done }
    func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
      done((info[.originalImage] as? UIImage)?.jpegData(compressionQuality: 0.9))
      picker.dismiss(animated: true)
    }
    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { done(nil); picker.dismiss(animated: true) }
  }
}

extension SheetAction {
  /// A session's one lifecycle action, from the state its header shows (HomeStatus.own, as StatusLabel): running →
  /// Anhalten, closed → Wieder öffnen, else Als erledigt markieren. Every way into a session (Eingang, Home, Bereich,
  /// Jeff's own chat) offers it the same, so "Läuft" never sits beside Erledigt.
  @MainActor static func lifecycle(_ s: Session, _ store: Store, run: @escaping (@escaping () async throws -> Void) -> Void) -> [SheetAction] {
    // Held only by batch workers: no turn to stop (each worker has its own stop on the web's side panel).
    if HomeStatus.own(s) == .run { return s.heldInBackground ? [] : [SheetAction(icon: "stop.circle", label: "Anhalten") { run { try await store.stop(s) } }] }
    if s.state == .done { return [SheetAction(icon: "arrow.uturn.backward", label: "Wieder öffnen") { run { try await store.reopen(s) } }] }
    return [SheetAction(icon: "checkmark.circle", label: "Als erledigt markieren") { run { try await store.close(s) } }]
  }

  /// "Als ungelesen markieren" (web: sessionMenu): a read or opened answer comes back into the Eingang and is "neu".
  @MainActor static func unread(_ s: Session, _ store: Store, run: @escaping (@escaping () async throws -> Void) -> Void) -> [SheetAction] {
    guard s.state == .replied, s.side != true, ReadState.isReadAnswer(s) || !HomeStatus.isNew(s) else { return [] }
    return [SheetAction(icon: "envelope.badge", label: "Als ungelesen markieren") { run { try await store.unread(s) } }]
  }
}
