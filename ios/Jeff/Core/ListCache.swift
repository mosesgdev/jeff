// The last session list and config as the server sent them (Caches, this phone only), so a cold start shows Home at
// once and the server's list replaces it a moment later (docs/ios-tempo.md). Bytes as they came; nothing is sent.
import Foundation

enum ListCache {
  private static let queue = DispatchQueue(label: "dev.mosesgdev.jeff.listcache", qos: .utility)
  private static var dir: URL? { FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first }
  private static func file(_ name: String) -> URL? { dir?.appendingPathComponent("jeff-\(name).json") }

  static func save(sessions data: Data) { write(data, "sessions") }
  static func save(config data: Data) { write(data, "config") }

  private static func write(_ data: Data, _ name: String) {
    guard let url = file(name) else { return }
    queue.async { try? data.write(to: url, options: .atomic) }
  }

  /// Both or nothing (Home needs the Bereiche to group the sessions). Decoded off the main actor.
  static func load() async -> (AppConfig, SessionList)? {
    await withCheckedContinuation { cont in
      queue.async {
        guard let c = file("config").flatMap({ try? Data(contentsOf: $0) }), let s = file("sessions").flatMap({ try? Data(contentsOf: $0) }),
              let config = try? JSONDecoder().decode(AppConfig.self, from: c), let list = try? JSONDecoder().decode(SessionList.self, from: s)
        else { return cont.resume(returning: nil) }
        cont.resume(returning: (config, list))
      }
    }
  }
}
