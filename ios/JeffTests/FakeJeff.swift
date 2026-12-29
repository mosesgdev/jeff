// A small Jeff server inside the test process: what Hermes has stored is what the test says, so a message can be
// sent and still be missing from the history (as on mini1, where Hermes stores it seconds later).
import Foundation
import Network

final class FakeJeff: @unchecked Sendable {
  private let q = DispatchQueue(label: "fake-jeff")
  private var listener: NWListener!
  private var turns: [[String: Any]] = []
  private var log: [String] = []
  private var fails = false
  private var bodies: [(String, [String: Any])] = []
  private var says: [String: [String: Any]] = [:]
  private var closed = false
  private var held: [() -> Void]?
  private var marks: [String: Any] = [:]
  private var gets: [String: Data] = [:]
  /// Open T3 streams and what a new one gets first.
  private var streams: [NWConnection] = []
  private var snapshot = Data(#"{"type":"snapshot","items":[]}"#.utf8)
  let before = UserDefaults.standard.string(forKey: "serverURL")

  init() async throws {
    listener = try .own()
    listener.newConnectionHandler = { [weak self] c in
      guard let self else { return c.cancel() } // the app around the tests may still ask when the test is over
      c.start(queue: self.q); self.read(c, Data())
    }
    await withCheckedContinuation { (k: CheckedContinuation<Void, Never>) in
      listener.stateUpdateHandler = { s in if case .ready = s { k.resume() } }
      listener.start(queue: q)
    }
    listener.stateUpdateHandler = nil
    UserDefaults.standard.set("http://127.0.0.1:\(listener.port!.rawValue)", forKey: "serverURL")
  }
  func stop() {
    listener.cancel()
    UserDefaults.standard.set(before, forKey: "serverURL")
  }

  /// What the history holds from now on.
  func store(_ t: [[String: Any]]) { q.sync { turns = t } }
  /// The answer to `GET path?query`, or to `GET path` with any query (else `{"ok":true}`).
  func get(_ path: String, _ json: [String: Any]) { let d = try! JSONSerialization.data(withJSONObject: json); q.sync { gets[path] = d } }
  /// This device is not paired: every request is refused.
  func shut(_ on: Bool) { q.sync { closed = on } }
  /// A POST whose path ends like this answers with that object.
  func say(_ end: String, _ o: [String: Any]) { q.sync { says[end] = o } }
  /// What was sent to paths ending like this.
  func sent(_ end: String) -> [[String: Any]] { q.sync { bodies.filter { $0.0.hasSuffix(end) }.map(\.1) } }
  func refuse(_ on: Bool) { q.sync { fails = on } }
  /// Requests as "POST /api/…".
  var requests: [String] { q.sync { log } }
  /// How often a session's history was read.
  func reads(_ id: String = "s1") -> Int { requests.count { $0 == "GET /api/sessions/\(id)/messages" } }
  /// History reads that come in now get today's history, but only when `release` is called (a slow line).
  func hold() { q.sync { held = [] } }
  func release() { q.sync { let h = held ?? []; held = nil; h.forEach { $0() } } }
  /// The held answers, to send by hand; reads from now on are answered at once.
  func takeHeld() -> [() -> Void] { q.sync { let h = held ?? []; held = nil; return h.map { f in { self.q.sync(execute: f) } } } }
  /// T3: what a (re)connecting stream gets first.
  func t3(_ items: [[String: Any]], running: Bool) {
    let d = try! JSONSerialization.data(withJSONObject: ["type": "snapshot", "items": items, "session": ["state": running ? "running" : "idle"]])
    q.sync { snapshot = d }
  }
  /// One event into every open stream.
  func push(_ e: [String: Any]) {
    let d = try! JSONSerialization.data(withJSONObject: e)
    q.sync { for c in streams { c.send(content: Data("data: ".utf8) + d + Data("\n\n".utf8), completion: .idempotent) } }
  }
  /// The line breaks: the app connects again and gets the snapshot.
  func dropStreams() { q.sync { streams.forEach { $0.cancel() }; streams = [] } }
  var listening: Int { q.sync { streams.count } }
  var waiting: Int { q.sync { held?.count ?? 0 } }

  private func read(_ c: NWConnection, _ had: Data) {
    c.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { [weak self] d, _, end, _ in
      guard let self else { return }
      let all = had + (d ?? Data())
      guard let cut = all.range(of: Data("\r\n\r\n".utf8)) else { if !end { self.read(c, all) }; return }
      let head = String(decoding: all[..<cut.lowerBound], as: UTF8.self)
      let need = head.lowercased().components(separatedBy: "content-length: ").dropFirst().first.flatMap { Int($0.prefix { $0.isNumber }) } ?? 0
      if all.count - cut.upperBound < need, !end { self.read(c, all); return }
      let line = head.components(separatedBy: " HTTP/")[0]
      if line.hasSuffix("/api/eingang/state") { self.state(c, line, all[cut.upperBound...]); return }
      if line.hasPrefix("POST"), let o = try? JSONSerialization.jsonObject(with: all[cut.upperBound...]) as? [String: Any] { self.bodies.append((line, o)) }
      self.answer(c, line)
    }
  }

  /// The Eingang's marks as the server keeps them: a write replaces an item's mark, null takes it away.
  private func state(_ c: NWConnection, _ line: String, _ body: Data) {
    log.append(line)
    if line.hasPrefix("POST") {
      if fails { return reply(c, 500, Data(#"{"error":"ging nicht"}"#.utf8)) }
      let items = (try? JSONSerialization.jsonObject(with: body) as? [String: Any])?["items"] as? [String: Any] ?? [:]
      for (k, v) in items { marks[k] = v is NSNull ? nil : v }
    }
    reply(c, 200, try! JSONSerialization.data(withJSONObject: ["items": marks]))
  }
  private func answer(_ c: NWConnection, _ line: String) {
    let full = line.components(separatedBy: " ").last ?? ""
    let line = line.components(separatedBy: "?")[0] // the steps the phone asks for (`?steps=1`) are not told apart
    log.append(line)
    if closed { return reply(c, 403, Data(#"{"error":"refused (device)"}"#.utf8)) }
    if line.hasPrefix("GET"), let d = gets[full] ?? gets[full.components(separatedBy: "?")[0]] { return reply(c, 200, d) }
    if line.hasSuffix("/t3/events") {
      streams.append(c)
      c.send(content: Data("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\ndata: ".utf8) + snapshot + Data("\n\n".utf8), completion: .idempotent)
    } else if line.hasPrefix("GET"), line.hasSuffix("/messages") {
      let data = try! JSONSerialization.data(withJSONObject: ["messages": turns])
      if held != nil { held!.append { self.reply(c, 200, data) } } else { reply(c, 200, data) }
    } else if line.hasPrefix("POST"), fails { reply(c, 500, Data(#"{"error":"ging nicht"}"#.utf8)) }
    else if line.hasPrefix("POST"), let o = says.first(where: { line.hasSuffix($0.key) })?.value { reply(c, 200, try! JSONSerialization.data(withJSONObject: o)) }
    else { reply(c, 200, Data(#"{"ok":true}"#.utf8)) }
  }
  private func reply(_ c: NWConnection, _ code: Int, _ d: Data) {
    let h = "HTTP/1.1 \(code) OK\r\nContent-Type: application/json\r\nContent-Length: \(d.count)\r\nConnection: close\r\n\r\n"
    c.send(content: Data(h.utf8) + d, completion: .contentProcessed { _ in c.cancel() })
  }
}

func user(_ t: String, _ more: [String: Any] = [:]) -> [String: Any] { ["role": "user", "text": t].merging(more) { $1 } }
func jeff(_ t: String, _ more: [String: Any] = [:]) -> [String: Any] { ["role": "assistant", "text": t].merging(more) { $1 } }

extension NWListener {
  /// On 127.0.0.1 alone: one on every address can share its port with another program's local server, which then answers.
  static func own(_ port: NWEndpoint.Port = .any) throws -> NWListener {
    let p = NWParameters.tcp
    p.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: port)
    p.allowLocalEndpointReuse = port != .any
    return try NWListener(using: p)
  }
}
