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

final class PushActionTests: XCTestCase {
  func testApproval() {
    let a = PushAction.request(session: "t3~a/b", action: PushAction.allow)
    XCTAssertEqual(a?.path, "/api/sessions/t3~a%2Fb/answer")
    XCTAssertEqual(a?.body, ["choice": "once"])
    XCTAssertEqual(PushAction.request(session: "s", action: PushAction.deny)?.body, ["choice": "deny"])
  }

  func testReplyUsesAnswerOrSend() {
    XCTAssertEqual(PushAction.request(session: "s", action: PushAction.reply, text: " Ja ", via: "answer")?.path, "/api/sessions/s/answer")
    let r = PushAction.request(session: "s", action: PushAction.reply, text: "Weiter", via: "send")
    XCTAssertEqual(r?.path, "/api/sessions/s/send")
    XCTAssertEqual(r?.body, ["text": "Weiter"])
    XCTAssertNil(PushAction.request(session: "s", action: PushAction.reply, text: "  "))
  }

  func testCategories() {
    let ids = Set(PushAction.categories.map(\.identifier))
    XCTAssertEqual(ids, ["JEFF_REPLY", "JEFF_APPROVAL"])
  }
}
