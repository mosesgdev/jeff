// GPT Live's look on the phone, like the web's fullscreen call (web/src/ui/ui.tsx LiveView, .rd-livefs):
// the voice glow rising from the bottom edge (VoiceGlowKit, vendored in Packages/, type mobile, colorful) after
// the call's level, the state in words, the last lines of the transcript with a hanging indent, Stumm and
// Auflegen. GPTLive (Core/GPTLive.swift) drives the call; nothing here changes it.
import AVFoundation
import SwiftUI
import WebRTC
import VoiceGlowKit

struct LiveFullscreen: View {
  @Environment(GPTLive.self) private var live

  private var sharing: Bool { live.camera.state == .on }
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
      Text(sharing ? "GPT Live · Kamera wird geteilt" : "GPT Live").font(.system(size: 13, weight: .medium)).tracking(0.3).foregroundStyle(T.ink3).padding(.top, T.s3)
      VStack(spacing: T.gapSec) {
        if sharing { CameraPreview(camera: live.camera) }
        Text(label).font(.system(size: 20, weight: .medium)).foregroundStyle(live.phase == .error ? T.red : T.ink2)
          .multilineTextAlignment(.center).padding(.horizontal, T.s6)
          .accessibilityAddTraits(.updatesFrequently)
        if let n = live.camera.note, !over { CameraNote(note: n) { live.camera.clearNote() } }
      }
      .frame(maxHeight: .infinity)
      transcript
      HStack(spacing: T.s8) {
        if over {
          CallButton(symbol: "xmark", size: 60, label: "Schließen") { live.stop() }
        } else {
          CallButton(symbol: live.muted ? "mic.slash.fill" : "mic.fill", size: 60, label: live.muted ? "Mikrofon an" : "Mikrofon stumm", on: live.muted) { live.muted.toggle() }
          if live.camera.state != .none {
            CallButton(symbol: "video.fill", size: 60, label: sharing ? "Kamera aus" : "Kamera teilen", on: sharing) { Task { await live.camera.toggle() } }
          }
          CallButton(symbol: "phone.down.fill", size: 72, label: "Auflegen", end: true) { live.stop() }
        }
      }
      // Fixed height, so the transcript stays put when Schließen (60) replaces Auflegen (72).
      .frame(height: 72)
      .padding(.top, T.gapSec).padding(.bottom, T.s8)
    }
    .padding(.horizontal, T.s6)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    // The glow lies behind the transcript and the buttons and runs under the home indicator.
    .background { LiveGlow(mode: glow).ignoresSafeArea() }
    .background(T.ground.ignoresSafeArea())
    .sensoryFeedback(.impact(weight: .light), trigger: live.phase)
  }

  /// "Du"/"Jeff" as a fixed column, so a wrapped line hangs under its own text.
  private var transcript: some View {
    let shown = Array(live.lines.suffix(4))
    return VStack(alignment: .leading, spacing: T.s15) {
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

/// What the camera shows, small, with the way to the other camera; the camera button below ends it.
private struct CameraPreview: View {
  let camera: LiveCamera
  @Environment(\.colorScheme) private var scheme
  var body: some View {
    ZStack(alignment: .bottomTrailing) {
      Group {
        if let s = camera.eye?.session { CameraLayer(session: s) } else { T.surface }
      }
      .frame(width: 150, height: 200)
      .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
      .overlay { RoundedRectangle(cornerRadius: 24, style: .continuous).strokeBorder(scheme == .dark ? .white.opacity(0.1) : .black.opacity(0.1), lineWidth: 1) }
      .accessibilityElement()
      .accessibilityLabel(camera.front ? "Vorschau der Frontkamera" : "Vorschau der Rückkamera")
      Button { Task { await camera.flip() } } label: {
        Image(systemName: "arrow.triangle.2.circlepath.camera").font(.system(size: 15, weight: .medium))
          .foregroundStyle(.white).frame(width: 32, height: 32).background(.black.opacity(0.5), in: Circle())
          .frame(width: 48, height: 48).contentShape(Rectangle())
      }
      .buttonStyle(PressScale())
      .accessibilityLabel(camera.front ? "Zur Rückkamera" : "Zur Frontkamera")
    }
  }
}

private struct CameraLayer: UIViewRepresentable {
  let session: AVCaptureSession
  func makeUIView(context: Context) -> RTCCameraPreviewView {
    let v = RTCCameraPreviewView()
    (v.layer as? AVCaptureVideoPreviewLayer)?.videoGravity = .resizeAspectFill
    v.captureSession = session
    return v
  }
  func updateUIView(_ v: RTCCameraPreviewView, context: Context) {}
  static func dismantleUIView(_ v: RTCCameraPreviewView, coordinator: ()) { v.captureSession = nil }
}

/// Why the camera did not open: calm, the call goes on.
private struct CameraNote: View {
  let note: LiveCamera.Note
  let close: () -> Void
  @Environment(\.openURL) private var openURL
  var body: some View {
    VStack(spacing: T.s1) {
      Text(note.text).font(T.ui).foregroundStyle(T.ink2).multilineTextAlignment(.center)
      Button(note.settings ? "Einstellungen" : "Schließen") {
        if note.settings, let u = URL(string: UIApplication.openSettingsURLString) { openURL(u) }
        close()
      }
      .font(.system(size: 15, weight: .medium)).foregroundStyle(T.ink).frame(minWidth: 44, minHeight: 44)
    }
    .padding(.horizontal, T.s6)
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

  private var options: VoiceGlowOptions { mode.options(dark: scheme == .dark) }
}
