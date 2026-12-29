// A small web server inside the test process, for the iPad's browser: pages by path, every request with its headers.
import Foundation
import Network

final class FakeWeb: @unchecked Sendable {
  struct Page { var code = 200; var type = "text/html; charset=utf-8"; var body = ""; var head: [String] = [] }
  private let q = DispatchQueue(label: "fake-web")
  private var listener: NWListener!
  private var pages: [String: Page] = [:]
  private var log: [(path: String, head: String)] = []
  private var open: [NWConnection] = []
  private(set) var port: UInt16 = 0

  init() async throws { try await start(nil) }
  private func start(_ at: UInt16?) async throws {
    listener = try NWListener(using: .tcp, on: at.flatMap { NWEndpoint.Port(rawValue: $0) } ?? .any)
    listener.newConnectionHandler = { [weak self] c in
      guard let self else { return c.cancel() }
      self.open.append(c); c.start(queue: self.q); self.read(c, Data())
    }
    await withCheckedContinuation { (k: CheckedContinuation<Void, Never>) in
      listener.stateUpdateHandler = { s in if case .ready = s { k.resume() } }
      listener.start(queue: q)
    }
    listener.stateUpdateHandler = nil
    port = listener.port!.rawValue
  }
  func stop() { listener.cancel(); q.sync { open.forEach { $0.cancel() }; open = [] } }

  func url(_ path: String) -> URL { URL(string: "http://127.0.0.1:\(port)\(path)")! }
  func page(_ path: String, _ html: String, title: String = "", code: Int = 200, head: [String] = []) {
    q.sync { pages[path] = Page(code: code, body: html.isEmpty ? "" : "<!doctype html><meta name=viewport content='width=device-width'><title>\(title)</title>\(html)", head: head) }
  }
  func file(_ path: String, _ text: String, type: String, head: [String] = []) { q.sync { pages[path] = Page(type: type, body: text, head: head) } }
  func hits(_ path: String) -> Int { q.sync { log.count { $0.path.components(separatedBy: "?")[0] == path } } }
  var heads: String { q.sync { log.map(\.head).joined(separator: "\n") } }

  private func read(_ c: NWConnection, _ had: Data) {
    c.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { [weak self] d, _, end, _ in
      guard let self else { return }
      let all = had + (d ?? Data())
      guard let cut = all.range(of: Data("\r\n\r\n".utf8)) else { if !end { self.read(c, all) }; return }
      let head = String(decoding: all[..<cut.lowerBound], as: UTF8.self), path = head.components(separatedBy: " ").dropFirst().first ?? "/"
      self.log.append((path, head))
      // "/stumm" never answers.
      if path == "/stumm" { return }
      let p = self.pages[path.components(separatedBy: "?")[0]] ?? Page(code: 404), body = Data(p.body.utf8)
      let h = "HTTP/1.1 \(p.code) X\r\nContent-Type: \(p.type)\r\nContent-Length: \(body.count)\r\n\(p.head.map { $0 + "\r\n" }.joined())Connection: close\r\n\r\n"
      c.send(content: Data(h.utf8) + body, completion: .contentProcessed { _ in c.cancel() })
    }
  }
}
