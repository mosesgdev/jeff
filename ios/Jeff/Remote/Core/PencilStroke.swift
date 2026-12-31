// The Apple Pencil on the Mac's screen: the tip is the left button, exactly where it is. A tap must stay a click though the
// tip always trembles a little: until it has clearly moved its points wait, then all of them go out, none is lost.
import CoreGraphics
import Foundation

struct PencilStroke {
  enum Step: Equatable { case press(CGPoint), move(CGPoint), release, clicked }
  /// In points on the iPad.
  static let slop: CGFloat = 3
  /// A second tap near the first lands on the same spot, or the Mac sees two clicks instead of a double click.
  static let again: (time: TimeInterval, reach: CGFloat) = (0.45, 14)
  /// Fingers count again this long after the tip left: the palm goes up last.
  static let palm: TimeInterval = 0.4

  private var start: CGPoint?
  private var waiting: [CGPoint] = []
  private var moved = false
  private var tap: (time: TimeInterval, at: CGPoint)?
  private var left: TimeInterval = -10

  var down: Bool { start != nil }
  func ignoresFingers(at t: TimeInterval) -> Bool { down || t - left < Self.palm }

  mutating func began(_ p: CGPoint, at t: TimeInterval) -> [Step] {
    var at = p
    if let tap, t - tap.time < Self.again.time, (p - tap.at).length < Self.again.reach { at = tap.at }
    start = p; waiting = []; moved = false; tap = (t, at)
    return [.press(at)]
  }

  mutating func went(_ points: [CGPoint]) -> [Step] {
    guard let start else { return [] }
    if moved { return points.map(Step.move) }
    waiting += points
    guard waiting.contains(where: { ($0 - start).length > Self.slop }) else { return [] }
    moved = true; tap = nil
    defer { waiting = [] }
    return waiting.map(Step.move)
  }

  mutating func ended(_ points: [CGPoint], at t: TimeInterval) -> [Step] {
    guard down else { return [] }
    let last = went(points)
    defer { start = nil; waiting = []; left = t }
    return last + (moved ? [.release] : [.release, .clicked])
  }

  /// The system took it away, or the app leaves: only let go.
  mutating func cancelled(at t: TimeInterval) -> [Step] {
    guard down else { return [] }
    start = nil; waiting = []; left = t; tap = nil
    return [.release]
  }
}
