// The session list, indexed once per change (Store.sessions): by id, and each session's children (not a /branch
// copy, not archived), newest activity first. Lists look parents and children up here instead of searching all
// sessions for every row: with ~400 sessions the Bereich took over half a second per change (docs/ios-tempo.md).
import Foundation

struct SessionIndex: Sendable {
  private(set) var byId: [String: Session] = [:]
  /// By parent id; the order HomeStatus.kids(of:in:) gives.
  private(set) var children: [String: [Session]] = [:]

  init(_ sessions: [Session] = []) {
    byId = Dictionary(sessions.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    for s in sessions where s.branch != true && s.archived != true {
      if let p = s.parent { children[p, default: []].append(s) }
    }
    for k in children.keys { children[k]!.sort { HomeStatus.activeOf($0) > HomeStatus.activeOf($1) } }
  }

  subscript(id: String) -> Session? { byId[id] }

  /// HomeStatus.kids(of:in:) without the search: none for an archived session.
  func kids(of s: Session) -> [Session] { s.archived == true ? [] : children[s.id] ?? [] }
  /// HomeStatus.rowKind(_:in:now:) without the search.
  func rowKind(_ s: Session, now: Double = HomeStatus.now()) -> HomeKind { HomeStatus.kind(s, kids: kids(of: s), now: now) }
}
