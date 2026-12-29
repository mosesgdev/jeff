// When Alex's words go to Jeff in a call (Core/CallTurn.swift), the same cases as web/src/lib/callTurn.test.ts.
import XCTest
@testable import Jeff

@MainActor final class CallTurnTests: XCTestCase {
  private var t = CallTurn()
  private var now = 1_000_000.0
  private var went: [(h: CallTurn.HandOff, at: Double)] = []
  private var same: [String] = []
  override func setUp() { t = CallTurn(); now = 1_000_000; went = []; same = [] }

  private func take(_ o: CallTurn.Out?) {
    switch o { case .go(let h): went.append((h, now)); case .same(let id, _): same.append(id); case nil: break }
  }
  private func run(_ ms: Double, mic: Bool = false) {
    let end = now + ms
    while now < end { now += 100; take(t.tick(now, mic: mic)) }
  }
  private func say(_ s: String) {
    for w in s.split(separator: " ", omittingEmptySubsequences: false) { t.heard(w + " ", now); run(100) }
  }

  func testAPauseToThinkStaysOneOrder() {
    say("Prüf mal bitte, was bei dir, also starte deine neue Session")
    XCTAssertTrue(t.delegated("d1", now))
    run(800)
    XCTAssertTrue(went.isEmpty)
    say(",was bei dir falsch läuft")
    XCTAssertFalse(t.delegated("d2", now))
    run(3000)
    XCTAssertEqual(went.count, 1)
    XCTAssertEqual(went[0].h.id, "d2")
    XCTAssertTrue(went[0].h.text.hasSuffix("neue Session ,was bei dir falsch läuft"))
    XCTAssertFalse(went[0].h.more)
  }

  func testWhatWaitingCosts() {
    for (text, before, cost) in [("Was steht an?", 0.0, 400.0), ("Mach das fertig", 0, 1100), ("Mach das fertig", 800, 400), ("Starte die Session und", 0, 2400)] {
      setUp()
      say(text); run(before)
      let at = now
      _ = t.delegated("d", at)
      run(6000)
      XCTAssertEqual(went.map { $0.at - at }, [cost], text)
    }
  }

  func testAnAdditionGoesIntoTheTaskAndNothingTwice() {
    say("Starte eine neue Session"); _ = t.delegated("d1", now); run(1500)
    say(",aber nur für das iPhone."); _ = t.delegated("d2", now); run(1000)
    XCTAssertEqual(went.map(\.h.text), ["Starte eine neue Session", "aber nur für das iPhone."])
    XCTAssertEqual(went[1].h.more, true)
    say("und auf Deutsch"); run(4000)
    XCTAssertEqual(went.count, 3)
    XCTAssertNil(went[2].h.id)
    _ = t.delegated("d3", now); run(3000)
    XCTAssertEqual(went.count, 3)
    XCTAssertEqual(same, ["d3"])
    XCTAssertTrue(t.answered(went[0].h.key, "Fertig, auf Deutsch.", now))
    XCTAssertFalse(t.answered(went[1].h.key, "Fertig, auf Deutsch.", now))
  }

  func testTwoOrdersApartAndTalkWithTheVoice() {
    say("Starte die Session."); _ = t.delegated("d1", now); run(5000)
    say("Schreib Daniel."); _ = t.delegated("d2", now); run(3000)
    XCTAssertEqual(went.map(\.h.more), [false, false])
    run(5000); say("Danke dir"); t.spoke(now + 1); run(9000)
    XCTAssertEqual(went.count, 2)
  }

  func testHangingUp() {
    for (text, quiet, n) in [("Mach das fertig.", 0.0, 1), ("Mach das fertig", 600, 1), ("Mach das fertig", 0, 0), ("Starte eine Session und", 1000, 0)] {
      setUp()
      say(text); _ = t.delegated("d", now); run(quiet)
      take(t.close(now)); run(5000)
      XCTAssertEqual(went.count, n, "\(text) \(quiet)")
    }
  }

  func testNewTalkKeepsOneSessionAndAddsWhileJeffWorks() async throws {
    let store = Store()
    var starts = 0, adds: [String] = [], sends: [String] = []
    var took = true
    let talk = NewTalk(target: NewTarget(area: nil, project: nil), start: { _ in
      starts += 1
      try await Task.sleep(for: .milliseconds(100))
      return try JSONDecoder().decode(Session.self, from: Data(#"{"id":"hermes~n","harness":"hermes","native":"n","title":"Gespräch","state":"running","createdAt":1,"updatedAt":1}"#.utf8))
    }, send: { _, t, _, _ in sends.append(t) }, add: { _, t, _ in adds.append(t); return took })
    async let a: Void = talk.hand("Starte die Session", store: store)
    await Task.yield()
    async let b: Void = talk.hand("aber nur fürs iPhone", more: true, store: store)
    _ = try await (a, b)
    XCTAssertEqual(starts, 1, "said while the session was still being made")
    XCTAssertEqual(adds, ["aber nur fürs iPhone"])
    XCTAssertTrue(sends.isEmpty)
    took = false
    try await talk.hand("und noch was", store: store)
    XCTAssertEqual(sends, ["und noch was"], "nothing took it: the next message")
  }

  func testAnUnclearAdditionIsNeverSentAgain() throws {
    XCTAssertTrue(try CallAdd.took(.success(Data(#"{"status":"steered"}"#.utf8))))
    XCTAssertFalse(try CallAdd.took(.success(Data(#"{"status":"idle"}"#.utf8))))
    XCTAssertThrowsError(try CallAdd.took(.success(Data(#"{"status":"unclear"}"#.utf8))))
    XCTAssertThrowsError(try CallAdd.took(.failure(APIError(message: "x", unclear: true))))
    XCTAssertFalse(try CallAdd.took(.failure(APIError(message: "404"))))
  }
}
