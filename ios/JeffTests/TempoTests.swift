// Tempo (docs/ios-tempo.md): the session index gives the same answers as searching the whole list, and a live event
// that changes nothing leaves the list alone (no new render).
import XCTest
@testable import Jeff

@MainActor
final class TempoTests: XCTestCase {
  private let at = 1_800_000_000_000.0
  private func ses(_ id: String, _ state: String, parent: String? = nil, _ extra: [String: Any] = [:]) -> Session {
    var j: [String: Any] = ["id": id, "harness": "hermes", "area": "jeff", "title": id, "state": state, "preview": "", "archived": false,
                            "updatedAt": at, "stateAt": at]
    if let parent { j["parent"] = parent }
    for (k, v) in extra { j[k] = v }
    return try! JSONDecoder().decode(Session.self, from: JSONSerialization.data(withJSONObject: j))
  }

  /// A mixed list: parents, children at several ages, a /branch copy, archived ones, a waiting and a side child.
  private var list: [Session] {
    [
      ses("p1", "replied", ["seenAt": at + 10]),
      ses("k1", "running", parent: "p1", ["activeAt": at + 5]),
      ses("k2", "done", parent: "p1", ["activeAt": at + 9]),
      ses("k3", "waiting", parent: "p1", ["ask": ["question": "Welche?", "options": []]]),
      ses("b1", "running", parent: "p1", ["branch": true]),
      ses("a1", "running", parent: "p1", ["archived": true]),
      ses("s1", "running", parent: "p2", ["side": true]),
      ses("p2", "done"),
      ses("p3", "running", ["archived": true]),
      ses("k4", "running", parent: "p3"),
      ses("o1", "idle", parent: "gone"),
    ]
  }

  func testIndexMatchesTheSearch() {
    let all = list
    let ix = SessionIndex(all)
    for s in all {
      XCTAssertEqual(ix[s.id], all.first { $0.id == s.id })
      XCTAssertEqual(ix.kids(of: s).map(\.id), HomeStatus.kids(of: s, in: all).map(\.id), "kids of \(s.id)")
      XCTAssertEqual(ix.rowKind(s, now: at), HomeStatus.rowKind(s, in: all, now: at), "row of \(s.id)")
    }
    XCTAssertEqual(ix.kids(of: all[0]).map(\.id), ["k2", "k1", "k3"], "newest activity first, no branch copy, nothing archived")
    XCTAssertEqual(ix.kids(of: all[8]), [], "an archived parent shows no children")
    XCTAssertEqual(ix.children["p3"]?.map(\.id), ["k4"], "the Bereich still finds them by parent")
    XCTAssertNil(ix["gone"])
  }

  func testStoreKeepsTheIndexCurrent() {
    let store = Store()
    store.sessions = list
    XCTAssertEqual(store.index.kids(of: store.sessions[0]).count, 3)
    store.upsert(ses("k5", "running", parent: "p1", ["activeAt": at + 20]))
    XCTAssertEqual(store.index.kids(of: store.sessions.first { $0.id == "p1" }!).first?.id, "k5")
  }

  func testUnchangedEventIsDropped() {
    let all = list
    XCTAssertNil(Store.upserted(all, all[3]), "the same session again: nothing to set")
    XCTAssertNil(Store.upserted(all, ses("k2", "done", parent: "p1", ["activeAt": at + 9])), "decoded anew, still equal")
  }

  func testChangedEventMovesToFront() {
    let all = list
    let moved = ses("k2", "done", parent: "p1", ["activeAt": at + 30])
    let out = Store.upserted(all, moved)
    XCTAssertEqual(out?.first, moved)
    XCTAssertEqual(out?.count, all.count, "replaced, not added")
    let fresh = ses("new", "running")
    XCTAssertEqual(Store.upserted(all, fresh)?.first, fresh)
    XCTAssertEqual(Store.upserted(all, fresh)?.count, all.count + 1)
  }

  func testUnchangedEventDoesNotTouchTheStore() {
    let store = Store()
    store.sessions = list
    final class Flag: @unchecked Sendable { var fired = false }
    let f = Flag()
    withObservationTracking { _ = store.sessions } onChange: { f.fired = true }
    store.upsert(list[1])
    XCTAssertFalse(f.fired, "an unchanged session must not invalidate the lists")
    store.upsert(ses("k1", "running", parent: "p1", ["activeAt": at + 99]))
    XCTAssertTrue(f.fired)
  }
}
