// The ways between a session, its project and the project's coordinator on the iPhone and iPad (Alex, 29 Dec; web
// twins ui/views/ProjectBack.tsx, Session.tsx, SessionPane.tsx): the head's pill leads to the coordinator (a project
// without one: its page), the coordinator's pill to the project's page, back goes where he came from. And the
// session's own artifacts, beside its Unter-Sessions.
import SwiftUI

/// A project's place: the coordinator's conversation, or the project's page where there is none.
struct ProjectPlace: Hashable {
  let area: String
  let id: String
  /// The page (Sessions, Artefakte, Kontext) also when the project has a coordinator.
  var page = false

  /// Where the pill of a session leads; nil = nowhere (no project, or one the list does not know).
  @MainActor static func of(_ s: Session, _ store: Store) -> ProjectPlace? {
    guard let a = s.area, let p = store.project(a, s.coordinator ?? s.project) else { return nil }
    return ProjectPlace(area: a, id: p.id, page: s.coordinator != nil || !p.coordinated)
  }
  /// The entry in the ••• sheet and the pill's hint.
  @MainActor func label(_ store: Store) -> String {
    guard page else { return "Zum Koordinator" }
    return store.project(area, id)?.coordinated == true ? "Sessions, Artefakte und Kontext" : "Zum Projekt"
  }
  var icon: String { page ? "folder" : "bubble.left.and.text.bubble.right" }
}

struct ProjectPlaceView: View {
  let place: ProjectPlace
  var body: some View {
    if place.page { BereichView(areaId: place.area, start: place.id) } else { CoordinatorChatView(area: place.area, id: place.id) }
  }
}

extension Store {
  /// Exactly one session's artifacts, newest first, also without a project or a Bereich
  /// (server/projects/artifacts.ts sessionArtifacts). A failed load keeps what is there.
  func loadSessionArtifacts(_ id: String) async {
    struct L: Decodable { let artifacts: [ProjectArtifact] }
    if let l = try? await API.get("/api/projects/artifacts/session?id=\(API.q(id))", as: L.self) { sessionArtifacts[id] = l.artifacts }
  }
  /// Every Bereich's projects (the Bereich menus list the coordinators of all of them).
  func loadAllProjects() async {
    await withTaskGroup(of: Void.self) { g in
      for a in config?.areas ?? [] where projects[a.id] == nil { g.addTask { await self.loadProjects(a.id) } }
    }
  }
  func coordinated(_ area: String) -> [Project] { (projects[area]?.projects ?? []).filter(\.coordinated) }
}

/// The session's artifacts, newest first; a tap opens one as in the coordinator's list. The session is not named again.
struct SessionArtifactList: View {
  let list: [ProjectArtifact]
  var body: some View {
    ForEach(list) { a in
      ArtifactCard(url: a.url, title: a.title, meta: [a.kind.isEmpty ? nil : BereichView.kindLabel(a.kind), shortTime(Date(timeIntervalSince1970: a.at / 1000))].compactMap { $0 }.joined(separator: " · "))
        .padding(.vertical, T.s1)
    }
  }
}
