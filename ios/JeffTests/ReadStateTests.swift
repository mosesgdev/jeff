// Gelesen (Alex, 22 Dec), as web/src/lib/readState.test.ts: only unread answers and open decisions stay in the Eingang.
import XCTest
@testable import Jeff

@MainActor
final class ReadStateTests: XCTestCase {
  private var n = 0
  private func ses(_ extra: [String: Any] = [:]) -> Session {
    n += 1
    var j: [String: Any] = ["id": "hermes~r\(n)", "harness": "hermes", "area": "jeff", "title": "S\(n)", "state": "replied", "preview": "Fertig.", "archived": false,
                            "updatedAt": 1_800_000_000_000.0, "stateAt": 1_800_000_000_000.0]
    for (k, v) in extra { j[k] = v }
    return try! JSONDecoder().decode(Session.self, from: JSONSerialization.data(withJSONObject: j))
  }
  private let at = 1_800_000_000_000.0

  func testReadPlainAnswerLeaves() {
    XCTAssertTrue(ReadState.isReadAnswer(ses(["readStateAt": at])))
    XCTAssertFalse(ReadState.isReadAnswer(ses(["seenAt": at + 5])), "only opened")
    XCTAssertFalse(ReadState.isReadAnswer(ses(["readStateAt": at - 9])), "a new answer is unread")
  }

  func testWaitingChoicesFailedStay() {
    XCTAssertFalse(ReadState.isReadAnswer(ses(["state": "waiting", "readStateAt": at])))
    XCTAssertFalse(ReadState.isReadAnswer(ses(["state": "failed", "readStateAt": at])))
    let ask: [String: Any] = ["question": "Welche?", "options": [["label": "A"], ["label": "B"]]]
    XCTAssertFalse(ReadState.isReadAnswer(ses(["readStateAt": at, "ask": ask])))
    let free: [String: Any] = ["question": "Wie soll es heißen?", "options": [] as [Any]]
    XCTAssertTrue(ReadState.isReadAnswer(ses(["readStateAt": at, "ask": free])), "a free-text question leaves once read")
  }

  func testTwoSecondsUninterrupted() {
    func run(_ steps: [(Double, Bool, String)]) -> [Double] {
      var c = ReadState.Clock()
      var fired: [Double] = []
      for (t, ok, k) in steps {
        let r = ReadState.step(c, key: k, ok: ok, now: t)
        c = r.clock
        if r.fire { fired.append(t) }
      }
      return fired
    }
    XCTAssertEqual(run([(0, true, "a"), (1999, true, "a")]), [])
    XCTAssertEqual(run([(0, true, "a"), (2000, true, "a"), (3000, true, "a")]), [2000])
    XCTAssertEqual(run([(0, true, "a"), (1500, false, "a"), (1600, true, "a"), (3600, true, "a")]), [3600], "focus lost: again")
    XCTAssertEqual(run([(0, true, "a"), (1500, true, "b"), (3500, true, "b")]), [3500], "a new answer: again")
  }

  func testCardGoesOnlyWhenLeaving() {
    let s = ses()
    let hold = ReadHold.shared
    hold.open(s.id); hold.know(s.id, nil)
    var read = s; read.readStateAt = s.stateAt
    XCTAssertFalse(ReadState.isReadAnswer(hold.view(read)), "still there while open")
    hold.close(s.id)
    XCTAssertTrue(ReadState.isReadAnswer(hold.view(read)), "gone after leaving")
  }

  func testUnreadWhileOpen() {
    var s = ses(); s.readStateAt = s.stateAt
    let hold = ReadHold.shared
    hold.open(s.id); hold.know(s.id, s.readStateAt)
    hold.unread(s.id)
    XCTAssertFalse(ReadState.isReadAnswer(hold.view(s)), "back at once")
    XCTAssertTrue(hold.blocked(s.id))
    hold.close(s.id); hold.open(s.id)
    XCTAssertFalse(hold.blocked(s.id), "the next visit reads again")
    hold.close(s.id)
  }
}
