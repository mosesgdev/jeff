// "Jeff fragen": a voice call (CallModel). Jeff big in the middle, one word for the state, his words small below,
// Stumm and Auflegen always on screen (no scrolling), the colourful glow rising from the bottom behind them (CallGlow,
// as on the iPhone). While Jeff speaks a tap on him stops him. Leaving the screen hangs up.
import SwiftUI
import WatchKit

struct CallScreen: View {
  @State private var call = CallModel.shared

  /// Small watches (40/41 mm, under 220 pt high): a smaller Jeff and lower buttons, so everything fits without
  /// scrolling.
  private let compact = WKInterfaceDevice.current().screenBounds.height < 220

  var body: some View {
    Group {
      if call.phase.live || call.phase == .idle { inCall } else { after }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background {
      ZStack {
        W.ground
        CallGlow(mode: glow)
      }
      .ignoresSafeArea()
    }
    .task { if call.phase == .idle || !call.phase.live { await call.start() } }
    .onDisappear { call.leave() }
  }

  private var inCall: some View {
    VStack(spacing: 0) {
      Spacer(minLength: 0)
      figure
      word
      detail
        .padding(.horizontal, W.s15)
        .frame(minHeight: 18, alignment: .top)
      Spacer(minLength: W.s15)
      controls
    }
  }

  /// Fehler / Beendet: Jeff small, the message whole, one button (closing is the back arrow up top).
  private var after: some View {
    VStack(spacing: W.s05) {
      JeffFigure(mode: .idle, size: 44)
      word
      detail
        .padding(.horizontal, W.s1)
        .fixedSize(horizontal: false, vertical: true)
      Spacer(minLength: W.s15)
      controls
    }
  }

  private var word: some View {
    Text(call.phase.word)
      .font(.headline)
      .contentTransition(.opacity)
      .animation(.easeOut(duration: 0.15), value: call.phase.word)
      .accessibilityAddTraits(.isHeader)
      .padding(.top, W.s05)
  }

  /// The glow's mode, as LiveFullscreen maps GPT Live on the iPhone.
  private var glow: GlowMode {
    switch call.phase {
    case .failed: .error
    case .ended, .idle: .off
    case .connecting, .thinking: .thinking
    case .speaking: .live
    case .listening: call.muted ? .muted : .live
    }
  }

  /// Jeff; while he speaks a tap stops him (the call is half duplex: talking over him does not reach the server).
  private var figure: some View {
    JeffFigure(mode: call.phase == .thinking ? .work : .idle, size: compact ? 62 : 84)
      .frame(width: compact ? 72 : 96, height: compact ? 72 : 96)
      .contentShape(Circle())
      .onTapGesture { call.cutJeff() }
      .accessibilityAddTraits(call.phase == .speaking ? .isButton : [])
      .accessibilityLabel(call.phase == .speaking ? "Jeff unterbrechen" : "Jeff")
  }

  @ViewBuilder private var detail: some View {
    switch call.phase {
    case .failed(let m):
      Text(m)
        .font(.footnote)
        .foregroundStyle(W.read)
        .multilineTextAlignment(.center)
        .lineLimit(4)
        .minimumScaleFactor(0.8)
    case .ended(let why):
      Text(why ?? " ").font(.footnote).foregroundStyle(W.ink2).multilineTextAlignment(.center).lineLimit(3).minimumScaleFactor(0.8)
    default:
      // What Jeff says, small: the latest words in one line. Never instead of his voice.
      let words = call.line.trimmingCharacters(in: .whitespaces)
      let hint = call.muted ? "Stumm" : call.phase == .speaking && words.isEmpty ? "Antippen unterbricht Jeff" : nil
      Text(hint ?? words)
        .font(.footnote)
        .foregroundStyle(call.muted ? W.need : W.ink2)
        .lineLimit(1)
        .minimumScaleFactor(hint == nil ? 1 : 0.8)
        .truncationMode(hint == nil ? .head : .tail)
    }
  }

  @ViewBuilder private var controls: some View {
    if call.phase.live {
      HStack(spacing: W.s2) {
        Button { call.toggleMute() } label: {
          Image(systemName: call.muted ? "mic.slash.fill" : "mic.fill")
        }
        .buttonStyle(CallButton(fill: call.muted ? .white : W.chip, ink: call.muted ? .black : .white, height: compact ? 42 : 48))
        .accessibilityLabel(call.muted ? "Stumm aus" : "Stumm")
        Button { call.hangUp() } label: {
          Image(systemName: "phone.down.fill")
        }
        .buttonStyle(CallButton(fill: W.hangUp, ink: .white, height: compact ? 42 : 48))
        .accessibilityLabel("Auflegen")
      }
    } else {
      // Closing is the back arrow up top; one button keeps the message whole.
      Button(isFailed ? "Erneut versuchen" : "Neues Gespräch") { Task { await call.start() } }
        .buttonStyle(WatchButton(primary: true))
    }
  }

  private var isFailed: Bool { if case .failed = call.phase { true } else { false } }
}

/// Stumm / Auflegen: two big capsules side by side, icon only (labels for VoiceOver).
struct CallButton: ButtonStyle {
  let fill: Color
  let ink: Color
  var height: CGFloat = 48
  func makeBody(configuration c: Configuration) -> some View {
    c.label
      .font(.title3.weight(.semibold))
      .frame(maxWidth: .infinity, minHeight: height)
      .foregroundStyle(ink)
      .background(fill, in: Capsule())
      .opacity(c.isPressed ? 0.75 : 1)
      .scaleEffect(c.isPressed ? 0.96 : 1)
      .animation(.easeOut(duration: 0.12), value: c.isPressed)
      .contentShape(Capsule())
  }
}
