// The usage strip's rules (80 %, 0 %, 100 %, missing, too old, reset passed) and the link to Jeff's window.
import XCTest
@testable import Jeff_Launcher

final class UsageTests: XCTestCase {
  private let now = Date(timeIntervalSince1970: 1_798_012_800) // Wed 23 Dec 2026, 08:00 UTC
  private var vienna: Calendar { var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "Europe/Vienna")!; return c }

  private func line(_ kind: UsageAccount.Window.Kind = .session, _ used: Double?, reset: Double? = 3600, valid: Double? = 600) -> UsageLine {
    let ms = now.timeIntervalSince1970 * 1000
    return UsageLine(.init(kind: kind, used: used, resetsAt: reset.map { ms + $0 * 1000 }, validUntil: valid.map { ms + $0 * 1000 }), now: now)
  }

  func testEightyPercentTurnsOrange() {
    XCTAssertFalse(line(.session, 79.4).hot)
    XCTAssertEqual(line(.session, 79.4).percent, 79)
    XCTAssertTrue(line(.session, 79.6).hot, "shown as 80 %, so orange")
    XCTAssertTrue(line(.session, 80).hot)
    XCTAssertTrue(line(.week, 100).hot)
    XCTAssertEqual(line(.week, 100).percent, 100)
  }

  func testZeroIsANumberAndMissingIsNot() {
    XCTAssertEqual(line(.session, 0).percent, 0)
    XCTAssertFalse(line(.session, 0).hot)
    XCTAssertNil(line(.session, nil).percent)
    XCTAssertEqual(line(.session, nil).spoken(now: now), "5 Stunden nicht verfügbar")
  }

  func testStaleOrPastResetIsNotAvailable() {
    XCTAssertNil(line(.session, 42, valid: 0).percent)
    XCTAssertNil(line(.session, 42, valid: -1).percent)
    XCTAssertNil(line(.session, 42, valid: nil).percent)
    XCTAssertNil(line(.session, 42, valid: -1).reset, "no reset without its number")
  }

  func testResetWords() {
    XCTAssertEqual(line(.session, 42, reset: 8400).resetText(now: now, calendar: vienna), "11:20")
    XCTAssertEqual(line(.week, 61, reset: 2 * 86_400).resetText(now: now, calendar: vienna), "Fr")
    XCTAssertEqual(line(.week, 61, reset: 8400).resetText(now: now, calendar: vienna), "11:20", "the week ends today: the time")
    XCTAssertEqual(line(.session, 42, reset: 16 * 3600).resetText(now: now, calendar: vienna), "01:00", "five hours over midnight stay a time")
    XCTAssertNil(line(.session, 42, reset: nil).resetText(now: now, calendar: vienna))
    XCTAssertEqual(line(.session, 42, reset: 8400).spoken(now: now, calendar: vienna), "5 Stunden 42 Prozent verbraucht, Reset um 11:20 Uhr")
    XCTAssertEqual(line(.week, 61, reset: 2 * 86_400).spoken(now: now, calendar: vienna), "Woche 61 Prozent verbraucht, Reset am Freitag")
  }

  func testDecodesTheServersAnswer() throws {
    let json = #"{"accounts":[{"id":"codex","label":"Codex","provider":"openai","windows":[{"kind":"week","used":28,"resetsAt":1798326049000,"fetchedAt":1,"validUntil":1798012900000}]},{"id":"team-make","label":"team-make","provider":"claude","windows":[{"kind":"session","used":null,"resetsAt":null,"fetchedAt":null,"validUntil":null}]}]}"#
    let a = try JSONDecoder().decode(UsageList.self, from: Data(json.utf8)).accounts
    XCTAssertEqual(UsageLine(a[0].windows[0], now: now).percent, 28)
    XCTAssertNil(UsageLine(a[1].windows[0], now: now).percent)
  }

  /// A question can cost a model call: a closed launcher never asks.
  @MainActor func testAsksOnlyWhileTheStripIsInSight() async throws {
    let store = JeffStore()
    var asked = 0
    store.fetchUsage = { asked += 1; return nil }
    await store.loadUsage()
    XCTAssertEqual(asked, 0)
    store.showUsage(true)
    for _ in 0..<100 where asked == 0 { try await Task.sleep(for: .milliseconds(10)) }
    XCTAssertEqual(asked, 1)
    store.showUsage(false)
    await store.loadUsage()
    XCTAssertEqual(asked, 1)
  }

  /// Jeff's window asks through macOS' notification centre and gets its own id back; "status" opens nothing.
  @MainActor func testShellLinkAnswersAndOpensOnlyWhenAsked() async {
    let prefix = "dev.mosesgdev.jeff.launcher.test-\(UUID().uuidString)"
    var opened = 0
    let link = ShellLink(prefix: prefix, shortcut: { "⌘Space" }, open: { opened += 1 })
    defer { link.stop() }
    let c = DistributedNotificationCenter.default()
    for (what, id, want) in [("status", "a", 0), ("open", "b", 1)] {
      let got = expectation(forNotification: .init("\(prefix).answer"), object: nil, notificationCenter: c) {
        $0.userInfo?["id"] as? String == id && $0.userInfo?["shortcut"] as? String == "⌘Space"
      }
      c.postNotificationName(.init("\(prefix).request"), object: nil, userInfo: ["id": id, "do": what], deliverImmediately: true)
      await fulfillment(of: [got], timeout: 5)
      XCTAssertEqual(opened, want)
    }
  }

  /// Jeff's window answers with the call's state; one that is not there is started once and asked again with the same id.
  @MainActor func testCallLinkAsksUntilJeffAnswers() async {
    let prefix = "dev.mosesgdev.jeff.call.test-\(UUID().uuidString)"
    let c = DistributedNotificationCenter.default()
    var launched = 0, states: [Bool] = [], said: [String] = []
    let link = CallLink(prefix: prefix, every: .milliseconds(80), changed: { states.append($0) }, say: { said.append($0) }, launch: { launched += 1; return true })
    defer { link.stop() }
    let twice = expectation(description: "asked again")
    var ids: [String] = []
    let o = c.addObserver(forName: .init("\(prefix).request"), object: nil, queue: .main) { n in
      let what = n.userInfo?["do"] as? String, id = n.userInfo?["id"] as? String ?? ""
      MainActor.assumeIsolated {
        guard what == "start" else { return }
        ids.append(id)
        guard ids.count == 2 else { return }
        c.postNotificationName(.init("\(prefix).state"), object: nil, userInfo: ["id": id, "on": true], deliverImmediately: true)
        twice.fulfill()
      }
    }
    defer { c.removeObserver(o) }
    link.ask(.start)
    await fulfillment(of: [twice], timeout: 5)
    for _ in 0..<50 where !link.calling { try? await Task.sleep(for: .milliseconds(20)) }
    XCTAssertTrue(link.calling)
    XCTAssertEqual(Set(ids).count, 1)
    XCTAssertEqual(launched, 1)
    XCTAssertEqual(states, [true])
    XCTAssertEqual(said, [])
  }

  /// ⌃⌥J is no other shortcut of the launcher; the command hangs up while a call runs.
  @MainActor func testCallCommandAndShortcut() {
    let all: [KeyShortcut] = [.launcher, .switcher, .clipboard, .textActions, .colorPicker, .call]
    XCTAssertEqual(Set(all).count, all.count)
    XCTAssertEqual(KeyShortcut.call.label, "⌃⌥J")
    XCTAssertFalse(KeyShortcut.call.systemReserved)
    var d = Ranking.Data()
    XCTAssertEqual(Ranking.hits("anrufen", d).first?.title, "Jeff anrufen")
    d.calling = true
    XCTAssertEqual(Ranking.hits("auflegen", d).first?.title, "Auflegen")
    XCTAssertEqual(Ranking.hits("auflegen", d).first?.target, .command(.call))
  }
}
