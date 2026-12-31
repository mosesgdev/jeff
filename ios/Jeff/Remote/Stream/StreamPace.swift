// How much the Mac may send. The device answers every frame, so the Mac knows how long one is on its way: longer than the way itself
// means something piles up in between (a Tailscale relay buffers a lot), and what piles up is delay he feels. So a frame is only
// made when the way is nearly empty, and the bitrate follows what really arrives. Pure arithmetic.
import CoreGraphics
import Foundation

struct StreamPace {
  static let least = 300_000.0, most = 25_000_000.0
  /// Bits a second for the encoder.
  private(set) var rate = 2_500_000.0
  /// There and back with nothing in the way: the least of the last while.
  private(set) var delay: TimeInterval?
  /// How long frames wait on top of it.
  private(set) var queue: TimeInterval = 0
  private var least: [(at: TimeInterval, v: TimeInterval)] = []
  private var open: [(id: UInt32, bytes: Int, at: TimeInterval)] = []
  private var arrived: [(at: TimeInterval, bytes: Int)] = []
  private var changed: TimeInterval = 0, grown: TimeInterval = 0, good = 10_000_000.0
  var waiting: Int { open.reduce(0) { $0 + $1.bytes } }

  /// Whether a new frame may go out now. One more than fits on the way itself keeps it full; more would only wait.
  func mayMake(at t: TimeInterval) -> Bool {
    guard let first = open.first else { return true }
    let way = delay ?? 0.3
    // Nothing answered for long: the way is stuck, adding to it makes it worse.
    if t - first.at > way + 0.6 { return false }
    return Double(waiting * 8) < rate * (way + 0.08) && open.count < 40
  }

  mutating func sent(_ id: UInt32, bytes: Int, at t: TimeInterval) { open.append((id, bytes, t)) }

  /// True when the encoder should get a new rate.
  mutating func answered(_ id: UInt32, at t: TimeInterval) -> Bool {
    guard let i = open.firstIndex(where: { $0.id == id }) else { return false }
    let f = open[i]
    // Frames arrive in order: an answer to one is an answer to those before it.
    let bytes = open[...i].reduce(0) { $0 + $1.bytes }
    open.removeSubrange(...i)
    let took = t - f.at
    arrived.append((t, bytes)); arrived.removeAll { t - $0.at > 1.5 }
    least.append((t, took)); least.removeAll { t - $0.at > 4 }
    // The way itself is what the quickest took. Down at once, up only step by step: a jam looks like a longer way at first, and
    // believing that would put even more into it.
    let quickest = least.map(\.v).min() ?? took
    if let d = delay, quickest > d { if t - grown > 0.3 { delay = min(quickest, d * 1.2 + 0.005); grown = t } } else { delay = quickest; grown = t }
    queue = max(0, took - (delay ?? took) - Double(f.bytes * 8) / rate)
    let before = rate, through = Double(arrived.reduce(0) { $0 + $1.bytes } * 8) / 1.5
    if queue > 0.15 {
      if queue > 0.4 {
        // So long a queue means the way was full all the time: what got through is what there is, however far down.
        if rate > through { good = through }
        rate = min(rate, through * 0.9)
      } else {
        // Only frames made after the last step tell anything about it, or one jam would count several times.
        guard f.at > changed else { return false }
        good = rate * 0.85
        rate = max(rate * 0.67, min(rate * 0.85, through * 0.9))
      }
    } else {
      guard t - changed > max(0.25, delay ?? 0), queue < 0.06, through > rate * 0.4 else { return false }
      // Quickly back to where it still went well, carefully beyond.
      rate *= rate < good ? 1.3 : 1.08
    }
    rate = min(max(rate, Self.least), Self.most)
    guard abs(rate - before) > before * 0.02 else { return false }
    changed = t
    return true
  }

  /// The size of the coded picture for a part of the screen: no finer than the glass, and no more than the rate can keep sharp.
  static func size(part: CGSize, glass: CGSize, rate: Double, now: CGSize?) -> CGSize {
    guard part.width >= 1, part.height >= 1 else { return CGSize(width: 16, height: 16) }
    // Bits per pixel and second that text on a screen needs to stay readable while it moves.
    let room = CGFloat(rate / 1.1), fit = min(1, glass.width / part.width, glass.height / part.height)
    var k = min(fit, sqrt(room / (part.width * part.height)))
    // Rather fewer pictures than letters nobody can read.
    k = max(k, min(fit, 1_500 / max(part.width, part.height)))
    // In steps, and only when it is worth a new start: each change costs a whole picture.
    k = max(0.1, (k * 8).rounded() / 8)
    let s = CGSize(width: even(part.width * k), height: even(part.height * k))
    if let now, abs(now.width / now.height - s.width / s.height) < 0.02, s.width / now.width < 1.3, s.width / now.width > 0.72, now.width <= part.width + 2 { return now }
    return s
  }
  private static func even(_ v: CGFloat) -> CGFloat { max(16, (v / 2).rounded() * 2) }
}
