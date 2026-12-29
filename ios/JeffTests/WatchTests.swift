// The Apple Watch through the iPhone: the messages, the "braucht dich" rule the watch gets, sending once, and the
// voice call's frames and delegation.
import XCTest
@testable import Jeff

private func session(_ json: [String: Any]) -> Session {
  var j: [String: Any] = ["id": "hermes~a", "harness": "hermes", "title": "Titel", "state": "waiting", "updatedAt": 1000.0, "stateAt": 1000.0]
  j.merge(json) { _, new in new }
  return try! JSONDecoder().decode(Session.self, from: JSONSerialization.data(withJSONObject: j))
}

/// A server that records what the iPhone would call.
private final class FakeServer: WatchServer, @unchecked Sendable {
  var list: [Session]
  var posts: [(path: String, body: [String: any Sendable])] = []
  var fail: APIError?
  /// After a post: what the server says from then on (Jeff answering).
  var then: [Session]?
  var chat: String?
  init(_ list: [Session]) { self.list = list }
  func sessions() async throws -> [Session] { list }
  func post(_ path: String, _ body: [String: any Sendable]) async throws -> Data {
    posts.append((path, body))
    if let fail { throw fail }
    if let then { list = then }
    if path == "/api/sessions/start" {
      return try JSONSerialization.data(withJSONObject: ["id": "hermes~new", "harness": "hermes", "title": "Gespräch mit Jeff", "state": "running", "updatedAt": 5.0])
    }
    if path == "/api/voice/add" { return Data(#"{"status":"\#(add)"}"#.utf8) }
    return Data("{}".utf8)
  }
  /// Whether the running turn takes what Alex adds.
  var add = "steered"
  func lastAnswer(_: String) async throws -> String? { "Drei laufen." }
  func notice(session: String, action: String, text: String, via _: String?) async throws {
    posts.append(("notice:\(session):\(action)", ["text": text]))
    if let fail { throw fail }
  }
  var chatSession: String? { chat }
  func setChatSession(_ id: String) { chat = id }
}

final class WatchWireTests: XCTestCase {
  func testEveryRequestAndReplyRoundTrips() {
    let reqs: [WatchRequest] = [
      .snapshot, .decide(id: "k", session: "s", stamp: 12, allow: true), .reply(id: "k", session: "s", stamp: 3, text: "Ja"),
      .notice(id: "n", session: "s", action: PushAction.allow, text: "", via: nil),
    ]
    for r in reqs { XCTAssertEqual(WatchWire.request(WatchWire.encode(r)), r) }
    let item = WatchItem(id: "s", title: "T", kind: .frage, text: "?", options: [.init(label: "A", reply: "a")], stamp: 1)
    let reps: [WatchReply] = [.snapshot(WatchSnapshot(items: [item], at: 2)), .ok, .changed, .failed("f"), .unclear("u")]
    for r in reps { XCTAssertEqual(WatchWire.reply(WatchWire.encode(r)), r) }
  }

  func testUnknownOrOtherVersionIsRefused() {
    XCTAssertNil(WatchWire.request(Data(#"{"v":1,"body":{"path":{"_0":"/api/devices"}}}"#.utf8)))
    XCTAssertNil(WatchWire.request(Data(#"{"v":2,"body":{"snapshot":{}}}"#.utf8)))
    XCTAssertNil(WatchWire.request(Data("GET /api/sessions".utf8)))
  }

  func testFaceInfoAndHeadline() {
    let f = WatchWire.face(WatchWire.face(true, at: 42))
    XCTAssertEqual(f?.need, true)
    XCTAssertEqual(f?.at, 42)
    XCTAssertNil(WatchWire.face(["x": 1]))
    XCTAssertEqual(WatchSnapshot.headline(0), "Nichts offen")
    XCTAssertEqual(WatchSnapshot.headline(1), "1 braucht dich")
    XCTAssertEqual(WatchSnapshot.headline(3), "3 brauchen dich")
  }
}

final class WatchRuleTests: XCTestCase {
  let now = 1_000_000.0

  func testOnlyWhatReallyWaits() {
    let list = [
      session(["id": "s1", "preview": "Freigabe: git push", "approval": "git push origin main", "stateAt": 900.0]),
      session(["id": "s2", "preview": "Freigabe: lang …", "stateAt": 800.0]),
      session(["id": "s3", "state": "replied", "ask": ["question": "Welche?", "options": [["label": "A", "reply": "A)"], ["label": "B"]]], "stateAt": 700.0]),
      session(["id": "s4", "state": "replied", "preview": "Fertig.", "stateAt": 990.0]),
      session(["id": "s5", "state": "failed", "preview": "kaputt", "stateAt": 999.0]),
      session(["id": "s6", "archived": true, "stateAt": 999.0]),
      session(["id": "s7", "side": true, "parent": "s1", "stateAt": 999.0]),
      session(["id": "s8", "state": "running", "stateAt": 999.0]),
      session(["id": "s9", "preview": "Wohin damit?", "answer": "Wohin soll die Datei?\nOrdner A oder B?", "stateAt": 600.0]),
    ]
    let items = WatchRules.items(list, now: now)
    XCTAssertEqual(items.map(\.id), ["s1", "s2", "s3", "s9"], "no finished answer, failure, archived, side or running session; newest first")
    XCTAssertEqual(items[0].kind, .freigabe)
    XCTAssertTrue(items[0].canApprove)
    XCTAssertEqual(items[0].text, "git push origin main")
    XCTAssertNil(items[1].text, "without the full text from the server")
    XCTAssertFalse(items[1].canApprove, "no Freigeben without the whole text")
    XCTAssertEqual(items[2].kind, .frage)
    XCTAssertEqual(items[2].options, [.init(label: "A", reply: "A)"), .init(label: "B", reply: "B")])
    XCTAssertEqual(items[3].kind, .wartet)
    XCTAssertEqual(items[3].word, "Braucht dich")
    XCTAssertEqual(items[3].text, "Wohin soll die Datei?\nOrdner A oder B?")
  }

  func testGroupedChoicesHaveNoOneTapOptions() {
    let s = session(["state": "replied", "ask": ["question": "Zwei Fragen", "options": [["label": "A"]], "groups": [[["label": "A"]], [["label": "1"]]]]])
    XCTAssertEqual(WatchRules.items([s], now: now).first?.options, [])
  }

  func testCurrentNeedsTheSameState() {
    let s = session(["preview": "Freigabe: x", "approval": "x", "stateAt": 500.0])
    XCTAssertNotNil(WatchRules.current([s], "hermes~a", stamp: 500))
    XCTAssertNil(WatchRules.current([s], "hermes~a", stamp: 499), "a newer state: not the one Alex saw")
    XCTAssertNil(WatchRules.current([session(["state": "running", "stateAt": 500.0])], "hermes~a", stamp: 500))
  }
}

final class WatchSendOnceTests: XCTestCase {
  private let approval = session(["preview": "Freigabe: git push", "approval": "git push", "stateAt": 500.0])

  /// A call's report from the watch goes to the server's log as it is (the server checks it).
  func testCallReportGoesToTheServer() async {
    let server = FakeServer([])
    let r = await WatchActions(server: server).handle(.callReport(call: 42, report: #"{"end":"Uhr: aufgelegt"}"#))
    XCTAssertEqual(r, .ok)
    XCTAssertEqual(server.posts.first?.path, "/api/voice/watch/report")
    XCTAssertEqual(server.posts.first?.body["call"] as? Int, 42)
    XCTAssertEqual(server.posts.first?.body["report"] as? String, #"{"end":"Uhr: aufgelegt"}"#)
  }

  func testSameDecisionTwiceIsSentOnce() async {
    let server = FakeServer([approval])
    let a = WatchActions(server: server)
    let sid = approval.id
    let key = WatchSend.key(session: sid, stamp: 500, what: "allow")
    async let r1 = a.handle(.decide(id: key, session: sid, stamp: 500, allow: true))
    async let r2 = a.handle(.decide(id: key, session: sid, stamp: 500, allow: true))
    let (x, y) = await (r1, r2)
    XCTAssertEqual(x, .ok)
    XCTAssertEqual(y, .ok)
    XCTAssertEqual(server.posts.count, 1)
    XCTAssertEqual(server.posts.first?.path, "/api/sessions/hermes~a/answer")
    XCTAssertEqual(server.posts.first?.body["choice"] as? String, "once")
  }

  func testStaleStateSendsNothing() async {
    let server = FakeServer([approval])
    let r = await WatchActions(server: server).handle(.decide(id: "k", session: approval.id, stamp: 499, allow: true))
    XCTAssertEqual(r, .changed)
    XCTAssertTrue(server.posts.isEmpty)
  }

  func testNoApproveWithoutFullText() async {
    let s = session(["preview": "Freigabe: gekürzt …", "stateAt": 500.0])
    let server = FakeServer([s])
    let a = WatchActions(server: server)
    if case .failed = await a.handle(.decide(id: "k", session: s.id, stamp: 500, allow: true)) {} else { XCTFail("must refuse") }
    XCTAssertTrue(server.posts.isEmpty)
    let v1 = await a.handle(.decide(id: "k2", session: s.id, stamp: 500, allow: false))
    XCTAssertEqual(v1, .ok, "Ablehnen needs no full text")
  }

  func testClearFailureMayBeRetriedUnclearNever() async {
    let server = FakeServer([approval])
    let a = WatchActions(server: server)
    server.fail = APIError(message: "Fehler 500")
    if case .failed = await a.handle(.decide(id: "k", session: approval.id, stamp: 500, allow: true)) {} else { XCTFail() }
    server.fail = nil
    let v2 = await a.handle(.decide(id: "k", session: approval.id, stamp: 500, allow: true))
    XCTAssertEqual(v2, .ok, "a clear failure runs again")
    XCTAssertEqual(server.posts.count, 2)

    let srv = FakeServer([approval])
    let c = WatchActions(server: srv)
    srv.fail = APIError(message: "Jeff ist gerade nicht erreichbar.", unclear: true)
    if case .unclear = await c.handle(.decide(id: "u", session: approval.id, stamp: 500, allow: true)) {} else { XCTFail() }
    srv.fail = nil
    if case .unclear = await c.handle(.decide(id: "u", session: approval.id, stamp: 500, allow: true)) {} else { XCTFail("an unclear one is never sent again") }
    XCTAssertEqual(srv.posts.count, 1)
  }

  func testReplyFollowsTheIPhonesSendRule() async {
    let q = session(["preview": "Wohin?", "stateAt": 300.0])
    let server = FakeServer([q])
    let r = await WatchActions(server: server).handle(.reply(id: "r", session: q.id, stamp: 300, text: " Ordner A "))
    XCTAssertEqual(r, .ok)
    XCTAssertEqual(server.posts.first?.path, "/api/sessions/\(API.esc("hermes~a"))/answer", "a waiting Hermes question is answered")
    XCTAssertEqual(server.posts.first?.body["text"] as? String, "Ordner A")
    let t3 = session(["id": "t3~x", "harness": "t3", "state": "replied", "ask": ["question": "A oder B?", "options": [["label": "A"]]], "stateAt": 300.0])
    let s2 = FakeServer([t3])
    _ = await WatchActions(server: s2).handle(.reply(id: "r", session: t3.id, stamp: 300, text: "A"))
    XCTAssertEqual(s2.posts.first?.path, "/api/sessions/\(API.esc("t3~x"))/send")
  }

  func testDelegationStartsJeffsChatAndWaitsForHisAnswer() async {
    let server = FakeServer([])
    server.then = [session(["id": "hermes~new", "state": "replied", "stateAt": 2000.0])]
    let a = WatchActions(server: server, now: { 1234 })
    let told = expectation(description: "the call learns its session")
    let said = await a.delegate("Was läuft?", at: { if $0 == "hermes~new" { told.fulfill() } }, poll: .milliseconds(5))
    await fulfillment(of: [told], timeout: 1)
    XCTAssertEqual(said, "Drei laufen.")
    XCTAssertEqual(server.posts.first?.path, "/api/sessions/start")
    XCTAssertEqual(server.posts.first?.body["call"] as? Bool, true)
    XCTAssertEqual(server.posts.first?.body["voice"] as? Bool, true)
    XCTAssertEqual(server.chat, "hermes~new")
  }

  func testDelegationContinuesTheChatAndPassesJeffsQuestion() async {
    let server = FakeServer([session(["id": "hermes~c", "state": "replied", "stateAt": 100.0])])
    server.chat = "hermes~c"
    server.then = [session(["id": "hermes~c", "state": "waiting", "stateAt": 2000.0, "ask": ["question": "Welche Woche?", "options": [["label": "Diese"], ["label": "Nächste"]]]])]
    let a = WatchActions(server: server, now: { 1234 })
    let said = await a.delegate("Plan die Woche", poll: .milliseconds(5))
    XCTAssertEqual(server.posts.map(\.path), ["/api/sessions/\(API.esc("hermes~c"))/send"])
    XCTAssertEqual(server.posts.first?.body["voice"] as? Bool, true)
    XCTAssertEqual(said, "Jeff fragt: Welche Woche? (Optionen: Diese, Nächste)")
  }

  func testAnAdditionReachesTheRunningTurnElseGoesAsTheNextMessage() async {
    for (status, paths) in [("steered", ["/api/voice/add"]), ("idle", ["/api/voice/add", "/api/sessions/\(API.esc("hermes~c"))/send"]), ("unclear", ["/api/voice/add"])] {
      let server = FakeServer([session(["id": "hermes~c", "state": "running", "stateAt": 100.0])])
      server.chat = "hermes~c"
      server.add = status
      server.then = [session(["id": "hermes~c", "state": "running", "stateAt": 100.0])]
      let said = await WatchActions(server: server, now: { 1234 }).delegate("aber nur auf Deutsch", poll: .milliseconds(5), limit: 0.05)
      XCTAssertEqual(server.posts.map(\.path), paths, status)
      XCTAssertEqual(said.contains("unklar"), status == "unclear")
    }
  }

  func testDelegationAlwaysGivesTheVoiceWords() async {
    let server = FakeServer([])
    server.fail = APIError(message: "Jeff ist gerade nicht erreichbar.")
    let a = WatchActions(server: server, now: { 1234 })
    let failed = await a.delegate("Hallo", poll: .milliseconds(5))
    XCTAssertTrue(failed.contains("nicht erreichbar"))
    let empty = await a.delegate("  ", poll: .milliseconds(5))
    XCTAssertEqual(empty, "Ich habe nichts verstanden.")
    // Jeff never answers in time: the voice says so (his answer comes as a push).
    let slow = FakeServer([session(["id": "hermes~c", "state": "running", "stateAt": 100.0])])
    slow.chat = "hermes~c"
    let late = await WatchActions(server: slow, now: { 1234 }).delegate("Hallo", poll: .milliseconds(5), limit: 0.05)
    XCTAssertTrue(late.contains("länger"))
  }

  func testNoticeActionRunsOnce() async {
    let server = FakeServer([])
    let a = WatchActions(server: server)
    _ = await a.handle(.notice(id: "n", session: "s", action: PushAction.deny, text: "", via: nil))
    _ = await a.handle(.notice(id: "n", session: "s", action: PushAction.deny, text: "", via: nil))
    XCTAssertEqual(server.posts.count, 1)
    if case .failed = await a.handle(.notice(id: "m", session: "s", action: "JEFF_DELETE", text: "", via: nil)) {} else { XCTFail("unknown action refused") }
  }

  func testWatchSideTapGuard() {
    var s = WatchSend()
    XCTAssertTrue(s.begin())
    XCTAssertFalse(s.begin(), "a second tap while sending does nothing")
    s.finish(.failed("weg"), done: "Freigegeben")
    XCTAssertTrue(s.begin(), "after a clear failure Alex may try again")
    s.finish(.unclear("?"), done: "Freigegeben")
    XCTAssertFalse(s.begin(), "after an unclear outcome: no resend")
    var d = WatchSend()
    _ = d.begin()
    d.finish(.ok, done: "Freigegeben")
    XCTAssertEqual(d.state, .done("Freigegeben"))
    XCTAssertFalse(d.begin())
    XCTAssertEqual(WatchSend.key(session: "s", stamp: 5.9, what: "allow"), "s|5|allow")
    XCTAssertEqual(WatchSend.hash("Ja"), WatchSend.hash("Ja"))
    XCTAssertNotEqual(WatchSend.hash("Ja"), WatchSend.hash("Nein"))
  }
}

final class CallWireTests: XCTestCase {
  func testFramesRoundTrip() {
    let f = CallFrame(.line, call: 0xFFFF_FFF0, text: "Grüß dich")
    let d = f.data
    XCTAssertEqual(Array(d.prefix(6)), [0x4A, 23, 0xF0, 0xFF, 0xFF, 0xFF])
    XCTAssertEqual(CallFrame(d), f)
    XCTAssertEqual(CallFrame(d)?.text, "Grüß dich")
    XCTAssertTrue(CallFrame.isCall(d))
    // The typed requests are JSON: never taken for a call frame.
    XCTAssertFalse(CallFrame.isCall(WatchWire.encode(.snapshot)))
    XCTAssertNil(CallFrame(Data([0x4A, 99, 0, 0, 0, 0])))
    XCTAssertNil(CallFrame(Data([0x4A, 1])))
    XCTAssertEqual(CallFrame(.hangup, call: 7).data.count, 6)
  }

  /// The same samples and bytes as server/voice/watch.test.ts: watch and server speak the same ADPCM.
  func testADPCMMatchesTheServer() {
    var c = ADPCM.Coder()
    let enc = ADPCM.encode(seq: 1, [0, 1000, -1000, 32767, -32768, 5, 5, 0], &c)
    XCTAssertEqual(enc.map { String(format: "%02x", $0) }.joined(), "010000000000" + "707f2f80")
    let next = ADPCM.encode(seq: 2, [3000, -3000, 100, -100], &c)
    XCTAssertEqual(next.map { String(format: "%02x", $0) }.joined(), "020006001d00" + "f792")
    let dec = ADPCM.decode(enc)
    XCTAssertEqual(dec?.seq, 1)
    XCTAssertEqual(dec?.pcm.count, 8)
    // A pause: the header alone, 100 ms of zeros on the other end (server: decodeAudio).
    let quiet = ADPCM.silence(seq: 5, ADPCM.Coder())
    XCTAssertEqual(Array(quiet), [5, 0, 0, 0, 0, 0])
    XCTAssertEqual(ADPCM.decode(quiet)?.pcm, [Int16](repeating: 0, count: CallFrame.samples))
  }

  func testADPCMKeepsSpeechClose() {
    let pcm = (0..<CallFrame.samples).map { Int16(12000 * sin(2 * Double.pi * 440 * Double($0) / 16000)) }
    var c = ADPCM.Coder()
    let enc = ADPCM.encode(seq: 65535, pcm, &c)
    XCTAssertEqual(enc.count, 6 + CallFrame.samples / 2)
    let dec = ADPCM.decode(enc)!
    XCTAssertEqual(dec.seq, 65535)
    var err = 0.0, sig = 0.0
    for i in 0..<pcm.count { err += pow(Double(pcm[i]) - Double(dec.pcm[i]), 2); sig += pow(Double(pcm[i]), 2) }
    XCTAssertGreaterThan(10 * log10(sig / err), 20)
  }

  func testTheWatchMaySendOnlyItsOwnKinds() {
    XCTAssertEqual(WatchCallRelay.fromWatchKinds, [.start, .audio, .mute, .hangup, .ping, .cut])
    for k in [CallKind.answer, .state, .voice, .line, .ended, .failed, .delegate, .cutAt] { XCTAssertFalse(WatchCallRelay.fromWatchKinds.contains(k)) }
  }

  /// The same cases as server/voice/watch.test.ts ("reorder").
  func testReorderPutsFramesBackInOrder() {
    var r = Reorder<Int>(window: 3)
    XCTAssertEqual(r.push(10, 10), [10])
    XCTAssertEqual(r.push(12, 12), [])
    XCTAssertEqual(r.push(11, 11), [11, 12])
    XCTAssertEqual(r.push(11, 11), [])
    XCTAssertEqual(r.push(14, 14), [])
    XCTAssertEqual(r.push(15, 15), [])
    XCTAssertEqual(r.push(16, 16), [14, 15, 16])
    XCTAssertEqual(r.push(13, 13), [])
    XCTAssertEqual(r.push(18, 18), [])
    XCTAssertEqual(r.flush(), [18])
    XCTAssertEqual(r.push(19, 19), [19])
    var w = Reorder<Int>(window: 3)
    XCTAssertEqual(w.push(65534, 1), [1])
    XCTAssertEqual(w.push(0, 3), [])
    XCTAssertEqual(w.push(65535, 2), [2, 3])
    XCTAssertEqual(w.push(1, 4), [4])
  }

  func testBatchesPackAndUnpack() {
    let a = CallFrame(.voice, call: 1, payload: Data([1, 2, 3])).data
    let b = CallFrame(.line, call: 1, text: "Hallo").data
    let packed = CallBatch.pack([a, b])
    XCTAssertTrue(CallBatch.isCall(packed))
    XCTAssertEqual(CallBatch.unpack(packed), [a, b])
    XCTAssertEqual(CallBatch.frames(a), [a])
    XCTAssertNil(CallBatch.unpack(packed.dropLast()))
    XCTAssertEqual(CallBatch.frames(WatchWire.encode(.snapshot)), [])
  }

  /// A cut and its answer are control frames: never waiting, never dropped; a report request is a plain read.
  func testCutFramesAreUrgentAndReportsAreNoWrites() throws {
    XCTAssertTrue(CallPipe.urgent(.cut))
    XCTAssertTrue(CallPipe.urgent(.cutAt))
    XCTAssertFalse(CallPipe.urgent(.audio))
    XCTAssertEqual(CallKind.cut.rawValue, 7)
    XCTAssertEqual(CallKind.cutAt.rawValue, 27)
    XCTAssertFalse(WatchRequest.callReport(call: 1, report: "{}").writes)
    let r = WatchRequest.callReport(call: 4_000_000_000, report: #"{"end":"x"}"#)
    XCTAssertEqual(WatchWire.request(WatchWire.encode(r)), r)
  }

  /// At most two messages on the way; what comes meanwhile goes out bundled; sound beyond the limit is dropped
  /// (oldest first); control frames never wait.
  func testPipeNeverBuildsABacklog() {
    final class Link: @unchecked Sendable {
      var sent: [Data] = []
      var pending: [@Sendable (Bool) -> Void] = []
      func ack() { let d = pending.removeFirst(); d(true) }
    }
    let link = Link()
    let pipe = CallPipe(inFlight: 2, maxWaiting: 3) { d, done in link.sent.append(d); link.pending.append(done) }
    let voice = (0..<8).map { CallFrame(.voice, call: 9, payload: Data([UInt8($0)])) }
    voice[0..<2].forEach(pipe.push)
    XCTAssertEqual(link.sent.count, 2)
    voice[2..<7].forEach(pipe.push)
    XCTAssertEqual(link.sent.count, 2, "waits while two are on the way")
    pipe.push(CallFrame(.hangup, call: 9))
    XCTAssertEqual(link.sent.count, 3, "a hang-up never waits")
    XCTAssertEqual(CallFrame(link.sent[2])?.kind, .hangup)
    link.ack()
    XCTAssertEqual(link.sent.count, 4)
    // Five waited, three fit: the two oldest were dropped, the rest went as one message.
    XCTAssertEqual(CallBatch.unpack(link.sent[3]), voice[4..<7].map(\.data))
    XCTAssertEqual(pipe.stats.dropped, 2)
    link.ack(); link.ack()
    pipe.push(voice[7])
    XCTAssertEqual(link.sent.last, voice[7].data, "a single frame goes as itself")
  }
}
