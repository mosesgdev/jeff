// How good the way to the Mac is, and what is worth asking for over it. Pure arithmetic, no connection here.
import CoreGraphics
import Foundation

/// Fewer colours, a smaller picture and fewer pictures: by itself on a slow way, or as he set it.
enum RemoteSaving: String, CaseIterable, Sendable { case auto, on, off }

/// What the small gauge shows. Numbers only: nothing of the picture, and none of it is kept or logged.
struct RemoteReading: Equatable, Sendable {
  /// There and back.
  var delay: TimeInterval?
  var bytes = 0.0, pictures = 0.0
  /// The picture as the Mac sends it, and as it is on the Mac.
  var sent = CGSize.zero, whole = CGSize.zero
  var saving = false
}

struct LinkMeter {
  static let slowDelay = 0.04, slowRoom = 1_500_000.0 // bytes a second = 12 Mbit/s
  static let fastDelay = 0.025, fastRoom = 2_500_000.0
  /// There and back, and how many bytes a second fit through when there is something to send.
  private(set) var delay: TimeInterval?
  private(set) var room: Double?
  private(set) var slow = false
  private var turning: TimeInterval?
  private var bytes: [(at: TimeInterval, n: Int)] = [], shown: [TimeInterval] = []

  /// One question and its answer during the sign-in. The quickest counts: the Mac may think in between, the way does not.
  mutating func greeted(in t: TimeInterval) { delay = min(delay ?? t, t); slow = (delay ?? 0) > Self.slowDelay }
  /// The system's own figure for the connection. Nothing real is under a millisecond (a test server on this device is).
  mutating func system(_ t: TimeInterval) { if t > 0.001 { delay = t } }
  mutating func got(_ n: Int, at t: TimeInterval) { bytes.append((t, n)); bytes.removeAll { t - $0.at > 3 } }
  mutating func showed(at t: TimeInterval) { shown.append(t); shown.removeAll { t - $0 > 3 } }
  /// A piece big enough to fill the way tells how much fits through.
  mutating func filled(_ n: Int, in t: TimeInterval) {
    guard n >= 48_000 else { return }
    let r = Double(n) / max(t, 0.001)
    room = room.map { $0 * 0.6 + r * 0.4 } ?? r
  }

  /// True when it turned. Slow soon, fast again only after a while: every turn costs a whole picture.
  mutating func judge(at t: TimeInterval) -> Bool {
    let bad = (delay ?? 0) > Self.slowDelay || (room ?? .infinity) < Self.slowRoom
    let good = (delay ?? 0) < Self.fastDelay && (room ?? .infinity) > Self.fastRoom
    guard slow ? good : bad else { turning = nil; return false }
    let since = turning ?? t
    turning = since
    // The delay alone rises for a moment whenever the device's Wi-Fi naps.
    guard t - since >= (slow ? 8 : (room ?? .infinity) < Self.slowRoom ? 1.5 : 5) else { return false }
    slow.toggle(); turning = nil
    return true
  }

  func rates(at t: TimeInterval) -> (bytes: Double, pictures: Double) {
    (Double(bytes.filter { t - $0.at <= 2 }.reduce(0) { $0 + $1.n }) / 2, Double(shown.count { t - $0 <= 2 }) / 2)
  }
}

/// What to ask the Mac for: how much smaller (1, 2 or 3 = a third), and which part, in the Mac's own pixels.
struct PictureAim: Equatable {
  var level = 1
  var area = CGRect.zero

  /// On a slow way no more pixels than this at a time: 3024 × 1964 at half size, or a quarter of it sharp.
  static let budget: CGFloat = 1_700_000
  static let grid: CGFloat = 64

  /// `shown` = the whole desk or one of its screens, `seen` = what of it is on the glass, `need` = pixels of the glass for one of the Mac's.
  static func choose(shown: CGRect, seen: CGRect, need: CGFloat, slow: Bool, scales: Bool, now: PictureAim) -> PictureAim {
    let seen = seen.intersection(shown).isEmpty ? shown : seen.intersection(shown)
    var level = 1
    if scales {
      // Finer than the glass can show is wasted on any way.
      while level < 3, 1 / CGFloat(level + 1) >= need * 0.9 { level += 1 }
      if slow {
        // Staying as sharp as it is has a little more room, or a small zoom would turn it back and forth.
        while level < 3, seen.width * seen.height / CGFloat(level * level) > budget * (level == now.level ? 1.25 : 1) { level += 1 }
      }
    }
    if seen.width * seen.height > shown.width * shown.height * 0.7 { return PictureAim(level: level, area: shown) }
    let edge = slow ? 0.12 : 0.3, wide = seen.insetBy(dx: -seen.width * edge, dy: -seen.height * edge)
    let x0 = (wide.minX / grid).rounded(.down) * grid, y0 = (wide.minY / grid).rounded(.down) * grid
    let x1 = (wide.maxX / grid).rounded(.up) * grid, y1 = (wide.maxY / grid).rounded(.up) * grid
    let area = CGRect(x: x0, y: y0, width: x1 - x0, height: y1 - y0).intersection(shown)
    // What is being kept up to date still covers it, and is not far too much: nothing to ask.
    if level == now.level, now.area.contains(seen), shown.contains(now.area), now.area.width * now.area.height <= 2 * area.width * area.height { return now }
    return PictureAim(level: level, area: area)
  }

  /// The Mac rounds a scaled size to the nearest whole pixel, halves up.
  static func size(_ w: Int, _ h: Int, _ level: Int) -> (w: Int, h: Int) {
    let s = 1 / Double(level)
    return (max(1, Int((Double(w) * s).rounded())), max(1, Int((Double(h) * s).rounded())))
  }
}
