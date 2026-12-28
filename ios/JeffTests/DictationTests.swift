// Dictation (Core/Dictation.swift): the words into the field, the states with their ways out, and that a text only
// lands where it was spoken. No microphone and no server: both are stand-ins.
import AVFoundation
import SwiftUI
import XCTest
@testable import Jeff

private final class FakeMic: DictationMic, @unchecked Sendable {
  private let lock = NSLock()
  private var _log: [String] = []
  var broken = false
  var log: [String] { lock.withLock { _log } }
  func start(_ url: URL) async throws {
    lock.withLock { _log.append("start") }
    if broken { throw APIError(message: "belegt") }
    try Data(repeating: 1, count: 4000).write(to: url)
  }
  func level() async -> Double { 0.5 }
  func stop() async { lock.withLock { _log.append("stop") } }
}

/// mini1 as the test wants it: answers when told.
private actor FakeMini {
  private var waiting: [CheckedContinuation<String, any Error>] = []
  private(set) var calls = 0
  func write(_ url: URL) async throws -> String { calls += 1; return try await withCheckedThrowingContinuation { waiting.append($0) } }
  func say(_ s: String) async { await one().resume(returning: s) }
  func fail(_ m: String) async { await one().resume(throwing: APIError(message: m)) }
  private func one() async -> CheckedContinuation<String, any Error> {
    while waiting.isEmpty { try? await Task.sleep(for: .milliseconds(5)) }
    return waiting.removeFirst()
  }
}

@MainActor final class DictationTests: XCTestCase {
  private var dir: URL!
  override func setUp() async throws { dir = URL.temporaryDirectory.appending(path: UUID().uuidString); Spoken.reset() }
  override func tearDown() async throws { try? FileManager.default.removeItem(at: dir) }

  private func desk(_ mic: FakeMic = FakeMic(), _ mini: FakeMini, allowed: Bool = true) -> Dictation {
    Dictation(mic: mic, dir: dir, allowed: { allowed }, write: { try await mini.write($0) })
  }
  private func until(_ what: String = "", _ f: () -> Bool) async {
    for _ in 0..<400 { if f() { return }; try? await Task.sleep(for: .milliseconds(5)) }
    XCTFail("nicht eingetreten: \(what)")
  }
  private var files: Int { (try? FileManager.default.contentsOfDirectory(atPath: dir.path).filter { $0.hasSuffix(".aac") }.count) ?? 0 }
  private func record(_ d: Dictation, _ place: String, cursor: Int? = nil) async {
    d.start(place, cursor: cursor)
    await until("Aufnahme") { d.began != nil }
  }

  // MARK: iPad

  /// A window that changes its layout builds the composer anew: what is being recorded goes on. Leaving it for good ends it.
  func testRecordingOutlivesAChangeOfLayout() async {
    let d = desk(FakeMic(), FakeMini()), keep = ChatKeep()
    keep.desk = d
    await record(d, "s1")
    keep.up("s1"); keep.swap()
    keep.leave("s1"); keep.down("s1"); keep.up("s1")
    XCTAssertNotNil(d.began, "läuft weiter")
    try? await Task.sleep(for: .milliseconds(1800))
    XCTAssertNotNil(d.began, "auch danach")
    keep.leave("s1")
    XCTAssertNil(d.began, "verlassen: zu Ende")
  }

  // MARK: Into the text

  func testInsert() {
    func ins(_ s: String, _ t: String, _ at: Int?) -> String { let r = DictationText.insert(s, into: t, at: at); return String(r.text.prefix(0)) + r.text + "|\(r.cursor)" }
    XCTAssertEqual(ins(" Hallo Jeff. ", "", nil), "Hallo Jeff.|11")
    XCTAssertEqual(ins("morgen", "Komm bitte", nil), "Komm bitte morgen|17")
    XCTAssertEqual(ins("morgen", "Komm bitte ", nil), "Komm bitte morgen|17")
    XCTAssertEqual(ins("sehr", "Das ist gut.", 7), "Das ist sehr gut.|12")
    XCTAssertEqual(ins("sehr", "Das ist gut.", 8), "Das ist sehr gut.|12")
    XCTAssertEqual(ins("heute", "Kommst du?", 9), "Kommst du heute?|15")
    XCTAssertEqual(ins("Zuerst", "dann das", 0), "Zuerst dann das|6")
    XCTAssertEqual(ins("neu", "Zeile\n", nil), "Zeile\nneu|9")
    XCTAssertEqual(ins("neu", "kurz", 99), "kurz neu|8", "a cursor beyond the text is its end")
    XCTAssertEqual(ins("x", "a👨‍👩‍👧b", 3), "a x 👨‍👩‍👧b|3", "never inside an emoji")
    XCTAssertEqual(ins("", "bleibt", nil), "bleibt|6")
  }

  func testSpokenCountsWhenMostOfItWasDictated() {
    XCTAssertFalse(Spoken.most(of: "Hallo Jeff"))
    Spoken.note("Ich brauch deine Hilfe bei der Website")
    XCTAssertTrue(Spoken.most(of: "Kurz: ich brauch  deine Hilfe bei der Website."))
    XCTAssertFalse(Spoken.most(of: "Ein langer getippter Text, in dem nur am Ende steht: ich brauch deine Hilfe bei der Website, und noch viel mehr Getipptes danach"))
    XCTAssertFalse(Spoken.most(of: "ich brauch deine Hilfe bei der Website", now: .now + 960))
  }

  // MARK: States

  func testSpeakWriteTake() async {
    let mic = FakeMic(), mini = FakeMini(), d = desk(mic, mini)
    await record(d, "s1", cursor: 3)
    XCTAssertEqual(d.active("s1")?.phase, .recording)
    XCTAssertNil(d.active("s2"))
    XCTAssertTrue(UIApplication.shared.isIdleTimerDisabled)
    d.finish()
    XCTAssertEqual(d.active("s1")?.phase, .writing)
    XCTAssertFalse(UIApplication.shared.isIdleTimerDisabled)
    await mini.say(" Hallo ")
    await until("Text") { !d.ready("s1").isEmpty }
    XCTAssertEqual(d.ready("s1")[0].phase, .written("Hallo"))
    XCTAssertEqual(d.ready("s1")[0].cursor, 3)
    XCTAssertEqual(files, 1, "the recording stays until the text is in the field")
    d.taken(d.ready("s1")[0].id)
    XCTAssertEqual(files, 0)
    XCTAssertEqual(mic.log, ["start", "stop"], "the audio session is freed once")
    XCTAssertTrue(Spoken.most(of: "Hallo"))
  }

  func testCancelThrowsAway() async {
    let mic = FakeMic(), mini = FakeMini(), d = desk(mic, mini)
    await record(d, "s1")
    d.cancel(d.takes[0].id)
    XCTAssertTrue(d.takes.isEmpty)
    await until("Datei weg") { self.files == 0 && mic.log == ["start", "stop"] }
    let calls = await mini.calls
    XCTAssertEqual(calls, 0)
  }

  func testFailureKeepsTheRecordingUntilItWorked() async {
    let mini = FakeMini(), d = desk(FakeMic(), mini)
    await record(d, "s1")
    d.finish()
    await mini.fail("Jeff ist gerade nicht erreichbar.")
    await until("Fehler") { !d.kept("s1").isEmpty }
    XCTAssertEqual(d.kept("s1")[0].phase, .failed("Jeff ist gerade nicht erreichbar."))
    XCTAssertEqual(files, 1)
    d.retry(d.kept("s1")[0].id)
    XCTAssertEqual(d.active("s1")?.phase, .writing)
    await mini.say("Doch noch")
    await until("Text") { !d.ready("s1").isEmpty }
  }

  func testDiscardAfterFailure() async {
    let mini = FakeMini(), d = desk(FakeMic(), mini)
    await record(d, "s1")
    d.finish()
    await mini.fail("weg")
    await until("Fehler") { !d.kept("s1").isEmpty }
    d.discard(d.kept("s1")[0].id)
    XCTAssertTrue(d.takes.isEmpty)
    XCTAssertEqual(files, 0)
  }

  func testStoppingTheWritingKeepsTheRecording() async {
    let mini = FakeMini(), d = desk(FakeMic(), mini)
    await record(d, "s1")
    d.finish()
    d.cancel(d.takes[0].id)
    XCTAssertEqual(d.kept("s1").count, 1)
    await mini.say("zu spät")
    try? await Task.sleep(for: .milliseconds(50))
    XCTAssertTrue(d.ready("s1").isEmpty)
    XCTAssertEqual(files, 1)
  }

  func testNothingSaid() async {
    let mini = FakeMini(), d = desk(FakeMic(), mini)
    await record(d, "s1")
    d.finish()
    await mini.say("  ")
    await until("Meldung") { d.notice("s1") == .text("Nichts verstanden.") }
    XCTAssertTrue(d.takes.isEmpty)
    XCTAssertNil(d.notice("s2"))
  }

  func testInterruptionsEndAndKeep() async {
    let c = NotificationCenter.default
    let kinds: [(Notification.Name, [AnyHashable: Any]?)] = [
      (AVAudioSession.interruptionNotification, [AVAudioSessionInterruptionTypeKey: AVAudioSession.InterruptionType.began.rawValue]),
      (AVAudioSession.routeChangeNotification, [AVAudioSessionRouteChangeReasonKey: AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue]),
      (UIApplication.didEnterBackgroundNotification, nil),
    ]
    for (name, info) in kinds {
      let mini = FakeMini(), d = desk(FakeMic(), mini)
      await record(d, "s1")
      c.post(name: AVAudioSession.routeChangeNotification, object: nil, userInfo: [AVAudioSessionRouteChangeReasonKey: AVAudioSession.RouteChangeReason.newDeviceAvailable.rawValue])
      XCTAssertEqual(d.active("s1")?.phase, .recording, "new headphones do not end it")
      c.post(name: name, object: nil, userInfo: info)
      await until(name.rawValue) { d.active("s1")?.phase == .writing }
      await mini.say("Bis hierher")
      await until("Text") { !d.ready("s1").isEmpty }
      d.taken(d.ready("s1")[0].id)
    }
  }

  func testAKilledAppKeepsTheRecording() async {
    let first = desk(FakeMic(), FakeMini())
    await record(first, "s1")
    let mini = FakeMini(), d = desk(FakeMic(), mini)
    XCTAssertEqual(d.kept("s1").count, 1)
    XCTAssertEqual(d.kept("s1")[0].seconds, 1, accuracy: 0.01)
    d.retry(d.kept("s1")[0].id)
    await mini.say("Gerettet")
    await until("Text") { !d.ready("s1").isEmpty }
    XCTAssertEqual(desk(FakeMic(), mini).ready("s1").count, 1, "written text survives too")
  }

  func testLeavingTheChatWhileItIsWritten() async {
    let mini = FakeMini(), d = desk(FakeMic(), mini)
    await record(d, "s1")
    d.leave("s2")
    XCTAssertEqual(d.active("s1")?.phase, .recording)
    d.leave("s1")
    XCTAssertEqual(d.active("s1")?.phase, .writing)
    await record(d, "s2")
    await mini.say("Für s1")
    await until("Text") { !d.ready("s1").isEmpty }
    XCTAssertTrue(d.ready("s2").isEmpty)
    XCTAssertEqual(d.active("s2")?.phase, .recording)
  }

  func testANewConversationTakesItsDictationAlong() async {
    let mini = FakeMini(), d = desk(FakeMic(), mini)
    await record(d, "jeff:neu")
    d.move(from: "jeff:neu", to: "s9")
    d.leave("jeff:neu")
    XCTAssertEqual(d.active("s9")?.phase, .recording)
    d.finish()
    await mini.fail("weg")
    await until("Fehler") { !d.kept("s9").isEmpty }
    d.move(from: "s9", to: "s10")
    XCTAssertEqual(d.kept("s9").count, 1, "a kept one stays where it is")
  }

  func testDeniedAndBusy() async {
    let d = desk(FakeMic(), FakeMini(), allowed: false)
    d.start("s1", cursor: nil)
    await until("Meldung") { d.notice("s1") == .denied }
    XCTAssertTrue(d.takes.isEmpty)
    let mic = FakeMic(); mic.broken = true
    let b = desk(mic, FakeMini())
    b.start("s1", cursor: nil)
    await until("Meldung") { if case .text = b.notice("s1") { true } else { false } }
    XCTAssertTrue(b.takes.isEmpty)
    XCTAssertFalse(UIApplication.shared.isIdleTimerDisabled)
  }

  func testACallKeepsDictationOut() async {
    AudioUse.shared.liveBegins()
    let mic = FakeMic(), d = desk(mic, FakeMini())
    d.start("s1", cursor: nil)
    try? await Task.sleep(for: .milliseconds(60))
    XCTAssertTrue(d.takes.isEmpty)
    AudioUse.shared.liveEnds()
    XCTAssertTrue(AudioUse.shared.call, "WebRTC still lets go")
    await until("frei") { !AudioUse.shared.call }
    // The other way round: the call waits until the microphone is free.
    await record(d, "s1")
    await d.release()
    XCTAssertEqual(mic.log, ["start", "stop"])
    XCTAssertEqual(d.active("s1")?.phase, .writing)
  }

  /// The recorder takes the app's settings for an `.aac` file (nothing is recorded here).
  func testTheRecorderTakesTheFormat() throws {
    let u = URL.temporaryDirectory.appending(path: "\(UUID().uuidString).aac")
    let s = AVAudioSession.sharedInstance()
    try s.setCategory(.record, mode: .default, options: [.allowBluetoothHFP])
    try s.setActive(true)
    defer { try? s.setActive(false); try? s.setCategory(.soloAmbient); try? FileManager.default.removeItem(at: u) }
    XCTAssertTrue(try AVAudioRecorder(url: u, settings: PhoneMic.settings).prepareToRecord())
  }

  // MARK: In the composer

  private struct Host: View {
    @State var text: String
    let place: String
    let seen: (String) -> Void
    @FocusState private var focus: Bool
    var body: some View {
      Composer(text: $text, place: place, placeholder: "Nachricht", focus: $focus) { XCTFail("nie von selbst senden") }
        .onChange(of: text, initial: true) { seen(text) }
    }
  }

  func testTheComposerTakesOnlyItsOwnWords() async throws {
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let w = UIWindow(windowScene: scene)
    defer { w.isHidden = true }
    var text = ""
    w.rootViewController = UIHostingController(rootView: Host(text: "Komm bitte", place: "t-a", seen: { text = $0 }).environment(Store()))
    w.isHidden = false
    try await Task.sleep(for: .milliseconds(300))
    let other = Take(id: UUID(), place: "t-b", at: .now, cursor: nil, phase: .written("falsch"))
    Dictation.shared.show(other)
    Dictation.shared.show(Take(id: UUID(), place: "t-a", at: .now, cursor: nil, phase: .written("morgen")))
    await until("eingefügt") { text == "Komm bitte morgen" }
    XCTAssertTrue(Dictation.shared.ready("t-a").isEmpty)
    XCTAssertEqual(Dictation.shared.ready("t-b").count, 1)
    Dictation.shared.discard(other.id)
  }
}
