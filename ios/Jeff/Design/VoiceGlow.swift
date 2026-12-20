// GPT Live's voice glow (look after libraries.dev "Voice Glow", MIT, built fresh here; no package): a soft,
// coloured glow rising from the bottom edge that grows and blooms with the voice, gathered into a narrow beam
// that travels side to side while Jeff thinks. Fed only from GPTLive's levels and phase; it never touches the
// microphone or the audio session. The pixels are a Metal shader (VoiceGlow.metal); this file is the driver.
import simd
import SwiftUI

/// What the glow shows; LiveFullscreen maps the call onto it.
enum GlowMode: Equatable {
  /// A voice is live: Alex listening (mic level) or Jeff speaking (his level).
  case live
  /// Connecting or Jeff thinking: the beam sweep.
  case thinking
  /// Mic off: a calm, flat idle glow.
  case muted
  /// Red and flat.
  case error
  /// Faded out.
  case off
}

struct VoiceGlow: View {
  var mode: GlowMode
  /// 0…1, read every frame (GPTLive updates it ~11 times a second; the envelope smooths it).
  var level: () -> Double
  @Environment(\.colorScheme) private var scheme
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var engine = GlowEngine()

  var body: some View {
    GeometryReader { geo in
      TimelineView(.animation(paused: mode == .off && !engine.visible)) { tl in
        let f = engine.step(now: tl.date.timeIntervalSinceReferenceDate, mode: mode, level: level(),
                            size: geo.size, dark: scheme == .dark, reduceMotion: reduceMotion)
        Rectangle()
          .colorEffect(ShaderLibrary.jeffVoiceGlow(
            .float2(geo.size), .floatArray(f.lobes),
            .float4(f.ceiling.x, f.ceiling.y, f.ceiling.z, f.ceiling.w), .float4(f.look.x, f.look.y, f.look.z, f.look.w)))
      }
    }
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }
}

/// The glow's palette: Jeff's project hues (Theme.swift `projectColors`), lifted for black and deepened for white,
/// centre lobe outwards. Blue stays the anchor in the middle; red only for an error.
enum GlowPalette {
  static func lobes(dark: Bool) -> [SIMD3<Float>] {
    (dark
      ? ["#3f7dff", "#8d5bff", "#12c9a8", "#ff4d8d", "#22b2ff", "#ffa333", "#5d6bff"]
      : ["#3d6ff2", "#8a5ef0", "#14b09c", "#ee4f8e", "#25a7e6", "#f5a13a", "#5662f2"]).map(rgb)
  }
  /// The hot line along the edge: white on black, a pale violet on white (white would vanish).
  static func core(dark: Bool) -> SIMD3<Float> { rgb(dark ? "#ffffff" : "#b9a4ff") }
  static func error(dark: Bool) -> [SIMD3<Float>] {
    (dark ? ["#f28482", "#e0605e", "#f5a09e"] : ["#d93f3f", "#e86060", "#c93434"]).map(rgb)
  }
  static func rgb(_ hex: String) -> SIMD3<Float> {
    var v: UInt64 = 0
    Scanner(string: String(hex.dropFirst())).scanHexInt64(&v)
    return SIMD3(Float((v >> 16) & 0xff), Float((v >> 8) & 0xff), Float(v & 0xff)) / 255
  }
}

/// One frame for the shader.
struct GlowFrame {
  var lobes: [Float] = []
  var ceiling = SIMD4<Float>.zero
  var look = SIMD4<Float>.zero
}

/// The driver: shapes the level (gate, soft saturation), follows it with an attack/release envelope so it never
/// flickers, slides the colours sideways while a voice comes in, gathers them into a beam for the sweep, and eases
/// between modes. Carried across frames in the view's @State.
final class GlowEngine {
  private var level = 0.0
  private var bands = SIMD3<Double>(0, 0, 0)
  private var flow = 0.0
  private var t = 0.0
  private var last: Double?
  private var presence = 0.0
  private var gather = 0.0
  private var sweepT = 0.0
  private var red = 0.0
  private var calm = 0.0
  private var held = 0.0

  var visible: Bool { presence > 0.002 }

  /// Centre lobe first, then outwards in pairs: offset (in lobe spacings), width, height (pt on a 393 pt phone).
  private static let shape: [(x: Double, w: Double, h: Double, band: Int)] = [
    (0, 100, 62, 0), (-1, 78, 54, 1), (1, 78, 54, 1), (-2, 68, 44, 2), (2, 68, 44, 2), (-3, 58, 36, 1), (3, 58, 36, 1),
  ]

  func step(now: Double, mode: GlowMode, level raw: Double, size: CGSize, dark: Bool, reduceMotion: Bool) -> GlowFrame {
    let dt = last.map { min(0.05, max(0, now - $0)) } ?? 1.0 / 60
    last = now
    t += dt
    let W = Double(size.width), H = Double(size.height)
    let k = W / 393

    // ── Modes, eased so nothing jumps ────────────────────────────────────
    presence = Self.follow(presence, mode == .off ? 0 : 1, dt, 0.35, 0.45)
    let thinking = mode == .thinking
    gather = Self.follow(gather, thinking && !reduceMotion ? 1 : 0, dt, 0.45, 0.5)
    held = Self.follow(held, thinking ? 1 : 0, dt, 0.4, 0.5)
    red = Self.follow(red, mode == .error ? 1 : 0, dt, 0.25, 0.4)
    calm = Self.follow(calm, mode == .muted || mode == .error ? 1 : 0, dt, 0.3, 0.3)

    // ── Level: gate + soft saturation, then fast up / slow down ──────────
    let target = mode == .live ? Self.shape(min(1, max(0, raw)), 0.04) : 0
    level = Self.follow(level, target, dt, 0.07, 0.32)
    // No spectrum from WebRTC's stats: out-of-phase wobbles scaled by the level make the lobes ripple.
    let wob = reduceMotion ? SIMD3<Double>(1, 1, 1) : SIMD3(1, 0.72 + 0.28 * sin(t * 9.1), 0.6 + 0.4 * sin(t * 13.7 + 2))
    for b in 0..<3 { bands[b] = Self.follow(bands[b], target * wob[b], dt, 0.06, 0.37) }

    // ── Idle breathing under the voice (calm and flat when muted / on an error) ──
    let breathe = reduceMotion ? 0.5 : 0.5 + 0.5 * sin(2 * .pi * t / (3.2 + 1.8 * calm))
    let idle = 0.2 * (1 - calm) + 0.1 * calm * (1 - red)
    var eff = level + (1 - level) * idle * (red > 0.5 ? 0.6 : breathe)
    eff = max(eff, 0.42 * held)

    // ── Geometry ─────────────────────────────────────────────────────────
    let hMul = 0.55 + 2.25 * eff
    let wMul = 0.9 + 0.35 * eff
    let s = 58 * k
    let span = s * Double(Self.shape.count)
    if !reduceMotion && mode == .live { flow = (flow + 46 * k * eff * dt).truncatingRemainder(dividingBy: span) }
    // The sweep: a beam travelling back and forth across the lower edge (eased at the turns).
    if gather > 0.01 { sweepT += dt } else { sweepT = 0 }
    let cx = W / 2 + sin(2 * .pi * sweepT / 2.6) * W * 0.3 * gather
    let squeeze = 1 - 0.85 * gather

    let colors = GlowPalette.lobes(dark: dark)
    let reds = GlowPalette.error(dark: dark)
    let strength: Float = dark ? 1 : 0.85
    var lobes: [Float] = []
    lobes.reserveCapacity(8 * (Self.shape.count + 1))
    for (i, l) in Self.shape.enumerated() {
      let x = Self.wrap(l.x * s + flow, span)
      let env = max(0, 1 - pow(x / (span / 2 + 4 * k), 2))
      let lift = 0.65 + 0.6 * bands[l.band]
      let px = cx + x * squeeze * wMul
      let rx = l.w * k * 0.95 * wMul * (1 - 0.45 * gather)
      let ry = l.h * k * 1.7 * hMul * (1 + 0.25 * gather) * (0.85 + 0.25 * lift)
      let c = simd_mix(colors[i], reds[i % reds.count], SIMD3(repeating: Float(red)))
      let a = Float(env * min(1, 0.55 + 0.45 * lift)) * strength
      lobes += [Float(px), Float(H + 6 * k), Float(rx), Float(ry), c.x, c.y, c.z, a]
    }
    // The hot core along the edge, tightest when gathered.
    let core = simd_mix(GlowPalette.core(dark: dark), reds[0], SIMD3(repeating: Float(red)))
    let coreA = Float((0.2 + 0.5 * eff) * (1 - 0.6 * calm)) * (dark ? 0.7 : 0.55)
    let coreRx = 150 * k * wMul * (1 - 0.45 * gather)
    let coreRy = 16 * k * (0.6 + hMul * 0.5)
    lobes.insert(contentsOf: [Float(cx), Float(H + 2 * k), Float(coreRx), Float(coreRy), core.x, core.y, core.z, coreA], at: 0)

    // The ceiling the glow rises in: wide and low at rest, tall and narrow while it holds a beam.
    let ceilRx = W * 0.62 * wMul * (1 - 0.48 * gather)
    let ceilRy = min(H, 150 * k * hMul)
    let opacity = Float(presence * presence * (3 - 2 * presence) * (0.55 + 0.45 * eff) * (1 - 0.3 * calm))
    return GlowFrame(lobes: lobes, ceiling: SIMD4(Float(cx), Float(H), Float(ceilRx), Float(ceilRy)),
                     look: SIMD4(opacity, 0, 0, 0))
  }

  /// Noise gate, then soft saturation so a loud voice rounds off instead of clipping.
  static func shape(_ raw: Double, _ gate: Double) -> Double {
    if raw <= gate { return 0 }
    let x = (raw - gate) / (1 - gate)
    return min(1, (1 - exp(-3 * x)) / (1 - exp(-3)))
  }

  /// One-pole follower: `attack` going up, `release` coming down (seconds).
  static func follow(_ prev: Double, _ target: Double, _ dt: Double, _ attack: Double, _ release: Double) -> Double {
    let tau = target > prev ? attack : release
    return prev + (target - prev) * (1 - exp(-dt / max(0.001, tau)))
  }

  static func wrap(_ x: Double, _ span: Double) -> Double {
    let m = (x + span / 2).truncatingRemainder(dividingBy: span)
    return (m < 0 ? m + span : m) - span / 2
  }
}
