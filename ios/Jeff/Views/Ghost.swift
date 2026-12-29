// The Wegwerf-Chat (Alex, 29 Dec; server/sessions/index.ts endGhost, web views/Ghost.tsx, PRODUCT.md "Wegwerf-Chat"): the
// ghost in an empty new chat switches the next chat to one and back; while one is open it says so and leads there. The
// line above the field has its two ways out, "Behalten" and "Beenden" (Views/AreaAsk.swift shows it).
import SwiftUI

/// SF Symbols has no ghost. Drawn on a 20 pt grid; filled, the eyes are holes.
struct GhostShape: Shape {
  var eyes = true
  func path(in r: CGRect) -> Path {
    let k = min(r.width, r.height) / 20
    let o = CGPoint(x: r.midX - 10 * k, y: r.midY - 10 * k)
    func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: o.x + x * k, y: o.y + y * k) }
    var s = Path()
    s.move(to: p(3, 17.2))
    s.addLine(to: p(3, 9))
    s.addArc(center: p(10, 9), radius: 7 * k, startAngle: .degrees(180), endAngle: .degrees(0), clockwise: false)
    s.addLine(to: p(17, 17.2))
    // The hem: three soft waves, closed at the sides.
    s.addQuadCurve(to: p(15.2, 17.7), control: p(16.6, 18.9))
    s.addQuadCurve(to: p(12.4, 17.7), control: p(13.8, 15.8))
    s.addQuadCurve(to: p(7.6, 17.7), control: p(10, 20.3))
    s.addQuadCurve(to: p(4.8, 17.7), control: p(6.2, 15.8))
    s.addQuadCurve(to: p(3, 17.2), control: p(3.4, 18.9))
    s.closeSubpath()
    if eyes { s.addPath(GhostEyes().path(in: r)) }
    return s
  }
}

private struct GhostEyes: Shape {
  func path(in r: CGRect) -> Path {
    let k = min(r.width, r.height) / 20
    var s = Path()
    for x in [7.4, 12.6] { s.addEllipse(in: CGRect(x: r.midX + (x - 11.25) * k, y: r.midY - 2.6 * k, width: 2.5 * k, height: 3.2 * k)) }
    return s
  }
}

struct GhostIcon: View {
  let on: Bool
  var size: CGFloat = 21
  var body: some View {
    ZStack {
      if on { GhostShape().fill(style: FillStyle(eoFill: true)) }
      else {
        GhostShape(eyes: false).stroke(style: StrokeStyle(lineWidth: size * 0.08, lineJoin: .round))
        GhostEyes().fill()
      }
    }
    .frame(width: size, height: size).accessibilityHidden(true)
  }
}

/// Top right in an empty new chat. `open`: the one that is still open; then the button shows it and opens it.
struct GhostButton: View {
  let on: Bool
  let open: Session?
  let toggle: () -> Void
  let show: (Session) -> Void
  @Environment(\.accessibilityReduceMotion) private var still
  var body: some View {
    if let open, !on {
      let waits = open.waitsAsGhost
      Button { show(open) } label: {
        HStack(spacing: T.gapIcon) {
          GhostIcon(on: true)
          Text(waits ? "Wartet" : "Offen").font(T.ui.weight(.medium)).lineLimit(1).fixedSize()
        }
        .foregroundStyle(T.ink).padding(.horizontal, T.padCtl).frame(minHeight: T.round)
        .glassEffect(.regular.interactive(), in: Capsule())
        .contentShape(Capsule())
      }
      .buttonStyle(ComposerPress())
      .accessibilityLabel(waits ? "Wegwerf-Chat wartet auf dich" : "Wegwerf-Chat offen")
    } else {
      Button(action: toggle) {
        GhostIcon(on: on)
          .foregroundStyle(on ? T.onInk : T.ink)
          .frame(width: T.round, height: T.round)
          .background(on ? T.ink : .clear, in: Circle())
          .glassEffect(.regular.interactive(), in: Circle())
          .contentShape(Circle())
          .animation(still ? nil : .snappy(duration: 0.2), value: on)
      }
      .buttonStyle(ComposerPress())
      .sensoryFeedback(.selection, trigger: on)
      .accessibilityLabel("Wegwerf-Chat").accessibilityValue(on ? "an" : "aus").accessibilityAddTraits(.isToggle)
    }
  }
}

/// The line above the field while the ghost is on and nothing is sent.
struct GhostLine: View {
  static let text = "Wegwerf-Chat. Er steht in keiner Liste."
  @Environment(\.pad) private var pad
  var body: some View {
    Text(Self.text).font(T.meta).foregroundStyle(T.ink2)
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, pad ? T.padRowX : T.pad).padding(.bottom, T.s2)
      .transition(.opacity)
  }
}

/// What stands in the field when the ghost leads to the open one on another screen: that chat takes it.
@MainActor enum GhostCarry {
  static var held: (id: String, text: String, files: [Upload])?
  static func take(_ id: String) -> (text: String, files: [Upload])? {
    guard let h = held, h.id == id else { return nil }
    held = nil
    return (h.text, h.files)
  }
}

extension Session {
  var isOpenGhost: Bool { ghost == true && ghostEnded == nil && side != true }
  /// As if it stood in the lists: its state for the ghost button and the ••• sheet.
  var asListed: Session { var s = self; s.archived = false; return s }
  var waitsAsGhost: Bool { if case .need = HomeStatus.own(asListed) { return true }; return false }
}

extension Store {
  /// The open Wegwerf-Chat (the server keeps at most one).
  var openGhost: Session? { sessions.filter(\.isOpenGhost).max { ($0.createdAt ?? 0) < ($1.createdAt ?? 0) } }
  func endGhost(_ s: Session) async throws { try await ghost(s, "end") }
  func keepGhost(_ s: Session) async throws { try await ghost(s, "keep") }
  private func ghost(_ s: Session, _ what: String) async throws {
    replace(try JSONDecoder().decode(Session.self, from: try await API.post("/api/sessions/\(API.esc(s.id))/\(what)", [String: any Sendable]())))
  }
}
