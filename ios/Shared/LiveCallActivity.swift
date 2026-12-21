// GPT Live in the Dynamic Island and on the lock screen: what the app (Core/LiveActivityController.swift) and the
// widget extension (JeffLiveActivity/) share. Compiled into both targets. The intents' perform() always runs in the
// app's process (LiveActivityIntent), where LiveCallControl reaches GPTLive; the widget only shows the buttons.
import ActivityKit
import AppIntents
import Foundation

struct LiveCallAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable, Sendable {
    enum Mode: String, Codable, Hashable, Sendable { case connecting, listening, speaking, thinking, muted }
    var mode: Mode
    /// The voice in three steps (0 quiet, 1 talking, 2 loud), like the app's glow but coarse: iOS draws a
    /// Live Activity from snapshots, there is no frame loop.
    var level: Int
    /// Turns the glow's colours a little with every voice update, the island's stand-in for the hue drift.
    var spin: Int

    var muted: Bool { mode == .muted }
    var label: String {
      switch mode {
      case .connecting: "verbindet"
      case .listening: "hört zu"
      case .speaking: "spricht"
      case .thinking: "denkt nach"
      case .muted: "stumm"
      }
    }
  }

  /// When the call began; the widget counts the time itself (Text(timerInterval:)), no updates needed for it.
  var start: Date
}

/// The app wires these to GPTLive at launch.
@MainActor enum LiveCallControl {
  static var toggleMute: (() -> Void)?
  static var hangUp: (() -> Void)?
}

struct LiveCallMuteIntent: LiveActivityIntent {
  static let title: LocalizedStringResource = "Stumm"
  static let isDiscoverable = false
  init() {}
  func perform() async throws -> some IntentResult {
    await MainActor.run { LiveCallControl.toggleMute?() }
    return .result()
  }
}

struct LiveCallHangUpIntent: LiveActivityIntent {
  static let title: LocalizedStringResource = "Auflegen"
  static let isDiscoverable = false
  init() {}
  func perform() async throws -> some IntentResult {
    await MainActor.run { LiveCallControl.hangUp?() }
    return .result()
  }
}
