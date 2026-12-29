// The phone talks to Jeff's server only (`/api/*`), never to Hermes, Buzz or Gmail directly: secrets stay on mini1.
import Foundation
import QuartzCore

/// The unit tests run inside this app: it stands still around them (no window of its own that reads, sends or takes a
/// notice meant for the test's window) and never falls back to Alex's real server.
enum Testing {
  #if DEBUG
  static let on = ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil || ProcessInfo.processInfo.environment["XCTestBundlePath"] != nil
  #else
  static let on = false
  #endif
}

enum Server {
  /// Simulator: the MacBook's tunnel to mini1. iPhone: mini1's tailnet address (Tailscale Serve), changeable in Einstellungen.
  static var base: URL {
    if let s = UserDefaults.standard.string(forKey: "serverURL"), let u = URL(string: s), !s.isEmpty { return u }
    // The Mac launcher (mac/) uses the MacBook's tunnel like the Electron app; the Simulator too.
    #if targetEnvironment(simulator) || os(macOS)
    let key = "JeffServerURL"
    #else
    let key = "JeffTailnetURL"
    #endif
    if Testing.on { return URL(string: "http://127.0.0.1:9")! }
    let fallback = Bundle.main.object(forInfoDictionaryKey: key) as? String ?? "http://127.0.0.1:4410"
    return URL(string: fallback)!
  }
}

/// What stands between this device and Jeff: no way to the server, not paired yet, or Tailscale runs as someone else.
enum Door { case down, unpaired, stranger }

struct APIError: LocalizedError {
  let message: String
  /// The request may have reached the server (a timeout, a dropped connection): a write must not be repeated by
  /// itself (the watch says so instead, Core/WatchBridge.swift).
  var unclear = false
  var door: Door? = nil
  var errorDescription: String? { message }
}

enum API {
  /// The Mac launcher shares this file without Device.swift (the pairing is only for iPhone and iPad).
  private static var kind: String {
    #if os(macOS)
    "Mac"
    #else
    Device.kind
    #endif
  }
  static let session: URLSession = {
    let c = URLSessionConfiguration.default
    c.timeoutIntervalForRequest = 20
    return URLSession(configuration: c)
  }()

  /// For big uploads: no 20-second limit.
  static let uploads: URLSession = {
    let c = URLSessionConfiguration.default
    c.timeoutIntervalForRequest = 600
    c.timeoutIntervalForResource = 6 * 3600
    return URLSession(configuration: c)
  }()

  static func url(_ path: String) -> URL { URL(string: path, relativeTo: Server.base)!.absoluteURL }

  static func get<T: Decodable>(_ path: String, as: T.Type = T.self) async throws -> T {
    try await run(URLRequest(url: url(path)))
  }

  @discardableResult
  static func post(_ path: String, _ body: [String: any Sendable] = [:]) async throws -> Data {
    var r = URLRequest(url: url(path))
    r.httpMethod = "POST"
    r.setValue("application/json", forHTTPHeaderField: "Content-Type")
    r.httpBody = try JSONSerialization.data(withJSONObject: body)
    return try await raw(r)
  }

  /// A body already turned into JSON (nested dictionaries that are not Sendable).
  @discardableResult
  static func post(_ path: String, json: Data) async throws -> Data {
    var r = URLRequest(url: url(path))
    r.httpMethod = "POST"
    r.setValue("application/json", forHTTPHeaderField: "Content-Type")
    r.httpBody = json
    return try await raw(r)
  }

  static func run<T: Decodable>(_ r: URLRequest) async throws -> T {
    let data = try await raw(r)
    return try Perf.measure("decode \(r.url?.path ?? "")", "\(data.count)B") { try JSONDecoder().decode(T.self, from: data) }
  }

  /// `file`: its bytes as the body, without the 20-second limit.
  static func raw(_ r: URLRequest, file: URL? = nil) async throws -> Data {
    let data: Data, res: URLResponse
    let t0 = Perf.on ? CACurrentMediaTime() : 0
    defer { if Perf.on { Perf.note("net \(r.httpMethod ?? "GET") \(r.url?.path ?? "")", ms: (CACurrentMediaTime() - t0) * 1000) } }
    do {
      if let file { (data, res) = try await uploads.upload(for: r, fromFile: file) } else { (data, res) = try await session.data(for: r) }
    } catch {
      throw APIError(message: "Jeff ist gerade nicht erreichbar.", unclear: API.unclear(error), door: .down)
    }
    let code = (res as? HTTPURLResponse)?.statusCode ?? 0
    guard (200..<300).contains(code) else {
      let msg = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
      if code == 403, msg == "refused (device)" { throw APIError(message: "Dieses \(kind) ist noch nicht gekoppelt. Einstellungen → Koppeln.", door: .unpaired) }
      if code == 403, msg == "refused (tailnet-user)" { throw APIError(message: "Im Tailnet nicht als Alex angemeldet.", door: .stranger) }
      throw APIError(message: msg ?? "Fehler \(code)")
    }
    return data
  }

  /// Whether a failed request may still have reached the server: it timed out or the connection dropped after it
  /// went out. A host that cannot be reached or a refused connection never got it.
  static func unclear(_ e: Error) -> Bool {
    guard let u = e as? URLError else { return false }
    return [.timedOut, .networkConnectionLost, .badServerResponse].contains(u.code)
  }

  /// A query value.
  static func q(_ s: String) -> String { s.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? s }

  static func esc(_ s: String) -> String { s.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/~"))) ?? s }
}
