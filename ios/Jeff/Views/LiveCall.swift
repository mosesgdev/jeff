// GPT Live's look on the phone, like the web's fullscreen call (web/src/ui/ui.tsx LiveView, .rd-livefs):
// the voice glow rising from the bottom edge (Design/VoiceGlow.swift) after the call's level, the state in
// words, the last lines of the transcript with a hanging indent, Stumm and Auflegen. GPTLive (Core/GPTLive.swift) drives the call; nothing here changes it.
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

  /// Alex listening: his mic; Jeff speaking: his voice; connecting or thinking: the beam sweep.
  private var glow: GlowMode {
    switch live.phase {
    case nil, .ended: .off
    case .error: .error
    case .connecting: .thinking
    default: live.speaking ? .live : live.phase == .asking ? .thinking : live.muted ? .muted : .live
    }
  }

  var body: some View {
    @Bindable var live = live
    VStack(spacing: 0) {
      Text("GPT Live").font(.system(size: 13, weight: .medium)).tracking(0.3).foregroundStyle(T.ink3).padding(.top, 12)
      VStack(spacing: 28) {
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
    // The glow lies behind the transcript and the buttons and runs under the home indicator.
    .background(alignment: .bottom) {
      VoiceGlow(mode: glow) { [live] in live.speaking ? live.voiceLevel : live.micLevel }
        .containerRelativeFrame(.vertical) { h, _ in h * 0.62 }
        .ignoresSafeArea(edges: .bottom)
    }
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
    configuration.label.scaleEffect(configuration.isPressed ? 0.96 : 1).animation(.snappy(duration: 0.15), value: configuration.isPressed)
  }
}
