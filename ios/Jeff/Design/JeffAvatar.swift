// Jeff, live: his real face (a black circle with two white eyes, no chef's hat; standing iOS rule), drawn in
// SwiftUI so it shows at once and costs no web view. Modes: idle (blinks now and then), work (the eyes look
// from side to side while a session runs), need (a blue dot: something waits for Alex), done (happy, squinting
// eyes for a moment). The still JeffFace (Chrome.swift) is the same face for lists and chips.
import SwiftUI

enum JeffMode: String { case idle, work, need, done }

struct JeffAvatar: View {
  var size: CGFloat
  var mode: JeffMode = .idle
  @Environment(\.colorScheme) private var scheme
  @Environment(\.accessibilityReduceMotion) private var still

  var body: some View {
    TimelineView(FaceSchedule(moving: mode == .work && !still, still: still)) { tl in
      let t = tl.date.timeIntervalSinceReferenceDate
      face(t: still ? 0 : t)
    }
    .frame(width: size, height: size)
    .accessibilityHidden(true)
  }

  private func face(t: Double) -> some View {
    let d = size * 0.82
    // Blink: a short close every ~4 s (not while working: then the eyes wander).
    let blink = mode != .work && t.truncatingRemainder(dividingBy: 4.2) < 0.12
    let look = mode == .work ? sin(t * 2.2) * d * 0.07 : 0
    let eyeH = mode == .done ? d * 0.12 : blink ? d * 0.04 : d * 0.3
    return ZStack(alignment: .topTrailing) {
      Circle().fill(Color(hex: "#111111"))
        .overlay(Circle().strokeBorder(Color.white.opacity(scheme == .dark ? 0.22 : 0), lineWidth: max(1, d * 0.03)))
        .overlay {
          HStack(spacing: d * 0.16) {
            Capsule().fill(.white).frame(width: d * 0.13, height: eyeH)
            Capsule().fill(.white).frame(width: d * 0.13, height: eyeH)
          }
          .offset(x: look, y: mode == .done ? -d * 0.04 : 0)
        }
        .frame(width: d, height: d)
        .frame(width: size, height: size)
      if mode == .need {
        Circle().fill(T.blue)
          .overlay(Circle().strokeBorder(T.ground, lineWidth: max(1.5, size * 0.03)))
          .frame(width: size * 0.2, height: size * 0.2)
          .offset(x: -size * 0.04, y: size * 0.06)
      }
    }
  }
}

/// When the face changes, and only then: every 1/30 s while it works (the eyes wander); otherwise at a blink's
/// start and end (every 4.2 s, see `face`), standing still in between. Reduce Motion: once.
private struct FaceSchedule: TimelineSchedule {
  var moving: Bool
  var still: Bool
  static let period = 4.2
  static let blink = 0.12

  func entries(from start: Date, mode: TimelineScheduleMode) -> AnyIterator<Date> {
    if still {
      var done = false
      return AnyIterator { defer { done = true }; return done ? nil : start }
    }
    if moving {
      var d = start
      return AnyIterator { defer { d = d.addingTimeInterval(1.0 / 30) }; return d }
    }
    let t0 = start.timeIntervalSinceReferenceDate
    var k = floor(t0 / Self.period)
    var edges: [Double] = []
    var first = true
    return AnyIterator {
      if first { first = false; return start }
      while edges.isEmpty {
        let a = k * Self.period
        edges = [a, a + Self.blink].filter { $0 > t0 }
        k += 1
      }
      return Date(timeIntervalSinceReferenceDate: edges.removeFirst())
    }
  }
}
