// GPT Live → the Live Activity's state (Core/LiveActivityController.swift).
import XCTest
@testable import Jeff

final class LiveCallStateTests: XCTestCase {
  private func of(_ p: GPTLive.Phase?, speaking: Bool = false, muted: Bool = false, mic: Double = 0, voice: Double = 0) -> LiveCallAttributes.ContentState? {
    LiveCallState.of(phase: p, speaking: speaking, muted: muted, micAudio: mic, voiceAudio: voice, spin: 3)
  }

  func testNoCallNoActivity() {
    XCTAssertNil(of(nil))
    XCTAssertNil(of(.ended))
    XCTAssertNil(of(.error))
  }

  func testModes() {
    XCTAssertEqual(of(.connecting)?.mode, .connecting)
    XCTAssertEqual(of(.listening)?.mode, .listening)
    XCTAssertEqual(of(.listening, speaking: true)?.mode, .speaking)
    XCTAssertEqual(of(.listening, muted: true)?.mode, .muted)
    XCTAssertEqual(of(.asking)?.mode, .thinking)
    XCTAssertEqual(of(.asking, speaking: true)?.mode, .speaking)
  }

  func testLevelFollowsTheVoiceThatIsLive() {
    // gain 4.5: 0.02 → 0.09 (quiet), 0.06 → 0.27 (talking), 0.2 → 0.9 (loud)
    XCTAssertEqual(of(.listening, mic: 0.02)?.level, 0)
    XCTAssertEqual(of(.listening, mic: 0.06)?.level, 1)
    XCTAssertEqual(of(.listening, mic: 0.2)?.level, 2)
    XCTAssertEqual(of(.listening, speaking: true, mic: 0.2, voice: 0.06)?.level, 1)
    XCTAssertEqual(of(.asking, mic: 0.2)?.level, 0)
    XCTAssertEqual(of(.listening, muted: true, mic: 0.2)?.level, 0)
  }

  func testSpinOnlyWithVoice() {
    XCTAssertEqual(of(.listening, mic: 0.2)?.spin, 3)
    XCTAssertEqual(of(.listening)?.spin, 0)
  }

  func testThrottle() {
    let a = LiveCallAttributes.ContentState(mode: .listening, level: 1, spin: 1)
    let louder = LiveCallAttributes.ContentState(mode: .listening, level: 2, spin: 2)
    let speaks = LiveCallAttributes.ContentState(mode: .speaking, level: 1, spin: 2)
    XCTAssertTrue(LiveCallState.due(a, after: nil, since: 0))
    XCTAssertFalse(LiveCallState.due(louder, after: a, since: 0.4))
    XCTAssertTrue(LiveCallState.due(louder, after: a, since: 1.1))
    XCTAssertTrue(LiveCallState.due(speaks, after: a, since: 0.1))
    XCTAssertFalse(LiveCallState.due(a, after: a, since: 5))
  }
}
