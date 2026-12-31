// From PinchDesk (MIT, © 2026 PinchDesk contributors), changed for Jeff. See ios/THIRD_PARTY_NOTICES.md.
import XCTest
@testable import Jeff

final class RemoteScrollTests: XCTestCase {
    func testAppleMessageLayout() throws {
        let scroll = RemoteScroll(x: 0, y: -25, linesX: 0, linesY: -2, phase: .changed, momentum: .none)
        let message = scroll.appleMessage(x: 700, y: 450)

        XCTAssertEqual(message.count, 58)
        XCTAssertEqual(message.prefix(8), Data([23, 0, 0, 54, 0, 1, 0, 11]))
        let body = Data(message.dropFirst(4))
        XCTAssertEqual(Int16(bitPattern: try body.uint16BE(at: 6)), -2)
        XCTAssertEqual(Int32(bitPattern: try body.uint32BE(at: 0x0e)), -163_840) // -2.5 lines
        XCTAssertEqual(Int32(bitPattern: try body.uint32BE(at: 0x1a)), -25)
        XCTAssertEqual(try body.uint32BE(at: 0x22), 2)
        XCTAssertEqual(try body.uint32BE(at: 0x26), 0)
        XCTAssertEqual(try body.uint32BE(at: 0x2e), 2)
        XCTAssertEqual(try body.uint16BE(at: 0x32), 700)
        XCTAssertEqual(try body.uint16BE(at: 0x34), 450)
    }

    func testEveryPixelOfTravelArrives() {
        var motion = ScrollMotion()
        motion.begin(scale: 1.5)
        var steps: [RemoteScroll] = []
        for _ in 0..<40 {
            motion.move(by: CGPoint(x: 0, y: 1.3))
            steps += motion.tick(1 / 60)
        }
        steps += motion.end(velocity: .zero)

        XCTAssertEqual(steps.map(\.y).reduce(0, +), 78, accuracy: 1)
        XCTAssertEqual(steps.first?.phase, .began)
        XCTAssertEqual(steps.last?.phase, .ended)
        XCTAssertTrue(steps.dropFirst().dropLast().allSatisfy { $0.phase == .changed })
        XCTAssertFalse(motion.isActive)
    }

    func testFlickCoastsAndSettles() {
        var motion = ScrollMotion()
        motion.begin(scale: 1)
        motion.move(by: CGPoint(x: 0, y: 20))
        _ = motion.tick(1 / 60)
        _ = motion.end(velocity: CGPoint(x: 30, y: 1_000))

        var steps: [RemoteScroll] = []
        var frames = 0
        while motion.isActive, frames < 600 {
            steps += motion.tick(1 / 60)
            frames += 1
        }
        XCTAssertLessThan(frames, 180)
        XCTAssertEqual(steps.first?.momentum, .began)
        XCTAssertEqual(steps.last?.momentum, .ended)
        XCTAssertTrue(steps.allSatisfy { $0.phase == .none && $0.x == 0 })
        let distances = steps.dropLast().map(\.y)
        XCTAssertGreaterThan(distances.reduce(0, +), 300)
        XCTAssertGreaterThan(distances.first!, distances.last!)
    }

    func testTouchingStopsCoasting() {
        var motion = ScrollMotion()
        motion.begin(scale: 1)
        motion.move(by: CGPoint(x: 0, y: 20))
        _ = motion.end(velocity: CGPoint(x: 0, y: 1_000))
        _ = motion.tick(1 / 60)
        XCTAssertEqual(motion.stop(), [RemoteScroll(momentum: .ended)])
        XCTAssertEqual(motion.tick(1 / 60), [])
    }

    func testNearlyVerticalScrollStaysVertical() {
        var motion = ScrollMotion()
        motion.begin(scale: 1)
        for _ in 0..<10 { motion.move(by: CGPoint(x: 1, y: 5)) }
        let step = motion.tick(1 / 60).first
        XCTAssertEqual(step?.y, 50)
        XCTAssertEqual(step?.x, 0)
    }
}
