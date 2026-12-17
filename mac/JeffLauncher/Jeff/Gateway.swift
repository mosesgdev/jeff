// Jeff's answer as it is written: the server's /api/gw (server/hermes/bridge.ts), the same live line the web app's
// chat uses (web/src/lib/hermes.ts). Resume the stored session, then every `message.delta` is a piece of the
// answer and `message.complete` ends the turn. Read only: the launcher never submits through it (questions go
// through the REST routes), so it only listens. If the line breaks, the answer still arrives with the stored
// transcript when the session changes (JeffStore.loadTurns).
import Foundation

@MainActor
final class Gateway {
  private let profile: String
  private let native: String
  private var task: URLSessionWebSocketTask?
  private var runtime: String?
  private var stopped = false
  var onDelta: ((String) -> Void)?
  var onEnd: (() -> Void)?

  init(profile: String, native: String) {
    self.profile = profile
    self.native = native
  }

  func start() {
    stopped = false
    var c = URLComponents(url: API.url("/api/gw"), resolvingAgainstBaseURL: false)!
    c.scheme = c.scheme == "https" ? "wss" : "ws"
    c.queryItems = [URLQueryItem(name: "profile", value: profile)]
    guard let url = c.url else { return }
    var r = URLRequest(url: url)
    // The bridge takes only the app's own origin (server/core/guard.ts appOrigins): the server we talk to.
    var o = URLComponents(url: Server.base, resolvingAgainstBaseURL: false)!
    o.path = ""; o.query = nil
    r.setValue(o.string, forHTTPHeaderField: "Origin")
    let t = URLSession.shared.webSocketTask(with: r)
    task = t
    t.resume()
    send(["jsonrpc": "2.0", "id": 1, "method": "session.resume", "params": ["session_id": native]])
    receive()
  }

  func stop() {
    stopped = true
    task?.cancel(with: .goingAway, reason: nil)
    task = nil
  }

  private func send(_ obj: [String: Any]) {
    guard let d = try? JSONSerialization.data(withJSONObject: obj), let s = String(data: d, encoding: .utf8) else { return }
    task?.send(.string(s)) { _ in }
  }

  private func receive() {
    task?.receive { [weak self] result in
      Task { @MainActor in
        guard let self, !self.stopped else { return }
        switch result {
        case .failure: return
        case .success(let m):
          if case .string(let s) = m { self.frame(s) }
          self.receive()
        }
      }
    }
  }

  private func frame(_ raw: String) {
    guard let f = (try? JSONSerialization.jsonObject(with: Data(raw.utf8))) as? [String: Any] else { return }
    if (f["id"] as? Int) == 1, let r = f["result"] as? [String: Any] {
      runtime = (r["session_id"] as? String) ?? native
      return
    }
    guard f["method"] as? String == "event", let p = f["params"] as? [String: Any], let type = p["type"] as? String else { return }
    let sid = p["session_id"] as? String
    guard sid == nil || sid == runtime || sid == native else { return }
    let payload = p["payload"] as? [String: Any] ?? [:]
    switch type {
    case "message.delta": if let t = payload["text"] as? String, !t.isEmpty { onDelta?(t) }
    case "message.complete": onEnd?()
    default: break
    }
  }
}
