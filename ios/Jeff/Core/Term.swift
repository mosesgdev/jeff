// A session's terminal for Play (Views/TermSheet.swift): WebSocket /api/term?session=<id> on the machine the
// session runs on (Hermes: mini1, T3: the MacBook worktree), the same wire as the web pane (server/term/pty.ts):
// binary = keystrokes / output, text = JSON control ({t:"resize"} out, {t:"info"} / {t:"exit"} in).
// The command goes in once the shell has drawn its prompt and gone quiet, like the web (SessionPane.tsx).
import Foundation
import Observation

struct TermWhere: Decodable, Equatable {
  let machine: String
  let cwd: String?
}

@MainActor @Observable
final class TermSession {
  enum State: Equatable { case connecting, open, ended(String?) }

  let sessionId: String
  private(set) var state = State.connecting
  private(set) var screen = TermScreen()
  private(set) var output = ""
  private(set) var place: TermWhere?
  @ObservationIgnored private var task: URLSessionWebSocketTask?
  @ObservationIgnored private var queue: [String] = []
  @ObservationIgnored private var ready = false
  @ObservationIgnored private var quiet: Task<Void, Never>?
  @ObservationIgnored private var cols = 60
  @ObservationIgnored private var rows = 30

  init(sessionId: String) { self.sessionId = sessionId }

  /// No 20-second request limit: a shell may sit quiet for minutes.
  private static let net: URLSession = {
    let c = URLSessionConfiguration.default
    c.timeoutIntervalForRequest = 24 * 3600
    c.timeoutIntervalForResource = 24 * 3600
    return URLSession(configuration: c)
  }()

  /// ws(s)://<server>/api/term?session=<id>, with the device token like every other request.
  private var request: URLRequest {
    var c = URLComponents(url: API.url("/api/term"), resolvingAgainstBaseURL: true)!
    c.scheme = c.scheme == "https" ? "wss" : "ws"
    c.percentEncodedQuery = "session=\(API.q(sessionId))"
    var r = URLRequest(url: c.url!)
    if let t = Device.token { r.setValue("Bearer \(t)", forHTTPHeaderField: "Authorization") }
    return r
  }

  func start(_ cmd: String) {
    queue.append(cmd)
    Task { [sessionId] in
      if let w = try? await API.get("/api/term/where?session=\(API.q(sessionId))", as: TermWhere.self), self.place == nil { self.place = w }
    }
    connect()
  }

  private func connect() {
    let t = Self.net.webSocketTask(with: request)
    task = t
    state = .connecting
    t.resume()
    receive(t)
    // The open itself is not reported to a plain task: the first frame or a short wait says it is up.
    settle(2.5)
  }

  private func receive(_ t: URLSessionWebSocketTask) {
    t.receive { [weak self] r in
      Task { @MainActor in
        guard let self, self.task === t else { return }
        switch r {
        case .failure(let e):
          if case .ended = self.state { return }
          self.end(self.state == .connecting || self.output.isEmpty ? "Terminal nicht erreichbar (\(e.localizedDescription))" : nil)
        case .success(let m):
          if self.state == .connecting { self.state = .open; self.sendSize() }
          switch m {
          case .data(let d): self.screen.feed(d); self.output = self.screen.text; self.settle(0.25)
          case .string(let s): self.control(s)
          @unknown default: break
          }
          self.receive(t)
        }
      }
    }
  }

  private func control(_ s: String) {
    guard let j = (try? JSONSerialization.jsonObject(with: Data(s.utf8))) as? [String: Any] else { return }
    if j["t"] as? String == "info", let m = j["machine"] as? String, !m.isEmpty {
      let cwd = (j["cwd"] as? String).flatMap { $0.isEmpty ? nil : $0 }
      place = TermWhere(machine: m, cwd: cwd ?? place?.cwd)
    }
    if j["t"] as? String == "exit" { end(nil) }
  }

  private func end(_ why: String?) {
    state = .ended(why)
    quiet?.cancel()
    task?.cancel(with: .normalClosure, reason: nil)
  }

  private func settle(_ s: Double) {
    guard !ready else { return }
    quiet?.cancel()
    quiet = Task { [weak self] in
      try? await Task.sleep(for: .seconds(s))
      guard !Task.isCancelled, let self else { return }
      self.ready = true
      if self.state == .connecting { self.state = .open; self.sendSize() }
      self.flush()
    }
  }

  private func flush() {
    guard ready, state == .open, let t = task, !queue.isEmpty else { return }
    let cmds = queue
    queue = []
    for c in cmds { t.send(.data(Data(ShellCommand.terminalInput(c, bracketed: screen.bracketed).utf8))) { _ in } }
  }

  /// A line typed in the sheet, or the same command again.
  func send(_ line: String) {
    if case .ended = state {
      screen = TermScreen(); output = ""; ready = false; queue = [line]; connect(); return
    }
    queue.append(line)
    flush()
  }

  /// Stopp: Ctrl-C to the running command.
  func interrupt() {
    guard state == .open else { return }
    task?.send(.data(Data([0x03]))) { _ in }
  }

  func resize(cols: Int, rows: Int) {
    guard cols != self.cols || rows != self.rows else { return }
    self.cols = cols; self.rows = rows
    sendSize()
  }

  private func sendSize() {
    guard state == .open else { return }
    task?.send(.string(#"{"t":"resize","cols":\#(cols),"rows":\#(rows)}"#)) { _ in }
  }

  func close() {
    queue = []
    quiet?.cancel()
    task?.cancel(with: .normalClosure, reason: nil)
    task = nil
  }
}
