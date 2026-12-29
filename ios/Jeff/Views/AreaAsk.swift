// Where a session without a Bereich belongs (Alex, 29 Dec; server/projects/triage.ts, web views/AreaAsk.tsx): one row
// above the composer with Jeff's question when it is unclear, or the note that a throwaway question was put away.
// Never in the way: Jeff answers meanwhile, and one tap settles it.
import SwiftUI

struct AreaAskRow: View {
  @Environment(Store.self) private var store
  @Environment(\.pad) private var pad
  let session: Session
  /// After "Beenden" of a Wegwerf-Chat: the screen goes.
  var ended: () -> Void = {}
  @State private var busy = false
  @State private var error: String?

  /// What is asked: only suggestions whose Bereich this app knows, only while the session is open and has none.
  static func options(_ s: Session, areas: [Area]) -> [AreaSuggestion] {
    guard s.area == nil, s.archived != true, s.state != .done else { return [] }
    return (s.areaAsk ?? []).filter { o in areas.contains { $0.id == o.area } }
  }

  var body: some View {
    let ask = Self.options(session, areas: store.config?.areas ?? [])
    if session.ghost == true || session.autoHidden == true || !ask.isEmpty {
      VStack(alignment: .leading, spacing: T.s15) {
        Text(title)
          .font(T.meta).foregroundStyle(T.ink2).accessibilityAddTraits(.isHeader)
        FlowRow(spacing: T.gap) {
          if session.ghost == true {
            chip("Behalten") { try await store.keepGhost(session) }
            if session.ghostEnded == nil { chip("Beenden") { try await store.endGhost(session); ended() } }
          } else if session.autoHidden == true {
            chip("Wieder zeigen") { try await store.unarchive(session) }
          } else {
            ForEach(ask, id: \.self) { o in
              let a = store.area(o.area)
              chip([a?.label, o.projectName].compactMap { $0 }.joined(separator: " · "), area: a) { try await store.move(session, o.area, o.project) }
            }
            chip("Ohne Bereich") { try await store.move(session, nil) }
          }
        }
        if let error { Text(error).font(T.meta).foregroundStyle(T.red) }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, pad ? T.padRowX : T.pad).padding(.bottom, T.s2)
      .disabled(busy)
      .transition(.opacity)
    }
  }

  private var title: String {
    if session.ghost == true { return session.ghostEnded == nil ? GhostLine.text : "Weggelegt. Unter „Ausgeblendet“ findest du ihn wieder." }
    return session.autoHidden == true ? "Ausgeblendet, weil hier einen Tag nichts war." : "Wohin gehört das?"
  }

  private func chip(_ label: String, area: Area? = nil, _ f: @escaping () async throws -> Void) -> some View {
    Button {
      busy = true; error = nil
      Task {
        do { try await f() } catch { self.error = error.localizedDescription }
        busy = false
      }
    } label: {
      HStack(spacing: T.gapIcon) {
        if let area { AreaTile(area: area, size: 18) }
        Text(label).font(T.ui).foregroundStyle(T.ink).lineLimit(1)
      }
      .padding(.horizontal, T.padCtl).frame(minHeight: T.round)
      .background(T.surface, in: Capsule())
      .overlay(Capsule().stroke(T.ink.opacity(0.08), lineWidth: 1))
      .contentShape(Capsule())
    }
    .buttonStyle(PillPress())
  }
}

extension SheetAction {
  /// The Bereich choice in the ••• sheet (Jeff's own sessions): the current one first confirms it ("automatisch" goes).
  @MainActor static func areas(_ s: Session, _ store: Store, run: @escaping (@escaping () async throws -> Void) -> Void) -> [SheetAction] {
    guard !s.isT3, let all = store.config?.areas, !all.isEmpty else { return [] }
    return all.map { a in SheetAction(icon: s.area == a.id ? "checkmark" : "square.stack", label: a.label) { run { try await store.move(s, a.id) } } }
      + [SheetAction(icon: s.area == nil ? "checkmark" : "tray", label: "Ohne Bereich") { run { try await store.move(s, nil) } }]
  }

  /// The open projects of the session's Bereich and "Ohne Projekt".
  @MainActor static func projects(_ s: Session, _ store: Store, run: @escaping (@escaping () async throws -> Void) -> Void) -> [SheetAction] {
    guard let a = s.area, let pj = store.projects[a], pj.vault != nil || !pj.projects.isEmpty else { return [] }
    return pj.pickable(s.project).map { p in
      SheetAction(icon: s.project == p.id ? "checkmark" : "folder", label: p.closed != nil ? "\(p.name) · abgeschlossen" : p.name) { run { try await store.setProject(s, p.id) } }
    } + [SheetAction(icon: s.project == nil ? "checkmark" : "tray", label: "Ohne Projekt") { run { try await store.setProject(s, nil) } }]
  }
}

extension Session {
  /// Jeff chose the Bereich or the project and Alex has not touched it: a tap on the head opens the choice.
  var placedByJeff: Bool { (areaAuto == true && area != nil) || (projectAuto == true && project != nil) }
}

extension Store {
  /// "Bereich · Projekt" for a session's head, marked while Jeff chose it.
  func place(_ s: Session) -> String? {
    let words = [area(s.area)?.label, project(s.area, s.project)?.name].compactMap { $0 }
    return words.isEmpty ? nil : (words + (s.placedByJeff ? ["automatisch"] : [])).joined(separator: " · ")
  }
}
