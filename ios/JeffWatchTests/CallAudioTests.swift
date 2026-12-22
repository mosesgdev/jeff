// The watch call's sound (CallAudio) and its report (CallDiag), in the watch Simulator. Without the mic (no audio
// session, no permission prompt): the player side is where the real watch crashed and stayed silent.
import AVFoundation
import XCTest
@testable import JeffWatch

final class CallAudioTests: XCTestCase {
  private func voice(_ seq: UInt16, loud: Bool = true) -> Data {
    var c = ADPCM.Coder()
    let pcm = (0..<CallFrame.samples).map { i in loud ? Int16(8000 * sin(Double(i) * 2 * .pi * 440 / 16000)) : 0 }
    return loud ? ADPCM.encode(seq: seq, pcm, &c) : ADPCM.silence(seq: seq, c)
  }

  private func wait(_ ok: () -> Bool, _ s: TimeInterval = 3) {
    let end = Date().addingTimeInterval(s)
    while !ok() && Date() < end { RunLoop.current.run(until: Date().addingTimeInterval(0.05)) }
  }

  func testInterruptAndPlayWithAStoppedEngineDoNotCrashAndBringItBack() throws {
    let a = CallAudio(mic: false)
    try a.start(.init())
    defer { a.stop() }
    XCTAssertTrue(a.running)
    a.stopEngineBehindItsBack()
    XCTAssertFalse(a.running)
    // The old code called player.play() here (an Objective-C exception on a stopped engine: the app was gone).
    a.interrupt()
    a.settle()
    a.cutFrom(0)
    a.play(voice(0))
    a.play(voice(1))
    a.settle()
    XCTAssertTrue(a.running, "a frame to play starts the stopped engine again")
    XCTAssertEqual(a.stats.restarts, 1)
    XCTAssertEqual(a.stats.cuts, 1)
    XCTAssertEqual(a.stats.got, 2)
  }

  func testAStoppedEngineThatCannotBeRestartedYetDropsFramesInsteadOfCrashing() throws {
    let a = CallAudio(mic: false)
    try a.start(.init())
    defer { a.stop() }
    a.stopEngineBehindItsBack()
    a.play(voice(0))
    a.settle()
    XCTAssertTrue(a.running)
    // Within a second of that restart: no second one (no loop), the frame is dropped.
    a.stopEngineBehindItsBack()
    a.play(voice(1))
    a.settle()
    XCTAssertFalse(a.running)
    XCTAssertEqual(a.stats.stopped, 1)
    XCTAssertEqual(a.stats.restarts, 1)
  }

  func testAConfigurationChangeMidCallStartsAStoppedEngineAgainAndLeavesARunningOneAlone() throws {
    let a = CallAudio(mic: false)
    try a.start(.init())
    defer { a.stop() }
    let e = try XCTUnwrap(a.engineForTests)
    NotificationCenter.default.post(name: .AVAudioEngineConfigurationChange, object: e)
    a.settle()
    XCTAssertEqual(a.stats.changes, 1)
    XCTAssertEqual(a.stats.restarts, 0, "a change that stopped nothing is no reason to start over")
    a.stopEngineBehindItsBack()
    NotificationCenter.default.post(name: .AVAudioEngineConfigurationChange, object: e)
    a.settle()
    XCTAssertEqual(a.stats.changes, 2)
    XCTAssertEqual(a.stats.restarts, 1)
    XCTAssertTrue(a.running)
    a.play(voice(0))
    a.settle()
    XCTAssertEqual(a.stats.stopped, 0)
  }

  func testStartAndStopManyTimesInARow() throws {
    let a = CallAudio(mic: false)
    for i in 0..<6 {
      try a.start(.init())
      XCTAssertTrue(a.running)
      a.play(voice(UInt16(i)))
      if i % 2 == 0 { a.interrupt() }
      a.stop()
      XCTAssertFalse(a.running)
    }
    a.stop()
    // Frames after the end go nowhere.
    let got = a.stats.got
    a.play(voice(9))
    a.settle()
    XCTAssertEqual(a.stats.got, got)
  }

  func testAfterACutOnlyJeffsNextTurnPlays() throws {
    let a = CallAudio(mic: false)
    try a.start(.init())
    defer { a.stop() }
    a.play(voice(0))
    a.settle()
    a.interrupt()
    a.settle()
    // Before the server names where Jeff is new, frames wait: the old turn's are dropped then, the next one's play.
    a.play(voice(1))
    a.play(voice(4))
    a.settle()
    XCTAssertEqual(a.stats.cut, 0)
    a.cutFrom(3)
    a.settle()
    XCTAssertEqual(a.stats.cut, 1, "seq 1 was the old turn")
    a.play(voice(5))
    a.settle()
    XCTAssertEqual(a.stats.cut, 1)
    XCTAssertEqual(a.stats.got, 4)
    XCTAssertEqual(a.stats.kept, 3)
  }

  func testJeffsVoiceIsPlayedAndCounted() throws {
    let a = CallAudio(mic: false)
    try a.start(.init())
    defer { a.stop() }
    for s in 0..<3 { a.play(voice(UInt16(s))) }
    a.play(voice(3, loud: false))
    wait({ a.stats.played >= 4 }, 4)
    XCTAssertEqual(a.stats.played, 4, "every frame played to the end")
    XCTAssertEqual(a.stats.heard, 3, "silence markers do not count as heard")
  }

  func testHalfDuplexOnlySilenceGoesOutWhileJeffSpeaks() throws {
    let a = CallAudio(mic: false)
    let sent = Box()
    try a.start(.init(frame: { d in sent.add(d) }))
    defer { a.stop() }
    a.setSending(true)
    let speech = (0..<CallFrame.samples).map { i in Int16(6000 * sin(Double(i) * 2 * .pi * 300 / 16000)) }
    a.feed(speech)
    XCTAssertEqual(sent.sizes.last, 806, "Alex speaking: a full frame")
    for s in 0..<4 { a.play(voice(UInt16(s))) }
    a.settle()
    a.feed(speech)
    XCTAssertEqual(sent.sizes.last, 6, "while Jeff speaks: silence only")
  }
}

private final class Box: @unchecked Sendable {
  private let lock = NSLock()
  private var list: [Int] = []
  func add(_ d: Data) { lock.lock(); list.append(d.count); lock.unlock() }
  var sizes: [Int] { lock.lock(); defer { lock.unlock() }; return list }
}

final class CallDiagTests: XCTestCase {
  private var dir: URL!

  override func setUp() {
    dir = FileManager.default.temporaryDirectory.appendingPathComponent("call-diag-\(UUID().uuidString)")
    CallDiag.use(dir)
  }

  override func tearDown() {
    try? FileManager.default.removeItem(at: dir)
  }

  func testACrashMidCallLeavesItsReportWithTheReasonForTheNextStart() throws {
    CallDiag.begin(77)
    CallDiag.fact("routeOut", "Speaker")
    CallDiag.counts(["voiceGot": 30, "voicePlayed": 0])
    CallDiag.mark("engine running")
    CallDiag.mark("config change, engine stopped")
    CallDiag.simulateCrashReason("Objective-C exception com.apple.coreaudio.avfaudio: player started when engine not running\n")
    // The next start (the app's state is gone, the files are not).
    CallDiag.use(dir)
    XCTAssertTrue(CallDiag.pending().isEmpty)
    CallDiag.recover()
    let r = try XCTUnwrap(CallDiag.pending().first)
    XCTAssertEqual(r.call, 77)
    XCTAssertEqual(r.end, "App beendet mitten im Gespräch")
    XCTAssertEqual(r.last, "config change, engine stopped")
    XCTAssertEqual(r.crash, "Objective-C exception com.apple.coreaudio.avfaudio: player started when engine not running")
    XCTAssertEqual(r.facts["routeOut"], "Speaker")
    XCTAssertEqual(r.counts["voiceGot"], 30)
    let json = CallDiag.json(r)
    XCTAssertTrue(json.contains("\"crash\""))
    XCTAssertTrue(json.contains("player started when engine not running"))
    // Recovered once: a second start finds nothing new.
    CallDiag.recover()
    XCTAssertEqual(CallDiag.pending().count, 1)
    CallDiag.delivered(77)
    XCTAssertTrue(CallDiag.pending().isEmpty)
  }

  func testAKillWithoutACaughtReasonSaysSo() throws {
    CallDiag.begin(5)
    CallDiag.mark("engine running")
    CallDiag.use(dir)
    CallDiag.recover()
    let r = try XCTUnwrap(CallDiag.pending().first)
    XCTAssertTrue(r.crash?.hasPrefix("kein Absturzgrund gefangen") == true)
  }

  func testANormalEndWaitsForTheIPhoneAndLeavesNoOpenCall() throws {
    CallDiag.begin(9)
    CallDiag.mark("engine running")
    let r = try XCTUnwrap(CallDiag.end("Uhr: aufgelegt"))
    XCTAssertEqual(r.end, "Uhr: aufgelegt")
    XCTAssertNil(r.crash)
    CallDiag.use(dir)
    CallDiag.recover()
    XCTAssertEqual(CallDiag.pending().map(\.call), [9])
    XCTAssertEqual(CallDiag.pending().first?.end, "Uhr: aufgelegt")
  }

  func testStepsStayFewAndReportsDoNotPileUp() {
    CallDiag.begin(1)
    for i in 0..<200 { CallDiag.mark("step \(i)") }
    XCTAssertEqual(CallDiag.openReport?.steps.count, CallDiag.maxSteps)
    CallDiag.end("x")
    for c in UInt32(2)...UInt32(12) { CallDiag.begin(c); CallDiag.end("x") }
    XCTAssertLessThanOrEqual(CallDiag.pending().count, 6)
  }
}
