// A tapped push leads into the right place: the shared session view for a session, the Eingang for an item.
import XCTest
@testable import Jeff

final class PushTargetTests: XCTestCase {
  func testSessionWins() {
    let t = PushTarget.of(["sessionId": "hermes~abc", "itemId": "mail:b:1", "aps": ["badge": 2]])
    XCTAssertEqual(t, .session("hermes~abc"))
    XCTAssertEqual(t.tab, 0)
    XCTAssertEqual(t.session, "hermes~abc")
  }

  func testItemOpensEingang() {
    let t = PushTarget.of(["itemId": "mail:b:1"])
    XCTAssertEqual(t, .item("mail:b:1"))
    XCTAssertEqual(t.tab, 1)
    XCTAssertNil(t.session)
  }

  func testSummaryOpensHome() {
    XCTAssertEqual(PushTarget.of(["aps": ["alert": ["title": "3 Sessions brauchen dich"]]]), .home)
    XCTAssertEqual(PushTarget.of(["sessionId": ""]), .home)
    XCTAssertEqual(PushTarget.home.tab, 0)
  }
}
