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
    TimelineView(.animation(minimumInterval: 1 / 30, paused: still)) { tl in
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
