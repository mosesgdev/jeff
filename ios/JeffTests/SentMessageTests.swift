// What Alex sent stays in the chat from the tap on Senden until the stored message takes its place (Core/SentNow.swift),
// in every order in which reads, state changes and Hermes' own storing can come (26 Dec: it was gone while Jeff worked).
import SwiftUI
import XCTest
@testable import Jeff

@MainActor final class SentMessageTests: XCTestCase {
  private var srv: FakeJeff!
  private var store: Store!
  override func setUp() async throws { srv = try await FakeJeff(); store = Store() }
  override func tearDown() async throws { srv.stop() }

  private let old = [user("Hallo"), jeff("Gut.")]
  private var now: Double { Date().timeIntervalSince1970 * 1000 }

  private func ses(_ state: String = "replied", _ id: String = "s1", harness: String = "hermes") -> Session {
    try! JSONDecoder().decode(Session.self, from: Data(#"{"id":"\#(id)","harness":"\#(harness)","area":"jeff","title":"Test","state":"\#(state)","updatedAt":1}"#.utf8))
  }
  /// A session's page, its history read once.
  private func page(_ turns: [[String: Any]]? = nil) async throws -> History {
    store.upsert(ses())
    srv.store(turns ?? old)
    let h = History(); h.open("s1")
    try await h.read(store)
    return h
  }
  private func texts(_ h: History) -> [String] { store.shown("s1", h.stored).map(\.text) }

  // MARK: a session's page

  func testAReadWithTheOldHistoryKeepsTheMessage() async throws {
    let h = try await page()
    try await store.send(ses(), "Setz um")
    XCTAssertEqual(texts(h), ["Hallo", "Gut.", "Setz um"])
    try await h.read(store)  // the change to "Läuft" reads again, Hermes has not stored it
    XCTAssertEqual(texts(h), ["Hallo", "Gut.", "Setz um"])
    store.reloads += 1  // reconnect, back in front
    try await h.read(store)
    XCTAssertEqual(texts(h), ["Hallo", "Gut.", "Setz um"])
    srv.store(old + [user("Setz um")])
    try await h.read(store)
    XCTAssertEqual(texts(h), ["Hallo", "Gut.", "Setz um"])
    XCTAssertNil(store.missing("s1"))
  }

  func testAReadBegunBeforeSendingEndsAfterIt() async throws {
    let h = try await page()
    srv.hold()
    let slow = Task { try await h.read(store) }
    while srv.waiting < 1 { try await Task.sleep(for: .milliseconds(5)) }
    try await store.send(ses(), "Setz um")
    srv.release()
    try await slow.value
    XCTAssertEqual(texts(h), ["Hallo", "Gut.", "Setz um"])
  }

  func testAnOvertakenReadNeverBringsTheOldHistoryBack() async throws {
    let h = try await page()
    try await store.send(ses(), "Setz um")
    srv.hold()
    let slow = Task { try await h.read(store) }
    while srv.waiting < 1 { try await Task.sleep(for: .milliseconds(5)) }
    let held = srv.takeHeld()  // still the old history
    srv.store(old + [user("Setz um"), jeff("Mache ich.")])
    try await h.read(store)
    held.forEach { $0() }
    try await slow.value
    XCTAssertEqual(texts(h), ["Hallo", "Gut.", "Setz um", "Mache ich."])
  }

  func testTheSameWordsAsBeforeAreBothThereAndNoneTwice() async throws {
    let h = try await page([user("ja"), jeff("Gut.")])
    try await store.send(ses(), "ja")
    try await h.read(store)
    XCTAssertEqual(texts(h), ["ja", "Gut.", "ja"])
    srv.store([user("ja"), jeff("Gut."), user("ja")])
    try await h.read(store)
    XCTAssertEqual(texts(h), ["ja", "Gut.", "ja"])
    try await store.send(ses(), "ja")
    try await h.read(store)
    XCTAssertEqual(texts(h), ["ja", "Gut.", "ja", "ja"])
  }

  func testTwoMessagesInARowKeepTheirOrder() async throws {
    let h = try await page()
    try await store.send(ses(), "Eins")
    try await store.send(ses("running"), "Zwei")
    XCTAssertEqual(texts(h), ["Hallo", "Gut.", "Eins", "Zwei"])
    srv.store(old + [user("Eins")])
    try await h.read(store)
    XCTAssertEqual(texts(h), ["Hallo", "Gut.", "Eins", "Zwei"])
    srv.store(old + [user("Eins"), jeff("Eins ist fertig.")])
    try await h.read(store)
    XCTAssertEqual(texts(h), ["Hallo", "Gut.", "Eins", "Eins ist fertig.", "Zwei"], "Zwei waits until the turn ends")
    srv.store(old + [user("Eins"), jeff("Eins ist fertig."), user("Zwei"), jeff("Zwei auch.")])
    try await h.read(store)
    XCTAssertEqual(texts(h), ["Hallo", "Gut.", "Eins", "Eins ist fertig.", "Zwei", "Zwei auch."])
  }

  func testMessagesHermesJoinedIntoOneShowOnce() async throws {
    let h = try await page()
    try await store.send(ses("running"), "ja")
    try await store.send(ses("running"), "Und Zwei\nmit Zeile")
    srv.store(old + [user("ja\n\nUnd Zwei\nmit Zeile")])
    try await h.read(store)
    XCTAssertEqual(texts(h), ["Hallo", "Gut.", "ja\n\nUnd Zwei\nmit Zeile"])
    XCTAssertNil(store.missing("s1"))
  }

  func testWordsInsideAnotherMessageDoNotCountAsStored() async throws {
    let h = try await page()
    try await store.send(ses(), "ja")
    srv.store(old + [user("ja, mach das alles"), jeff("Ok.", ["at": 1])])
    try await h.read(store)
    XCTAssertEqual(texts(h).last, "ja")
  }

  func testAPictureAndAFileShowOnceAndThePictureStays() async throws {
    let h = try await page()
    let pic = Upload(name: "Foto.jpg", mime: "image/jpeg", data: Data([1, 2]))
    let pdf = Upload(name: "Plan.pdf", mime: "application/pdf", data: Data([3]))
    try await store.send(ses(), "", files: [pic])
    try await store.send(ses("running"), "Lies das", files: [pdf])
    try await h.read(store)
    var l = store.shown("s1", h.stored)
    XCTAssertEqual(l.count, 4)
    XCTAssertEqual(l[2].local.count, 1)
    XCTAssertEqual(l[3].files.map(\.name), ["Plan.pdf"])
    let id = l[2].id
    srv.store(old + [user("", ["images": ["/api/media?path=a.jpg"]]), user("Lies  das", ["fileInfo": [["name": "Plan.pdf", "url": "/api/media?path=p", "size": 3]]])])
    try await h.read(store)
    l = store.shown("s1", h.stored)
    XCTAssertEqual(l.count, 4)
    XCTAssertEqual(l[2].id, id, "the same bubble, so nothing flickers")
    XCTAssertEqual(l[2].local.count, 1, "his own picture stays, no reload")
    XCTAssertEqual(l[2].images.count, 1)
    XCTAssertEqual(l[3].files.first?.url, "/api/media?path=p", "the stored file opens")
  }

  func testAFastAnswerStandsBelowTheMessage() async throws {
    let h = try await page()
    try await store.send(ses(), "Setz um")
    srv.store(old + [user("Setz um"), jeff("Fertig.")])
    try await h.read(store)
    XCTAssertEqual(texts(h), ["Hallo", "Gut.", "Setz um", "Fertig."])
    try await store.send(ses(), "Und jetzt")
    srv.store(old + [user("Setz um"), jeff("Fertig."), jeff("Auch fertig.", ["at": now + 50])])
    try await h.read(store)
    XCTAssertEqual(texts(h), ["Hallo", "Gut.", "Setz um", "Fertig.", "Und jetzt", "Auch fertig."], "the answer came in before the message")
  }

  func testLeavingAndComingBackKeepsIt() async throws {
    _ = try await page()
    try await store.send(ses(), "Setz um")
    let again = History(); again.open("s1")
    XCTAssertEqual(texts(again), ["Setz um"], "at once, before the history is there")
    try await again.read(store)
    XCTAssertEqual(texts(again), ["Hallo", "Gut.", "Setz um"])
    srv.store(old + [user("Setz um")])
    try await again.read(store)
    XCTAssertEqual(texts(again), ["Hallo", "Gut.", "Setz um"])
  }

  func testSentBeforeTheHistoryWasReadOnce() async throws {
    store.upsert(ses())
    let h = History(); h.open("s1")
    try await store.send(ses(), "ja")
    srv.store([user("ja", ["at": now - 3_600_000]), jeff("Gut.", ["at": now - 3_500_000])])
    try await h.read(store)
    XCTAssertEqual(texts(h), ["ja", "Gut.", "ja"])
    srv.store([user("ja", ["at": now - 3_600_000]), jeff("Gut.", ["at": now - 3_500_000]), user("ja", ["at": now])])
    try await h.read(store)
    XCTAssertEqual(texts(h), ["ja", "Gut.", "ja"])
  }

  func testItNeverGoesByTimeAlone() {
    let sent = Sent(line: .pending("Setz um", []), at: now - 3_600_000, users: 1)
    XCTAssertEqual(SentNow.show([ChatLine(id: "a", role: .me, text: "Hallo")], [sent]).count, 2, "an hour in Hermes' queue")
  }

  func testAStoredMessageThatLeavesTheHistoryDoesNotComeBack() async throws {
    let h = try await page()
    try await store.send(ses(), "Setz um")
    srv.store(old + [user("Setz um")])
    try await h.read(store)
    srv.store([jeff("Zusammenfassung.")])  // /compact
    try await h.read(store)
    XCTAssertEqual(texts(h), ["Zusammenfassung."])
  }

  func testAFailedSendTakesTheBubbleBack() async throws {
    let h = try await page()
    srv.refuse(true)
    do { try await store.send(ses(), "Setz um"); XCTFail("should fail") } catch {}
    XCTAssertEqual(texts(h), ["Hallo", "Gut."])
    XCTAssertNil(store.sent["s1"])
  }

  func testASlashCommandHasNoBubble() async throws {
    let h = try await page()
    try await store.send(ses(), "/usage")
    XCTAssertEqual(texts(h), ["Hallo", "Gut."])
  }

  func testTheAnswerToAQuestionStaysAlsoInOtherWords() async throws {
    let h = try await page()
    try await store.send(ses("waiting"), "die erste")
    XCTAssertTrue(srv.requests.contains { $0.hasSuffix("/answer") })
    try await h.read(store)
    XCTAssertEqual(texts(h), ["Hallo", "Gut.", "die erste"])
    srv.store(old + [user("Erste Option", ["answer": true]), jeff("Gut, die erste.")])
    try await h.read(store)
    XCTAssertEqual(texts(h), ["Hallo", "Gut.", "Erste Option", "Gut, die erste."])
  }

  func testItReadsAgainUntilStoredAndLeavesThePageAloneMeanwhile() async throws {
    let h = try await page()
    try await store.send(ses(), "Setz um")
    let t = Task { await h.follow("s1", store) }
    srv.store(old + [jeff("Zwischenstand")])
    try await Task.sleep(for: .seconds(2.5))
    XCTAssertEqual(texts(h), ["Hallo", "Gut.", "Setz um"], "nothing moves while Alex may be reading")
    srv.store(old + [user("Setz um"), jeff("Fertig.")])
    await t.value
    XCTAssertEqual(texts(h), ["Hallo", "Gut.", "Setz um", "Fertig."])
    let n = srv.reads()
    try await Task.sleep(for: .seconds(2.5))
    XCTAssertEqual(srv.reads(), n, "stored: no more reads")
  }

  /// It waits for the state, never for a time alone: first it really reads, then the page is left and the task has to end,
  /// then two of its pauses pass without a read. A session of its own, so no other page's reads count.
  func testLeavingThePageStopsTheReads() async throws {
    let id = "verlassen"
    store.upsert(ses("replied", id)); srv.store(old)
    let h = History(); h.open(id)
    try await h.read(store)
    try await store.send(ses("replied", id), "Setz um")
    let n0 = srv.reads(id)
    var over = false
    let t = Task { await h.follow(id, store); over = true }
    try await until("die offene Seite liest weiter", 8) { self.srv.reads(id) >= n0 + 2 }
    XCTAssertFalse(over, "noch nicht gespeichert: sie liest weiter")
    t.cancel()
    try await until("verlassen: das Lesen endet", 2) { over }
    let n = srv.reads(id)
    try await Task.sleep(for: .seconds(2 * SentNow.pause(0) + 0.5))
    XCTAssertEqual(srv.reads(id), n, "nach dem Verlassen liest niemand mehr")
  }
  private func until(_ what: String, _ s: Double, line: UInt = #line, _ ok: () -> Bool) async throws {
    for _ in 0..<Int(s * 50) { if ok() { return }; try await Task.sleep(for: .milliseconds(20)) }
    XCTFail(what, line: line)
  }

  // MARK: a new session, Jeff's chat, T3, side questions

  func testTheFirstMessageOfANewSessionShowsOnce() async throws {
    store.upsert(ses("running"))
    store.started("s1", .pending("Los", []), at: now)
    let h = History(); h.open("s1")
    XCTAssertEqual(texts(h), ["Los"])
    srv.store([])
    try await h.read(store)
    XCTAssertEqual(texts(h), ["Los"])
    srv.store([user("Los"), jeff("Läuft.")])
    try await h.read(store)
    XCTAssertEqual(texts(h), ["Los", "Läuft."])
  }

  func testJeffsChatKeepsTheSecondJa() async throws {
    store.upsert(ses())
    srv.store([user("ja"), jeff("Gut.")])
    let c = Chat(remember: false); c.open("s1", store: store); await c.reload(store)
    await c.send("ja", store: store)
    await c.reload(store)
    XCTAssertEqual(c.lines(store).map(\.text), ["ja", "Gut.", "ja"])
  }

  func testAFailedFirstMessageLeavesJeffsChatEmpty() async {
    srv.refuse(true)
    let c = Chat(remember: false)
    await c.send("Hallo", store: store)
    XCTAssertTrue(c.lines(store).isEmpty)
    XCTAssertNotNil(c.error)
  }

  func testSpokenWordsShowInAnExistingSession() async throws {
    let h = try await page()
    try await store.send(ses(), "Wie weit bist du?", voice: true)
    XCTAssertEqual(texts(h).last, "Wie weit bist du?")
  }

  func testAFollowUpInASideQuestionShowsBeforeTheQuestionIsStored() {
    let l = fromFork([ChatLine(id: "a", role: .jeff, text: "Verlauf"), .pending("Und noch?", [])], "Warum?")
    XCTAssertEqual(l.lines.map(\.text), ["Warum?", "Und noch?"])
  }

  func testTheStoredMessageTakesTheSamePlaceOnThePage() async throws {
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let long = (0..<6).flatMap { [user("Frage \($0)"), jeff(String(repeating: "Ein Satz über mehrere Zeilen. ", count: 12))] }
    let h = try await page(long)
    let w = UIWindow(windowScene: scene)
    w.frame = CGRect(x: 0, y: 0, width: 375, height: 667)
    w.rootViewController = UIHostingController(rootView: Page(h: h).environment(store))
    w.isHidden = false
    defer { w.isHidden = true }
    try await Task.sleep(for: .milliseconds(900))
    try await store.send(ses(), "Setz um")
    try await Task.sleep(for: .milliseconds(900))
    let before = shot(w)
    srv.store(long + [user("Setz um")])
    try await h.read(store)
    for ms in [20, 60, 400] {
      try await Task.sleep(for: .milliseconds(ms))
      XCTAssertLessThan(moved(shot(w), before), 0.0005, "nothing moves when the stored message comes in")
    }
  }
  private struct Page: View {
    @Environment(Store.self) private var store
    let h: History
    var body: some View { Transcript(lines: store.shown("s1", h.stored)) { EmptyView() } }
  }
  private func shot(_ w: UIWindow) -> [UInt8] {
    let f = UIGraphicsImageRendererFormat(); f.scale = 1
    let cg = UIGraphicsImageRenderer(bounds: w.bounds, format: f).image { _ in w.drawHierarchy(in: w.bounds, afterScreenUpdates: true) }.cgImage!
    var px = [UInt8](repeating: 0, count: cg.width * cg.height * 4)
    CGContext(data: &px, width: cg.width, height: cg.height, bitsPerComponent: 8, bytesPerRow: cg.width * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
      .draw(cg, in: CGRect(x: 0, y: 0, width: cg.width, height: cg.height))
    return px
  }
  /// The share of the page that visibly changed (one line moving by a point is far more than the limit).
  private func moved(_ a: [UInt8], _ b: [UInt8]) -> Double {
    Double(zip(a, b).count { abs(Int($0) - Int($1)) > 24 }) / Double(max(a.count, 1))
  }
}
