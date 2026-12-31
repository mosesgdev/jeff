// From PinchDesk (MIT, © 2026 PinchDesk contributors), changed for Jeff. See ios/THIRD_PARTY_NOTICES.md.
import XCTest
@testable import Jeff

final class LinkWatchTests: XCTestCase {
    func testAStillScreenIsLeftAlone() {
        var watch = LinkWatch()
        watch.heard(at: 0)
        XCTAssertEqual(watch.check(at: 600), .wait)
    }

    func testAnAnsweredClickNeedsNoProbe() {
        var watch = LinkWatch()
        watch.acted(at: 10)
        watch.pictureArrived()
        XCTAssertEqual(watch.check(at: 30), .wait)
    }

    func testSilenceAfterAClickIsProbedOnceAndThenGivenUp() {
        var watch = LinkWatch()
        watch.acted(at: 10)
        XCTAssertEqual(watch.check(at: 10.9), .wait)
        // More clicks do not push the moment away.
        watch.acted(at: 10.9)
        XCTAssertEqual(watch.check(at: 11), .probe)
        XCTAssertEqual(watch.check(at: 11.25), .wait)
        XCTAssertEqual(watch.check(at: 18.9), .wait)
        XCTAssertEqual(watch.check(at: 19), .giveUp)
    }

    func testAnAnswerToTheProbeStartsOver() {
        var watch = LinkWatch()
        watch.acted(at: 10)
        XCTAssertEqual(watch.check(at: 11), .probe)
        watch.pictureArrived()
        XCTAssertEqual(watch.check(at: 60), .wait)
        watch.acted(at: 60)
        XCTAssertEqual(watch.check(at: 61), .probe)
    }

    func testABigPictureOnASlowLinkIsNotTakenForSilence() {
        var watch = LinkWatch()
        watch.acted(at: 10)
        for second in 11...40 {
            watch.heard(at: TimeInterval(second) - 0.1)
            XCTAssertEqual(watch.check(at: TimeInterval(second)), .wait)
        }
        XCTAssertEqual(watch.check(at: 41), .probe)
    }
}
