// One status and one count for every list (Home, Bereich, Projekt): HomeStatus.rowKind and HomeStatus.group.
// A running Unter-Session makes its parent "läuft"; the counts include the child rows ("as on the Mac").
import XCTest
@testable import Jeff

@MainActor
final class HomeStatusTests: XCTestCase {
  private let at = 1_800_000_000_000.0
  private func ses(_ id: String, _ state: String, parent: String? = nil, _ extra: [String: Any] = [:]) -> Session {
    var j: [String: Any] = ["id": id, "harness": "hermes", "area": "jeff", "title": id, "state": state, "preview": "", "archived": false,
                            "updatedAt": at, "stateAt": at]
    if let parent { j["parent"] = parent }
    for (k, v) in extra { j[k] = v }
    return try! JSONDecoder().decode(Session.self, from: JSONSerialization.data(withJSONObject: j))
  }
  private var areas: [Area] {
    [try! JSONDecoder().decode(Area.self, from: JSONSerialization.data(withJSONObject: ["id": "jeff", "label": "Jeff App", "color": "#888"]))]
  }

  func testRunningChildMakesParentRun() {
    let parent = ses("p", "replied", ["seenAt": at + 10])
    let kid = ses("k", "running", parent: "p")
    let all = [parent, kid]
    XCTAssertEqual(HomeStatus.own(parent, now: at), .seen, "on its own: an opened answer")
    XCTAssertEqual(HomeStatus.rowKind(parent, in: all, now: at), .run, "a running child makes it läuft, in every list")
    XCTAssertEqual(HomeStatus.rowKind(kid, in: all, now: at), .run)
  }

  func testWaitingChildMakesParentNeed() {
    let parent = ses("p", "running")
    let kid = ses("k", "waiting", parent: "p", ["ask": ["question": "Welche?", "options": []]])
    XCTAssertEqual(HomeStatus.rowKind(parent, in: [parent, kid], now: at), .need(.frage))
  }

  func testBranchAndArchivedChildrenDoNotCount() {
    let parent = ses("p", "replied", ["seenAt": at + 10])
    let copy = ses("b", "running", parent: "p", ["branch": true])
    let gone = ses("a", "running", parent: "p", ["archived": true])
    XCTAssertEqual(HomeStatus.rowKind(parent, in: [parent, copy, gone], now: at), .seen)
  }

  func testGroupCountsChildRows() {
    // Three rows that run (one only through its children) and three running child rows: 6 laufen, as Home shows.
    let all = [
      ses("a", "replied", ["seenAt": at + 10]), ses("a1", "running", parent: "a"), ses("a2", "running", parent: "a"),
      ses("b", "running"),
      ses("c", "running"), ses("c1", "running", parent: "c"),
      ses("d", "replied"),
    ]
    let g = HomeStatus.group("jeff", all, areas: areas, now: at)
    XCTAssertEqual(g?.run, 6)
    XCTAssertEqual(g?.neu, 1)
    XCTAssertEqual(g?.parts.map(\.text), ["6 laufen", "1 neu"])
    XCTAssertNil(HomeStatus.group("other", all, areas: areas, now: at))
  }

  func testOneRunsIsSingular() {
    let g = HomeStatus.group("jeff", [ses("a", "running")], areas: areas, now: at)
    XCTAssertEqual(g?.parts.map(\.text), ["1 läuft"])
  }

  /// A watcher (Wächter) only waits: never "läuft", also when an older rule held the session with it; a batch does.
  /// "Denkt nach" only during a real turn (web twin: homeStatus.test.ts).
  func testWatcherNeverRuns() {
    let wait: [String: Any] = ["id": "pw", "label": "zsh watch.sh", "startedAt": at, "wait": true]
    let batch: [String: Any] = ["id": "pb", "label": "./run_batch.sh 010", "startedAt": at]
    XCTAssertEqual(HomeStatus.own(ses("a", "replied", ["workers": [wait]]), now: at), .neu)
    XCTAssertEqual(HomeStatus.own(ses("b", "running", ["heldByWorkers": true, "workers": [wait]]), now: at), .neu)
    let held = ses("c", "running", ["heldByWorkers": true, "workers": [wait, batch]])
    XCTAssertEqual(HomeStatus.own(held, now: at), .run)
    XCTAssertFalse(held.agentTurn)
    XCTAssertTrue(held.heldInBackground)
    XCTAssertEqual(held.batchWorkers.map(\.id), ["pb"])
    XCTAssertEqual(held.waiters.map(\.id), ["pw"])
    let turn = ses("d", "running", ["workers": [wait]])
    XCTAssertEqual(HomeStatus.own(turn, now: at), .run, "a real turn still runs")
    XCTAssertTrue(turn.agentTurn)
  }
}
