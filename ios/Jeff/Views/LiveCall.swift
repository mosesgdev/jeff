// GPT Live's look on the phone, like the web's fullscreen call (web/src/ui/ui.tsx LiveView, .rd-livefs):
// five bars after the call's level, the state in words, the last lines of the transcript with a hanging
// indent, Stumm and Auflegen. GPTLive (Core/GPTLive.swift) drives the call; nothing here changes it.
import SwiftUI

struct LiveFullscreen: View {
  @Environment(GPTLive.self) private var live

  private var over: Bool { live.phase == .error || live.phase == .ended }
  private var label: String {
    switch live.phase {
    case .connecting, nil: "Verbindet …"
    case .error: live.error ?? "Fehler"
    case .ended: "Gespräch beendet"
    default: live.speaking ? "Jeff spricht" : live.phase == .asking ? "Jeff denkt nach …" : live.muted ? "Stumm" : "Hört zu"
    }
  }

  var body: some View {
    @Bindable var live = live
    VStack(spacing: 0) {
      Text("GPT Live").font(.system(size: 13, weight: .medium)).tracking(0.3).foregroundStyle(T.ink3).padding(.top, 12)
      VStack(spacing: 28) {
        LiveBars()
        Text(label).font(.system(size: 20, weight: .medium)).foregroundStyle(live.phase == .error ? T.red : T.ink2)
          .multilineTextAlignment(.center).padding(.horizontal, 24)
          .accessibilityAddTraits(.updatesFrequently)
      }
      .frame(maxHeight: .infinity)
      transcript
      HStack(spacing: 28) {
        if over {
          CallButton(symbol: "xmark", size: 60, label: "Schließen") { live.stop() }
        } else {
          CallButton(symbol: live.muted ? "mic.slash.fill" : "mic.fill", size: 60, label: live.muted ? "Mikrofon an" : "Mikrofon stumm", on: live.muted) { live.muted.toggle() }
          CallButton(symbol: "phone.down.fill", size: 72, label: "Auflegen", end: true) { live.stop() }
        }
      }
      .padding(.top, 24).padding(.bottom, 28)
    }
    .padding(.horizontal, 24)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(T.ground.ignoresSafeArea())
    .sensoryFeedback(.impact(weight: .light), trigger: live.phase)
  }

  /// "Du"/"Jeff" as a fixed column, so a wrapped line hangs under its own text.
  private var transcript: some View {
    let shown = Array(live.lines.suffix(4))
    return VStack(alignment: .leading, spacing: 6) {
      ForEach(shown) { l in
        HStack(alignment: .firstTextBaseline, spacing: 0) {
          Text(l.who == .du ? "Du" : "Jeff").font(.system(size: 15, weight: .medium)).foregroundStyle(T.ink3).frame(width: 40, alignment: .leading)
          Text(l.text).font(T.ui).foregroundStyle(l.id == shown.last?.id ? T.ink : T.ink2).lineSpacing(3)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
      }
    }
    .frame(maxWidth: 520, minHeight: 96, maxHeight: 220, alignment: .bottom)
    .clipped()
    .mask(LinearGradient(stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.18)], startPoint: .top, endPoint: .bottom))
  }
}

private struct CallButton: View {
  let symbol: String
  let size: CGFloat
  let label: String
  var on = false
  var end = false
  let action: () -> Void
  var body: some View {
    Button(action: action) {
      Image(systemName: symbol).font(.system(size: end ? 28 : 24, weight: .medium))
        .frame(width: size, height: size)
        .foregroundStyle(end ? .white : on ? T.onInk : T.ink)
        .background(end ? Color(hex: "#d93f3f") : on ? T.ink : T.surface, in: Circle())
    }
    .buttonStyle(PressScale())
    .accessibilityLabel(label)
    .accessibilityAddTraits(on ? .isSelected : [])
  }
}

private struct PressScale: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label.scaleEffect(configuration.isPressed ? 0.94 : 1).animation(.snappy(duration: 0.15), value: configuration.isPressed)
  }
}

/// Five bars in the manner of a voice agent's visualizer: a sweep while connecting or thinking, the live
/// level while listening (Alex) or speaking (Jeff), flat when the call is over (red on an error).
struct LiveBars: View {
  @Environment(GPTLive.self) private var live
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  var barWidth: CGFloat = 22
  var maxHeight: CGFloat = 148
  var gap: CGFloat = 14
  /// Bands from strong to weak, laid out so the strongest sits in the middle.
  private static let order = [3, 1, 0, 2, 4]
  private static let weight = [1.0, 0.86, 0.72, 0.58, 0.46]

  var body: some View {
    TimelineView(.animation(minimumInterval: 1.0 / 30)) { ctx in
      let t = ctx.date.timeIntervalSinceReferenceDate
      HStack(spacing: gap) {
        ForEach(0..<5, id: \.self) { i in
          Capsule().fill(color(i, t)).frame(width: barWidth, height: height(i, t))
            .opacity(live.phase == .ended ? 0.5 : 1)
        }
      }
      .frame(height: maxHeight)
      .animation(reduceMotion ? nil : .linear(duration: 0.09), value: level(t))
    }
    .accessibilityHidden(true)
  }

  private var sweeping: Bool { live.phase == .connecting || (live.phase == .asking && !live.speaking) }
  /// The level shown: Jeff's voice while he speaks, else Alex's mic (none while muted or thinking).
  private func level(_ t: Double) -> Double {
    if live.speaking { return live.voiceLevel }
    if live.phase == .listening { return live.micLevel }
    return 0
  }
  private func height(_ i: Int, _ t: Double) -> CGFloat {
    let b = Self.order[i]
    let wobble = reduceMotion ? 1 : 0.78 + 0.22 * sin(t * 9 + Double(b) * 1.7)
    let v = min(1, level(t) * Self.weight[b] * wobble)
    return barWidth + v * (maxHeight - barWidth)
  }
  private func color(_ i: Int, _ t: Double) -> Color {
    if live.phase == .error { return T.red }
    if sweeping {
      if reduceMotion { return T.ink4.mix(with: T.ink, by: 0.5 + 0.5 * cos(2 * .pi * t / 1.6)) }
      let period = live.phase == .asking ? 1.8 : 1.25
      var p = (t - Double(i) * 0.11).truncatingRemainder(dividingBy: period) / period
      if live.phase == .asking, p > 0.5 { p = 1 - p } // back and forth while thinking
      let k = max(0, 1 - abs(p - 0.25) / 0.2)
      return T.ink4.mix(with: T.ink, by: k)
    }
    if live.speaking { return T.ink }
    if live.phase == .listening { return T.ink2 }
    return T.ink4
  }
}
