// From PinchDesk (MIT, © 2026 PinchDesk contributors), changed for Jeff. See ios/THIRD_PARTY_NOTICES.md.
import XCTest
@testable import Jeff

final class TouchInterpreterTests: XCTestCase {
    private var touch = TouchInterpreter()

    /// Moves fingers by `step` for each frame at 60 Hz.
    private func drag(_ fingers: [Int: CGPoint], by steps: [Int: CGPoint], frames: Int, from time: TimeInterval) -> [TouchAction] {
        var points = fingers
        var actions: [TouchAction] = []
        for frame in 1...frames {
            for (id, step) in steps { points[id] = CGPoint(x: points[id]!.x + step.x, y: points[id]!.y + step.y) }
            actions += touch.moved(points, at: time + Double(frame) / 60)
        }
        return actions
    }

    private func isScroll(_ action: TouchAction) -> Bool {
        switch action {
        case .scrollBegan, .scrollMoved, .scrollEnded: return true
        default: return false
        }
    }

    func testTapsReportTheirFingerCount() {
        _ = touch.began([1: .zero], at: 0)
        XCTAssertEqual(touch.ended([1], at: 0.1), [.tap(.zero, fingers: 1)])

        _ = touch.began([1: .zero], at: 1)
        _ = touch.began([2: CGPoint(x: 60, y: 0)], at: 1.03)
        XCTAssertEqual(touch.ended([1], at: 1.1), [])
        XCTAssertEqual(touch.ended([2], at: 1.12), [.tap(CGPoint(x: 30, y: 0), fingers: 2)])
    }

    func testFingersLandingApartStillScroll() {
        _ = touch.began([1: CGPoint(x: 100, y: 300)], at: 0)
        let early = drag([1: CGPoint(x: 100, y: 300)], by: [1: CGPoint(x: 0, y: -4)], frames: 3, from: 0)
        XCTAssertEqual(early.first, .slideBegan(CGPoint(x: 100, y: 300)))
        XCTAssertEqual(touch.began([2: CGPoint(x: 160, y: 300)], at: 0.06), [.slideEnded(velocity: .zero)])

        let start = [1: CGPoint(x: 100, y: 288), 2: CGPoint(x: 160, y: 300)]
        let step = CGPoint(x: 0, y: -5)
        let actions = drag(start, by: [1: step, 2: step], frames: 6, from: 0.06)
        XCTAssertFalse(actions.isEmpty)
        XCTAssertTrue(actions.allSatisfy(isScroll))
    }

    func testCloseFingersDriftingApartScrollRatherThanZoom() {
        // A tenth of the spread used to be enough to turn this into a pinch.
        let start = [1: CGPoint(x: 100, y: 300), 2: CGPoint(x: 150, y: 300)]
        _ = touch.began(start, at: 0)
        let actions = drag(start, by: [1: CGPoint(x: -1, y: -6), 2: CGPoint(x: 1, y: -7)], frames: 10, from: 0)
        XCTAssertFalse(actions.isEmpty)
        XCTAssertTrue(actions.allSatisfy(isScroll))
    }

    func testPinchWithOneStillFingerZooms() {
        let start = [1: CGPoint(x: 100, y: 300), 2: CGPoint(x: 160, y: 300)]
        _ = touch.began(start, at: 0)
        let actions = drag(start, by: [1: .zero, 2: CGPoint(x: 5, y: 0)], frames: 12, from: 0)
        guard case .pinchBegan = actions.first, case .pinchMoved(let scale, _) = actions.last else {
            return XCTFail("\(actions)")
        }
        XCTAssertGreaterThan(scale, 1.2)
    }

    func testFirstFingerUpEndsAScrollWithItsSpeed() {
        let start = [1: CGPoint(x: 100, y: 300), 2: CGPoint(x: 160, y: 300)]
        _ = touch.began(start, at: 0)
        let step = CGPoint(x: 0, y: -10)
        _ = drag(start, by: [1: step, 2: step], frames: 10, from: 0)
        guard case .scrollEnded(let velocity)? = touch.ended([1], at: 10.0 / 60 + 0.005).first else { return XCTFail() }
        XCTAssertEqual(velocity.y, -600, accuracy: 20)
        XCTAssertEqual(touch.moved([2: CGPoint(x: 160, y: 100)], at: 0.2), [])
        XCTAssertEqual(touch.ended([2], at: 0.21), [])
    }

    func testRestingBeforeLiftingDoesNotCoast() {
        let start = [1: CGPoint(x: 100, y: 300), 2: CGPoint(x: 160, y: 300)]
        _ = touch.began(start, at: 0)
        let step = CGPoint(x: 0, y: -10)
        _ = drag(start, by: [1: step, 2: step], frames: 10, from: 0)
        XCTAssertEqual(touch.ended([1, 2], at: 0.5), [.scrollEnded(velocity: .zero)])
    }

    func testStripScrollsWithOneFinger() {
        touch.scrollStrip = CGRect(x: 300, y: 0, width: 44, height: 400)
        let start = [1: CGPoint(x: 320, y: 200)]
        _ = touch.began(start, at: 0)
        XCTAssertFalse(touch.isWaitingForHold)
        let actions = drag(start, by: [1: CGPoint(x: 0, y: 5)], frames: 6, from: 0)
        XCTAssertFalse(actions.isEmpty)
        XCTAssertTrue(actions.allSatisfy(isScroll))
    }

    func testHoldThenMoveDragsAndLiftingWithoutMovingDoesNot() {
        _ = touch.began([1: .zero], at: 0)
        XCTAssertEqual(touch.holdElapsed(), [.holdBegan(.zero)])
        XCTAssertEqual(touch.moved([1: CGPoint(x: 10, y: 0)], at: 0.5), [.dragMoved(CGPoint(x: 10, y: 0))])
        XCTAssertEqual(touch.ended([1], at: 0.6), [.holdEnded(CGPoint(x: 10, y: 0), moved: true)])

        _ = touch.began([1: .zero], at: 1)
        _ = touch.holdElapsed()
        XCTAssertEqual(touch.ended([1], at: 1.6), [.holdEnded(.zero, moved: false)])
    }

    func testMovesDeliveredInOneBurstAreNotLost() {
        _ = touch.began([1: .zero], at: 0)
        XCTAssertEqual(touch.moved([1: CGPoint(x: 100, y: 0)], at: 0.1), [
            .slideBegan(.zero),
            .slideMoved(CGPoint(x: 100 - TouchInterpreter.slideSlop, y: 0), speed: 0)
        ])
    }

    func testThreeFingerSwipe() {
        let start = [1: CGPoint(x: 80, y: 300), 2: CGPoint(x: 140, y: 300), 3: CGPoint(x: 200, y: 300)]
        _ = touch.began(start, at: 0)
        let step = CGPoint(x: 0, y: -9)
        XCTAssertEqual(drag(start, by: [1: step, 2: step, 3: step], frames: 10, from: 0), [.swipe(.up)])
    }
}
