// The one live stream (GET /api/live, SSE): typed events like session.changed or mail.changed.
import Foundation

struct LiveEvent: Sendable {
  let type: String
  let data: Data
}

enum Live {
  /// Yields events until cancelled; reconnects with back-off and says when it is connected.
  static func events(online: @escaping @Sendable (Bool) -> Void) -> AsyncStream<LiveEvent> {
    AsyncStream { cont in
      let task = Task {
        var wait: UInt64 = 1
        while !Task.isCancelled {
          do {
            var r = URLRequest(url: API.url("/api/live?lite=1"))
            r.timeoutInterval = 3600
            r.setValue("text/event-stream", forHTTPHeaderField: "Accept")
            let (bytes, res) = try await URLSession.shared.bytes(for: r)
            guard (res as? HTTPURLResponse)?.statusCode == 200 else { throw APIError(message: "live") }
            online(true)
            wait = 1
            for try await line in bytes.lines {
              guard line.hasPrefix("data:") else { continue }
              let json = Data(line.dropFirst(5).trimmingCharacters(in: .whitespaces).utf8)
              let t = (try? JSONSerialization.jsonObject(with: json) as? [String: Any])?["t"] as? String
              if let t { cont.yield(LiveEvent(type: t, data: json)) }
            }
          } catch {}
          online(false)
          try? await Task.sleep(nanoseconds: wait * 1_000_000_000)
          wait = min(wait * 2, 30)
        }
        cont.finish()
      }
      cont.onTermination = { _ in task.cancel() }
    }
  }
}
