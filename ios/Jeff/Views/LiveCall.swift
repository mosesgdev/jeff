// GPT Live's look on the phone, like the web's fullscreen call (web/src/ui/ui.tsx LiveView, .rd-livefs):
// the voice glow rising from the bottom edge (VoiceGlowKit, vendored in Packages/, type mobile, colorful) after
// the call's level, the state in words, the last lines of the transcript with a hanging indent, Stumm and
// Auflegen. GPTLive (Core/GPTLive.swift) drives the call; nothing here changes it.
import SwiftUI
import VoiceGlowKit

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
      // Fixed height, so the transcript stays put when Schließen (60) replaces Auflegen (72).
      .frame(height: 72)
      .padding(.top, 24).padding(.bottom, 28)
    }
    .padding(.horizontal, 24)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    // The glow lies behind the transcript and the buttons and runs under the home indicator.
    .background { LiveGlow(mode: glow).ignoresSafeArea() }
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

/// What the glow shows; LiveFullscreen maps the call onto it.
enum GlowMode: Equatable {
  /// A voice is live: Alex listening (mic) or Jeff speaking (his voice).
  case live
  /// Connecting or Jeff thinking: the gathered beam.
  case thinking
  /// Mic off: a calm idle glow.
  case muted
  /// Red and flat.
  case error
  /// Faded out.
  case off
}

/// WebRTC's level → the glow's level. The original feeds the mic's RMS × 5 × sensitivity 3.1 (≈ 15.5) into the same
/// curve (gate, soft saturation, attack/release). WebRTC's `audioLevel` is the peak of the last ~100 ms, and speech
/// peaks run about 3.5× its RMS, so 15.5 / 3.5 ≈ 4.5: normal talking (audioLevel ~0.1–0.3) fills the glow like
/// talking into the original playground does.
enum VoiceGlowLevel {
  static let gain = 4.5
  static func from(_ audio: Double) -> Double { min(1, max(0, audio * gain)) }
}

/// GPT Live's voice glow: VoiceGlowKit (type mobile, colorful) fed only from GPTLive. The thinking beam is our own
/// driver of the package's `motion` input (the original's is a Pro feature): the lobes gather into one soft beam
/// that sways gently round the middle. Reduce Motion: no beam and no sway, the glow only rises and fades.
struct LiveGlow: View {
  let mode: GlowMode
  @Environment(GPTLive.self) private var live
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.colorScheme) private var scheme
  @State private var beam = BeamDriver()

  /// The phone's own corner, so the glow follows the screen's rounding at the bottom.
  private static let corner = 50.0

  var body: some View {
    // An error uses the dark tuning on white too: the light theme washes red out to pink.
    VoiceGlow(type: .mobile, levelProvider: level, motion: motion, active: mode != .off, colorVariant: .colorful,
              theme: mode == .error ? .dark : .auto, cornerRadius: Self.corner, options: options) {
      Color.clear.frame(maxWidth: .infinity, maxHeight: .infinity)
    }
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }

  private var level: () -> Double {
    let live = live, mode = mode, still = reduceMotion
    return {
      switch mode {
      case .live: VoiceGlowLevel.from(live.speaking ? live.voiceAudio : live.micAudio)
      case .thinking: still ? 0.35 : 0
      // A steady low glow, no voice in it.
      case .error: 0.42
      default: 0
      }
    }
  }

  private var motion: () -> VoiceGlowMotion {
    let beam = beam, on = mode == .thinking && !reduceMotion
    return { beam.step(on: on) }
  }

  private var options: VoiceGlowOptions {
    var o = VoiceGlowOptions()
    switch mode {
    case .muted:
      o.idle = 0.22
    case .error:
      // Clearly red: a red palette, no hue drift, no chromatic band, low and steady.
      o.idle = 0
      o.saturation = 2
      o.hueRange = 0
      o.bandStrength = 0
      o.coreLight = 0
      o.strength = 1
      o.colors = (scheme == .dark
        ? ["#ff3b30", "#ff453a", "#e0262f", "#ff5c4d", "#d91f26", "#ff4f45", "#c81d25"]
        : ["#e0141e", "#d70f1a", "#c80d16", "#e8232b", "#c40a14", "#dc1820", "#b80a12"]).compactMap(VoiceGlowColor.init(hex:))
    default:
      break
    }
    return o
  }
}

/// Eases the beam in and out and sways it round the centre (half-widths of the lobe ring; ±0.3 keeps it in the
/// middle third). Called once per frame by the glow.
private final class BeamDriver {
  private var gather = 0.0
  private var t = 0.0
  private var last: Date?

  func step(on: Bool) -> VoiceGlowMotion {
    let now = Date()
    let dt = last.map { min(0.05, max(0, now.timeIntervalSince($0))) } ?? 1.0 / 60
    last = now
    gather += ((on ? 1 : 0) - gather) * (1 - exp(-dt / (on ? 0.45 : 0.35)))
    if gather < 0.002 { t = 0; return .rest }
    t += dt
    let sway = sin(2 * .pi * t / 3.2)
    return VoiceGlowMotion(gather: gather, offset: 0.3 * sway, stretch: 0.25 * abs(cos(2 * .pi * t / 3.2)), heldLevel: 0.45)
  }
}
