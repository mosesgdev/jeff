// A Mac with two screens sends one picture that holds both. The protocol's open part does not say where one ends, but
// screens of different height (or width) leave a black corner beside the smaller one, and that gives the border away.
// Two screens of the same size in line cannot be told apart this way: then there is only the whole picture, and zoom.
import CoreGraphics
import Foundation

struct DisplaySplit {
  struct Screen: Equatable, Sendable { let name: String; let area: CGRect }
  static let step = 8

  private var size = (w: 0, h: 0)
  /// Per sampled column the first and last row that is not black, per sampled row the same with columns. Taken over all
  /// pictures so far: a dark window at the edge must not look like the end of the screen for good.
  private var columns: [ClosedRange<Int>?] = [], rows: [ClosedRange<Int>?] = []

  /// `full` = the desk's own size when the picture is a smaller one of it; the screens are always given in the desk's pixels.
  mutating func look(at rgba: Data, width pw: Int, height ph: Int, full: (w: Int, h: Int)? = nil) -> [Screen] {
    let (w, h) = full ?? (pw, ph)
    if size != (w, h) { size = (w, h); columns = Array(repeating: nil, count: w / Self.step); rows = Array(repeating: nil, count: h / Self.step) }
    guard columns.count > 8, rows.count > 8, rgba.count >= pw * ph * 4, pw > 0, ph > 0 else { return [] }
    rgba.withUnsafeBytes { p in
      for r in rows.indices { for c in columns.indices {
        let o = (r * Self.step * ph / h * pw + c * Self.step * pw / w) * 4
        guard Int(p[o]) + Int(p[o + 1]) + Int(p[o + 2]) > 12 else { continue }
        columns[c] = Self.wider(columns[c], r); rows[r] = Self.wider(rows[r], c)
      } }
    }
    let whole = CGRect(x: 0, y: 0, width: w, height: h)
    if let s = Self.split(columns, across: rows.count) {
      return [Screen(name: "Links", area: Self.rect(0, s.at, s.first, w, h)), Screen(name: "Rechts", area: Self.rect(s.at, columns.count, s.second, w, h))].map { $0.within(whole) }
    }
    if let s = Self.split(rows, across: columns.count) {
      return [Screen(name: "Oben", area: Self.rect(0, s.at, s.first, h, w).turned), Screen(name: "Unten", area: Self.rect(s.at, rows.count, s.second, h, w).turned)].map { $0.within(whole) }
    }
    return []
  }

  private static func wider(_ a: ClosedRange<Int>?, _ v: Int) -> ClosedRange<Int> { a.map { min($0.lowerBound, v)...max($0.upperBound, v) } ?? v...v }

  /// Where the lines' reach changes once, and stays the same on both sides of it.
  static func split(_ lines: [ClosedRange<Int>?], across: Int) -> (at: Int, first: ClosedRange<Int>, second: ClosedRange<Int>)? {
    let n = lines.count, least = max(4, across * 4 / 100)
    guard n > 20 else { return nil }
    func reach(_ part: ArraySlice<ClosedRange<Int>?>) -> ClosedRange<Int>? {
      let known = part.compactMap { $0 }
      guard known.count >= part.count * 97 / 100, let lo = known.map(\.lowerBound).min(), let hi = known.map(\.upperBound).max() else { return nil }
      let same = known.count { $0.lowerBound - lo <= 2 && hi - $0.upperBound <= 2 }
      return same >= part.count * 95 / 100 ? lo...hi : nil
    }
    for at in (n * 12 / 100)..<(n * 88 / 100) {
      guard let a = lines[at - 1], let b = lines[at], abs(a.lowerBound - b.lowerBound) >= least || abs(a.upperBound - b.upperBound) >= least else { continue }
      if let first = reach(lines[..<at]), let second = reach(lines[at...]) { return (at, first, second) }
    }
    return nil
  }

  /// In pixels; up to one step too wide rather than too narrow, and at the picture's edge exactly on it.
  private static func rect(_ from: Int, _ to: Int, _ reach: ClosedRange<Int>, _ w: Int, _ h: Int) -> CGRect {
    let x0 = from * step, x1 = to == w / step ? w : to * step
    let y0 = max(0, (reach.lowerBound - 1) * step + 1), y1 = min(h, (reach.upperBound + 1) * step)
    return CGRect(x: x0, y: y0 < step ? 0 : y0, width: x1 - x0, height: (h - y1 < step ? h : y1) - (y0 < step ? 0 : y0))
  }
}

private extension CGRect { var turned: CGRect { CGRect(x: minY, y: minX, width: height, height: width) } }
private extension DisplaySplit.Screen { func within(_ r: CGRect) -> Self { Self(name: name, area: area.intersection(r)) } }
