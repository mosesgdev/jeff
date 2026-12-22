// The Apple Watch through the iPhone: the messages, the "braucht dich" rule the watch gets, and sending once.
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
  var audio: [Data] = []
  var chat: String?
  init(_ list: [Session]) { self.list = list }
  func sessions() async throws -> [Session] { list }
  func post(_ path: String, _ body: [String: any Sendable]) async throws -> Data {
    posts.append((path, body))
    if let fail { throw fail }
    if path == "/api/sessions/start" {
      return try JSONSerialization.data(withJSONObject: ["id": "hermes~new", "harness": "hermes", "title": "Gespräch mit Jeff", "state": "running", "updatedAt": 5.0])
    }
    return Data("{}".utf8)
  }
  func lastAnswer(_: String) async throws -> String? { "Drei laufen." }
  func transcribe(_ a: Data) async throws -> String { audio.append(a); return "Was läuft?" }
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
      .audio(id: "a", part: 0, of: 2, data: Data([1, 2, 3])), .ask(id: "q", text: "Was läuft?"), .askStatus(session: "s", since: 9),
      .notice(id: "n", session: "s", action: PushAction.allow, text: "", via: nil),
    ]
    for r in reqs { XCTAssertEqual(WatchWire.request(WatchWire.encode(r)), r) }
    let item = WatchItem(id: "s", title: "T", kind: .frage, text: "?", options: [.init(label: "A", reply: "a")], stamp: 1)
    let reps: [WatchReply] = [.snapshot(WatchSnapshot(items: [item], at: 2)), .ok, .part, .text("t"), .asked(session: "s", since: 1), .pending, .answer("a"), .changed, .failed("f"), .unclear("u")]
    for r in reps { XCTAssertEqual(WatchWire.reply(WatchWire.encode(r)), r) }
  }

  func testUnknownOrOtherVersionIsRefused() {
    XCTAssertNil(WatchWire.request(Data(#"{"v":1,"body":{"path":{"_0":"/api/devices"}}}"#.utf8)))
    XCTAssertNil(WatchWire.request(Data(#"{"v":2,"body":{"snapshot":{}}}"#.utf8)))
    XCTAssertNil(WatchWire.request(Data("GET /api/sessions".utf8)))
  }

  func testRecordingParts() {
    let d = Data(repeating: 7, count: WatchWire.partSize * 2 + 5)
    let p = WatchWire.parts(d)
    XCTAssertEqual(p.map(\.count), [WatchWire.partSize, WatchWire.partSize, 5])
    XCTAssertEqual(p.reduce(Data(), +), d)
    XCTAssertEqual(WatchWire.parts(Data()), [])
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

  func testAskStartsOrContinuesJeffsChat() async {
    let server = FakeServer([])
    let a = WatchActions(server: server, now: { 1234 })
    let v3 = await a.handle(.ask(id: "q1", text: "Was läuft?"))
    XCTAssertEqual(v3, .asked(session: "hermes~new", since: 1234))
    XCTAssertEqual(server.posts.first?.path, "/api/sessions/start")
    XCTAssertEqual(server.chat, "hermes~new")
    server.list = [session(["id": "hermes~new", "state": "replied", "stateAt": 2000.0])]
    _ = await a.handle(.ask(id: "q2", text: "Und sonst?"))
    XCTAssertEqual(server.posts.last?.path, "/api/sessions/\(API.esc("hermes~new"))/send")
    XCTAssertEqual(server.posts.last?.body["voice"] as? Bool, true)
    let v4 = await a.handle(.askStatus(session: "hermes~new", since: 1234))
    XCTAssertEqual(v4, .answer("Drei laufen."))
    let v5 = await a.handle(.askStatus(session: "hermes~new", since: 9000))
    XCTAssertEqual(v5, .pending)
  }

  func testRecordingIsJoinedThenTranscribed() async {
    let server = FakeServer([])
    let a = WatchActions(server: server)
    let v6 = await a.handle(.audio(id: "x", part: 1, of: 2, data: Data([2])))
    XCTAssertEqual(v6, .part)
    let v7 = await a.handle(.audio(id: "x", part: 0, of: 2, data: Data([1])))
    XCTAssertEqual(v7, .text("Was läuft?"))
    XCTAssertEqual(server.audio, [Data([1, 2])])
    if case .failed = await a.handle(.audio(id: "y", part: 0, of: 0, data: Data())) {} else { XCTFail() }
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
