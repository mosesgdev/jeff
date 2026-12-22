// The call's colourful glow on the watch, the same as GPT Live's on the iPhone (LiveGlow): VoiceGlowKit, type mobile,
// colourful, driven the same way (Shared/Watch/GlowDrive.swift). Hört zu follows Alex's level, Jeff spricht Jeff's
// voice, Verbindet and Jeff denkt nach the gathered beam, Stumm a calm idle glow, Fehler red, Beendet off.
//
// The watch's differences: VoiceGlowKit draws its layers with Canvas gradients there (no shaders on watchOS), at most
// 30 frames a second, and calm when the display dims (always on) or Reduce Motion is on. The levels come from the
// call (CallModel, ten times a second); the glow never touches the sound.
import SwiftUI
import VoiceGlowKit
import WatchKit

struct CallGlow: View {
  let mode: GlowMode
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.isLuminanceReduced) private var dimmed
  @State private var beam = BeamDriver()

  /// The display's own rounding (about a quarter of its width on every watch), so the glow follows it.
  private static let corner = Double(WKInterfaceDevice.current().screenBounds.width) * 0.25

  var body: some View {
    VoiceGlow(type: .mobile, levelProvider: level, motion: motion, active: mode != .off, colorVariant: .colorful,
              theme: .dark, cornerRadius: Self.corner, options: options) {
      Color.clear.frame(maxWidth: .infinity, maxHeight: .infinity)
    }
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }

  /// CallModel's levels are RMS × 6 (mic) and × 5 (voice); the iPhone's glow gets about RMS × 15.5 (GlowDrive).
  private var level: () -> Double {
    let mode = mode, still = reduceMotion || dimmed
    return {
      MainActor.assumeIsolated {
        let m = CallModel.shared
        switch mode {
        case .live:
          if still { return 0.3 }
          return min(1, m.phase == .speaking ? m.voice * 3.1 : m.mic * 2.6)
        case .thinking: return still ? 0.35 : 0
        case .error: return 0.42
        default: return 0
        }
      }
    }
  }

  private var motion: () -> VoiceGlowMotion {
    let beam = beam, on = mode == .thinking && !reduceMotion && !dimmed
    return { beam.step(on: on) }
  }

  private var options: VoiceGlowOptions {
    var o = mode.options(dark: true)
    // The phone preset on a screen half as wide.
    o.scale = 0.55
    // Battery: 30 frames a second at most, one a second while the display is dimmed.
    o.frameInterval = dimmed ? 1 : 1.0 / 30
    return o
  }
}
