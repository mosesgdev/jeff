// A project's coordinator on the phone (Alex, 22 Dec; web twin web/src/ui/views/Coordinator.tsx, server
// server/projects/coordinator.ts). Its own views: "Einstellungen" (the switch, sessions at once, the context budget,
// the project page), the conversation (the coordinator's session; before the first message an empty page with the
// composer "Aufgabe oder Frage an Jeff"), and in the project's view the two tabs "Sessions" and "Kontext".
import SwiftUI

extension Store {
  /// Front matter of the project's context.md (server/projects/index.ts setSettings). Turning off while tasks wait
  /// needs `waiting`: "start" (start them now) or "drop".
  func saveProjectSettings(_ p: Project, coordinator: Bool? = nil, parallel: Int? = nil, waiting: String? = nil) async throws {
    var body: [String: any Sendable] = ["area": p.area, "id": p.id]
    if let coordinator { body["coordinator"] = coordinator }
    if let parallel { body["parallel"] = parallel }
    if let waiting { body["waiting"] = waiting }
    try await API.post("/api/projects/settings", body)
    await loadProjects(p.area)
  }
  static func coordState(_ area: String, _ project: String) async -> CoordState? {
    try? await API.get("/api/projects/coordinator?area=\(API.q(area))&project=\(API.q(project))", as: CoordState.self)
  }
  /// Alex's message to the coordinator; the first one makes the conversation. Its session id.
  func askCoordinator(_ p: Project, _ text: String) async throws -> String {
    let at = Date().timeIntervalSince1970 * 1000
    let data = try await API.post("/api/projects/coordinator/send", ["area": p.area, "project": p.id, "text": text])
    struct R: Decodable { let session: String }
    let id = try JSONDecoder().decode(R.self, from: data).session
    // Its chat opens next: the message stays in view until Hermes has it stored.
    Dictation.shared.move(from: "koord:\(p.area)/\(p.id)", to: id)
    if Spoken.most(of: text) { try? await API.post("/api/sessions/voice", ["id": id]) }
    if !Slash.isCommand(text) { started(id, .pending(text, []), at: at) }
    await refresh()
    return id
  }
  func removeWaiting(_ id: String) async throws { try await API.post("/api/projects/coordinator/remove", ["id": id]) }
  /// The coordinator's conversation of a project (on), from the sessions.
  func coordinatorOf(_ p: Project) -> Session? {
    sessions.filter { $0.coordinator == p.id && $0.area == p.area && $0.archived != true }.min { ($0.createdAt ?? 0) < ($1.createdAt ?? 0) }
  }
}

/// A report from a child session in the coordinator's chat: one quiet line, the session's name a tap there.
struct ReportLine: View {
  let report: Report
  var body: some View {
    let row = HStack(spacing: T.gapIcon) {
      Image(systemName: report.kind == .queue ? "exclamationmark.triangle" : "arrowshape.turn.up.left").font(.system(size: 11, weight: .medium))
      Text(report.title).font(T.meta.weight(.medium)).foregroundStyle(report.kind == .queue ? T.red : T.ink2).lineLimit(1)
      Text(report.what).font(T.meta).lineLimit(1)
    }
    .foregroundStyle(report.kind == .queue ? T.red : T.ink3)
    .frame(minHeight: 28, alignment: .leading)
    if let id = report.id {
      NavigationLink(value: id) { row.contentShape(Rectangle()) }.buttonStyle(.plain).accessibilityHint("Öffnet die Session")
    } else { row }
  }
}

/// "Einstellungen" of a project.
struct ProjectSettingsView: View {
  @Environment(Store.self) private var store
  let area: String
  let id: String
  @State private var st: CoordState?
  @State private var ask = false
  @State private var error: String?
  // What Alex just chose shows at once (Alex, 23 Dec: "Das Umstellen funktioniert nicht"); the save runs behind and a
  // failure puts it back with the reason under the switch. Two quick changes: the newer one stands until its answer.
  @State private var wantOn: Bool?
  @State private var wantParallel: Int?
  @State private var seq = 0
  private var p: Project? { store.project(area, id) }

  var body: some View {
    List {
      if let p {
        Section {
          Toggle(isOn: Binding(get: { wantOn ?? (p.coordinator == true) }, set: { on in toggle(p, on) })) {
            VStack(alignment: .leading, spacing: T.s05) {
              Text("Koordinator").font(.body.weight(.semibold))
              Text("Ein festes Gespräch nimmt Aufgaben an und verteilt sie auf Sessions. Aus: Du startest Sessions selbst, alles andere bleibt gleich.").font(T.meta).foregroundStyle(T.ink2)
            }
          }
          .toggleStyle(InkSwitch())
          if let error { Text(error).font(T.meta).foregroundStyle(T.red) }
          if wantOn ?? (p.coordinator == true) {
            Picker(selection: Binding(get: { wantParallel ?? p.parallel ?? 3 }, set: { n in save(p, parallel: n) })) {
              ForEach(1...5, id: \.self) { n in Text("höchstens \(n)").tag(n) }
            } label: {
              VStack(alignment: .leading, spacing: T.s05) {
                Text("Sessions gleichzeitig").font(.body.weight(.semibold))
                Text("Weitere Aufgaben warten, bis eine Session fertig ist.").font(T.meta).foregroundStyle(T.ink2)
              }
            }
          }
          VStack(alignment: .leading, spacing: T.s05) {
            HStack {
              Text("Kontext beim Start").font(.body.weight(.semibold))
              Spacer()
              Text("höchstens 1.500 Tokens").font(T.meta).monospacedDigit().foregroundStyle(T.ink2)
            }
            Text("Ziel, Stand und Regeln, einmal pro Session. Alles Weitere liest Jeff bei Bedarf.").font(T.meta).foregroundStyle(T.ink2)
          }
        }
        Section {
          DocRow(doc: VaultDoc(path: p.path + "/context.md", name: "context.md", updated: 0, size: 0, project: p.id), label: "Projektseite öffnen", icon: "doc.text")
        } footer: { Text("Jeff hält sie aktuell. Du kannst sie jederzeit ändern.") }
      }
    }
    .navigationTitle("Einstellungen")
    .navigationBarTitleDisplayMode(.inline)
    .task { st = await Store.coordState(area, id) }
    .confirmationDialog(waitText, isPresented: $ask, titleVisibility: .visible) {
      if let p {
        Button("Jetzt starten und ausschalten") { save(p, coordinator: false, waiting: "start") }
        Button("Verwerfen und ausschalten", role: .destructive) { save(p, coordinator: false, waiting: "drop") }
      }
      Button("Abbrechen", role: .cancel) {}
    } message: { Text((st?.waiting ?? []).map { "· \($0.title)" }.joined(separator: "\n")) }
  }

  private var waitText: String {
    let n = st?.waiting.count ?? 0
    return n == 1 ? "Eine Aufgabe wartet noch" : "\(n) Aufgaben warten noch"
  }

  private func toggle(_ p: Project, _ on: Bool) {
    // Switching off while tasks wait: Alex decides (start them now or drop them), nothing is lost quietly.
    if !on, !(st?.waiting.isEmpty ?? true) { ask = true; return }
    save(p, coordinator: on)
  }
  private func save(_ p: Project, coordinator: Bool? = nil, parallel: Int? = nil, waiting: String? = nil) {
    seq += 1
    let mine = seq
    if let coordinator { wantOn = coordinator }
    if let parallel { wantParallel = parallel }
    error = nil
    Task {
      do { try await store.saveProjectSettings(p, coordinator: coordinator, parallel: parallel, waiting: waiting) }
      catch { self.error = "Nicht gespeichert: \(error.localizedDescription)" }
      if mine == seq { wantOn = nil; wantParallel = nil }
      st = await Store.coordState(area, id)
    }
  }
}

/// The conversation of a coordinated project: its session, or before the first message an empty page with the
/// composer (the conversation is made by that message, not by switching on).
struct CoordinatorChatView: View {
  @Environment(Store.self) private var store
  let area: String
  let id: String
  @State private var made: String?
  @State private var text = ""
  @State private var busy = false
  @State private var sent: String?
  @State private var error: String?
  @FocusState private var typing: Bool
  private var p: Project? { store.project(area, id) }

  var body: some View {
    if let sid = made ?? p.flatMap({ store.coordinatorOf($0) })?.id {
      SessionView(id: sid)
    } else {
      ScrollView {
        VStack(alignment: .leading, spacing: T.gap) {
          if let sent {
            Bubble(text: sent)
            WorkingFace()
          } else {
            Text("Schreib \(store.config?.agent.name ?? "Jeff"), was in \(p?.name ?? id) ansteht.").font(.body.weight(.semibold)).foregroundStyle(T.ink)
            Text("Fragen beantwortet er hier. Aufgaben verteilt er auf Sessions, höchstens \(p?.parallel ?? 3) gleichzeitig; er meldet sich hier, wenn eine fertig ist oder dich braucht.").font(T.ui).foregroundStyle(T.ink2)
          }
          if let error { Text(error).font(T.meta).foregroundStyle(T.red) }
        }
        .padding(.horizontal, T.pad).padding(.top, T.gapSec).padding(.bottom, T.headFade)
        .readingWidth(0)
      }
      .defaultScrollAnchor(.bottom)
      .chatFoot {
        PillStrip(input: PillInput(turn: sent != nil))
        Composer(text: $text, place: "koord:\(area)/\(id)", placeholder: "Aufgabe oder Frage an \(store.config?.agent.name ?? "Jeff")", busy: busy, focus: $typing) { send() }
      }
      .modifier(Head(title: p?.name ?? id))
    }
  }

  /// The system's bar on the iPhone, the column's head row on the iPad.
  private struct Head: ViewModifier {
    let title: String
    @Environment(\.pad) private var pad
    func body(content: Content) -> some View {
      if pad { content.chatHead { ChatHeader(title: title, subtitle: "Koordinator") }.buzzChat() }
      else { content.navigationTitle(title).navigationBarTitleDisplayMode(.inline) }
    }
  }

  private func send() {
    let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !t.isEmpty, let p else { return }
    busy = true; sent = t; text = ""; error = nil
    Task {
      do { made = try await store.askCoordinator(p, t) }
      catch { sent = nil; text = t; self.error = "Hat nicht geklappt: \(error.localizedDescription)" }
      busy = false
    }
  }
}

/// The coordinator's place in the project's view: the conversation as one row on top.
struct CoordinatorRow: View {
  @Environment(Store.self) private var store
  let project: Project
  var body: some View {
    let s = store.coordinatorOf(project)
    NavigationLink(value: BereichView.CoordDest.chat(project.area, project.id)) {
      PlainRow(title: "Gespräch mit \(store.config?.agent.name ?? "Jeff")", subtitle: s.map { SessionRow.line($0) } ?? "Aufgabe oder Frage an \(store.config?.agent.name ?? "Jeff")", strong: s.map { HomeStatus.own($0, now: store.clock).rank <= 2 } ?? false) {
        RowSymbol(name: "bubble.left.and.text.bubble.right")
      } trailing: {
        if let s { StatusLabel(session: s, kind: nil) }
      }
    }
    .buttonStyle(.plain)
  }
}

/// "Wartet": what the coordinator handed out beyond its limit; it starts by itself once a session is done. A swipe
/// or long press takes one out of the queue.
struct CoordWaitingSection: View {
  @Environment(Store.self) private var store
  let area: String
  let project: String
  let limit: Int
  @State private var st: CoordState?
  var body: some View {
    Group {
      if let w = st?.waiting, !w.isEmpty {
        SectionTitle(text: "Wartet")
        ForEach(Array(w.enumerated()), id: \.element.id) { i, x in
          PlainRow(title: x.title, subtitle: i == 0 ? "Startet als Nächste, sobald eine Session fertig ist" : "Platz \(i + 1) in der Schlange") {
            RowSymbol(name: "clock")
          } trailing: {
            Button { remove(x) } label: { Image(systemName: "xmark").font(.system(size: 13, weight: .semibold)).foregroundStyle(T.ink3).frame(width: 40, height: 40).contentShape(Rectangle()) }
              .buttonStyle(.plain).accessibilityLabel("„\(x.title)“ aus der Schlange nehmen")
          }
          .contextMenu { Button(role: .destructive) { remove(x) } label: { Label("Aus der Schlange nehmen", systemImage: "xmark") } }
        }
        Text("Höchstens \(limit) gleichzeitig").font(T.meta).foregroundStyle(T.ink3).padding(.leading, T.inset).padding(.top, T.s05)
      }
    }
    // Again whenever a session changes (one finished: the next one starts and leaves the queue).
    .task(id: store.sessions.filter { $0.project == project }.map { "\($0.id)\($0.state.rawValue)" }.joined()) { st = await Store.coordState(area, project) }
  }
  private func remove(_ x: CoordState.Waiting) {
    Task { try? await store.removeWaiting(x.id); st = await Store.coordState(area, project) }
  }
}
