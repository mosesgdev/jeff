// The voice glow's drive, the same on the iPhone (LiveGlow in Jeff/Views/LiveCall.swift) and the watch (CallGlow in
// JeffWatch/Views/CallGlow.swift): what it shows, how a voice level becomes its level, and the thinking beam.
import Foundation
import VoiceGlowKit

/// What the glow shows; LiveFullscreen and the watch's call map the call onto it.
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

extension GlowMode {
  /// The glow's settings for this mode; `dark`: the dark scheme (the error's red differs).
  func options(dark: Bool) -> VoiceGlowOptions {
    var o = VoiceGlowOptions()
    switch self {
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
      o.colors = (dark
        ? ["#ff3b30", "#ff453a", "#e0262f", "#ff5c4d", "#d91f26", "#ff4f45", "#c81d25"]
        : ["#e0141e", "#d70f1a", "#c80d16", "#e8232b", "#c40a14", "#dc1820", "#b80a12"]).compactMap(VoiceGlowColor.init(hex:))
    default:
      break
    }
    return o
  }
}

/// WebRTC's level → the glow's level. The original feeds the mic's RMS × 5 × sensitivity 3.1 (≈ 15.5) into the same
/// curve (gate, soft saturation, attack/release). WebRTC's `audioLevel` is the peak of the last ~100 ms, and speech
/// peaks run about 3.5× its RMS, so 15.5 / 3.5 ≈ 4.5: normal talking (audioLevel ~0.1–0.3) fills the glow like
/// talking into the original playground does.
enum VoiceGlowLevel {
  static let gain = 4.5
  static func from(_ audio: Double) -> Double { min(1, max(0, audio * gain)) }
}

/// Eases the beam in and out and sways it round the centre (half-widths of the lobe ring; ±0.3 keeps it in the
/// middle third). Called once per frame by the glow.
final class BeamDriver {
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
