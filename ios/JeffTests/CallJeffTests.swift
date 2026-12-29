// "Jeff anrufen" (JeffApp.swift CallJeffIntent): one wish starts one call, in no Bereich, and never a second one.
import AppIntents
import XCTest
@testable import Jeff

@MainActor final class CallJeffTests: XCTestCase {
  func testIntentLeavesOneWish() async throws {
    _ = CallOrder.shared.take()
    XCTAssertTrue(CallJeffIntent.openAppWhenRun)
    _ = try await CallJeffIntent().perform()
    _ = try await CallJeffIntent().perform()
    XCTAssertTrue(CallOrder.shared.take())
    XCTAssertFalse(CallOrder.shared.take(), "a second window finds nothing")
  }

  func testRunningCallGoesOn() async {
    let live = GPTLive()
    XCTAssertFalse(live.inCall)
    live.demo("think")
    XCTAssertTrue(live.inCall)
    let lines = live.lines
    await live.start { _, _, _ in XCTFail("no second call"); return "" }
    XCTAssertEqual(live.phase, .asking)
    XCTAssertEqual(live.lines, lines)
    live.demo("error")
    XCTAssertFalse(live.inCall, "after an error a new call may start")
    live.stop()
    XCTAssertNil(live.phase)
  }

  func testNoBereichNoProject() {
    let t = NewTarget(area: nil, project: nil)
    let b = NewTalk.body("Hallo", t)
    XCTAssertTrue(b["area"] is NSNull)
    XCTAssertNil(b["project"])
    XCTAssertEqual(b["title"] as? String, "Gespräch mit Jeff")
    XCTAssertEqual(b["call"] as? Bool, true, "the server keeps it as a call")
  }

  /// No link of the app starts a call: it has no URL scheme at all.
  func testNoLinkIntoTheApp() {
    XCTAssertNil(Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes"))
  }
}
