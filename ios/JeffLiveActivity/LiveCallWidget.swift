// GPT Live as a call in the Dynamic Island and on the lock screen. The app's voice glow (VoiceGlowKit, Metal at
// 60 fps) cannot run here: a Live Activity is drawn from snapshots, without a frame loop or Metal. So the glow is a
// still gradient in the same colours (VoiceGlowKit's colorful palette) that changes between snapshots: size by the
// voice's step, colours turned a little with every update, blue-violet while Jeff thinks, grey when muted. iOS
// blends each change over.
import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

@main
struct JeffLiveActivityBundle: WidgetBundle {
  var body: some Widget { LiveCallWidget() }
}

struct LiveCallWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: LiveCallAttributes.self) { ctx in
      LockScreenCall(start: ctx.attributes.start, state: ctx.state)
        .activityBackgroundTint(Color(white: 0.07))
        .activitySystemActionForegroundColor(.white)
    } dynamicIsland: { ctx in
      let s = ctx.state
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          GlowOrb(state: s, size: 44).padding(.leading, L.s15).padding(.top, L.s1)
        }
        DynamicIslandExpandedRegion(.center) {
          VStack(alignment: .leading, spacing: L.s05) {
            Text("Jeff").font(.system(size: 17, weight: .semibold))
            Text(s.label).font(.system(size: 13)).foregroundStyle(.secondary).contentTransition(.opacity)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.top, L.s15)
        }
        DynamicIslandExpandedRegion(.trailing) {
          Elapsed(start: ctx.attributes.start).font(.system(size: 15, weight: .medium)).padding(.top, L.s3).padding(.trailing, L.s15)
        }
        DynamicIslandExpandedRegion(.bottom) {
          CallButtons(muted: s.muted).padding(.top, L.s15)
        }
      } compactLeading: {
        GlowOrb(state: s, size: 22)
      } compactTrailing: {
        HStack(spacing: L.s15) {
          Elapsed(start: ctx.attributes.start).font(.system(size: 13, weight: .medium))
          Image(systemName: s.symbol).font(.system(size: 12, weight: .semibold)).foregroundStyle(s.tint)
            .contentTransition(.symbolEffect(.replace))
        }
      } minimal: {
        GlowOrb(state: s, size: 22)
      }
      .keylineTint(s.tint)
    }
  }
}

/// The running time, counted by the system.
private struct Elapsed: View {
  let start: Date
  var body: some View {
    Text(timerInterval: start...Date.distantFuture, countsDown: false)
      .monospacedDigit()
      .multilineTextAlignment(.trailing)
      .frame(width: 42, alignment: .trailing)
  }
}

private struct CallButtons: View {
  let muted: Bool
  var body: some View {
    HStack(spacing: L.s2) {
      Button(intent: LiveCallMuteIntent()) {
        Label(muted ? "Mikrofon an" : "Stumm", systemImage: muted ? "mic.slash.fill" : "mic.fill")
          .font(.system(size: 15, weight: .medium))
          .frame(maxWidth: .infinity, minHeight: 44)
          .foregroundStyle(muted ? .black : .white)
          .background(muted ? Color.white : Color(white: 0.2), in: Capsule())
      }
      .buttonStyle(.plain)
      Button(intent: LiveCallHangUpIntent()) {
        Label("Auflegen", systemImage: "phone.down.fill")
          .font(.system(size: 15, weight: .medium))
          .frame(maxWidth: .infinity, minHeight: 44)
          .foregroundStyle(.white)
          .background(Color(red: 0.85, green: 0.25, blue: 0.25), in: Capsule())
      }
      .buttonStyle(.plain)
    }
  }
}

private struct LockScreenCall: View {
  let start: Date
  let state: LiveCallAttributes.ContentState
  var body: some View {
    VStack(spacing: L.s3) {
      HStack(spacing: L.s3) {
        GlowOrb(state: state, size: 44)
        VStack(alignment: .leading, spacing: L.s05) {
          Text("Jeff · GPT Live").font(.system(size: 17, weight: .semibold))
          Text(state.label).font(.system(size: 14)).foregroundStyle(.secondary).contentTransition(.opacity)
        }
        Spacer(minLength: L.s2)
        Elapsed(start: start).font(.system(size: 17, weight: .medium))
      }
      CallButtons(muted: state.muted)
    }
    .foregroundStyle(.white)
    .padding(L.s4)
    .background(alignment: .bottom) { GlowBand(state: state) }
  }
}

// MARK: - Glow

/// VoiceGlowKit's colorful palette (dark variant: the island and the lock screen card are dark).
private enum Palette {
  static let colorful: [Color] = [(255, 70, 120), (255, 150, 40), (60, 220, 130), (40, 200, 190), (60, 190, 255), (90, 100, 255), (175, 70, 255)]
    .map { Color(red: $0.0 / 255, green: $0.1 / 255, blue: $0.2 / 255) }
  static let thinking: [Color] = [(90, 100, 255), (60, 190, 255), (175, 70, 255)]
    .map { Color(red: $0.0 / 255, green: $0.1 / 255, blue: $0.2 / 255) }
  static let muted: [Color] = [Color(white: 0.42), Color(white: 0.3), Color(white: 0.42)]

  static func colors(_ s: LiveCallAttributes.ContentState) -> [Color] {
    switch s.mode {
    case .thinking, .connecting: thinking
    case .muted: muted
    case .listening, .speaking: colorful
    }
  }
}

private extension LiveCallAttributes.ContentState {
  var tint: Color {
    switch mode {
    case .speaking: Color(red: 1, green: 0.45, blue: 0.6)
    case .listening: Color(red: 0.5, green: 0.82, blue: 1)
    case .thinking, .connecting: Color(red: 0.62, green: 0.5, blue: 1)
    case .muted: Color(white: 0.6)
    }
  }
  var symbol: String {
    switch mode {
    case .speaking: "waveform"
    case .listening: "ear"
    case .thinking, .connecting: "ellipsis"
    case .muted: "mic.slash.fill"
    }
  }
  /// How big the orb glows: the voice's step, a calm middle while thinking.
  var scale: Double {
    switch mode {
    case .muted: 0.72
    case .thinking, .connecting: 0.88
    case .listening, .speaking: [0.8, 0.94, 1.08][min(2, max(0, level))]
    }
  }
}

/// Jeff's glow point: a soft round gradient in the glow's colours with a light core.
private struct GlowOrb: View {
  let state: LiveCallAttributes.ContentState
  let size: CGFloat
  var body: some View {
    let colors = Palette.colors(state)
    ZStack {
      Circle()
        .fill(AngularGradient(colors: colors + [colors[0]], center: .center, angle: .degrees(Double(state.spin % 12) * 30)))
        .blur(radius: size * 0.08)
      Circle()
        .fill(RadialGradient(colors: [.white.opacity(state.muted ? 0.15 : 0.55), .clear], center: .center, startRadius: 0, endRadius: size * 0.42))
    }
    .frame(width: size, height: size)
    .scaleEffect(state.scale)
    .shadow(color: (colors.first ?? .white).opacity(state.muted ? 0 : 0.25 + 0.2 * Double(state.level)), radius: size * 0.22)
    .animation(.smooth(duration: 0.6), value: state)
    .accessibilityLabel("Jeff \(state.label)")
  }
}

/// The lock screen card's lower edge: the app's glow rising from the bottom, as still colour lobes.
private struct GlowBand: View {
  let state: LiveCallAttributes.ContentState
  var body: some View {
    let c = Palette.colors(state)
    let shift = state.spin % c.count
    let lobes = (0..<3).map { c[($0 * 2 + shift) % c.count] }
    let height = state.muted ? 34.0 : 46.0 + 14.0 * Double(state.level)
    HStack(spacing: -L.s8) {
      ForEach(0..<3, id: \.self) { i in
        Ellipse().fill(RadialGradient(colors: [lobes[i].opacity(0.75), .clear], center: .bottom, startRadius: 0, endRadius: 120))
      }
    }
    .frame(height: height)
    .blur(radius: 14)
    .offset(y: 18)
    .opacity(state.muted ? 0.35 : 1)
    .allowsHitTesting(false)
    .animation(.smooth(duration: 0.6), value: state)
  }
}
