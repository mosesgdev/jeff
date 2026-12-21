// Mirrors a GPT Live call into a Live Activity (Shared/LiveCallActivity.swift, drawn by JeffLiveActivity/): starts
// when a call begins, follows its state, ends when it is hung up, ends or fails. Local updates only, no push.
// A change of state goes out at once; the voice level at most once a second (iOS throttles faster updates anyway).
import ActivityKit
import Foundation

enum LiveCallState {
  /// The call → what the island shows; nil when no call is running (none yet, ended, failed).
  static func of(phase: GPTLive.Phase?, speaking: Bool, muted: Bool, micAudio: Double, voiceAudio: Double, spin: Int) -> LiveCallAttributes.ContentState? {
    let mode: LiveCallAttributes.ContentState.Mode
    switch phase {
    case nil, .ended, .error: return nil
    case .connecting: mode = .connecting
    case .asking: mode = speaking ? .speaking : .thinking
    case .listening: mode = speaking ? .speaking : muted ? .muted : .listening
    }
    let audio = mode == .speaking ? voiceAudio : mode == .listening ? micAudio : 0
    let level = step(VoiceGlowLevel.from(audio))
    return .init(mode: mode, level: level, spin: level > 0 ? spin : 0)
  }

  /// The glow's level 0…1 → three steps.
  static func step(_ glow: Double) -> Int { glow < 0.15 ? 0 : glow < 0.55 ? 1 : 2 }

  /// Whether `next` should go out now: a new mode at once, a new level or spin after `gap` seconds.
  static func due(_ next: LiveCallAttributes.ContentState, after last: LiveCallAttributes.ContentState?, since: TimeInterval, gap: TimeInterval = 1) -> Bool {
    guard let last else { return true }
    if next.mode != last.mode { return true }
    return next != last && since >= gap
  }
}

@MainActor final class LiveActivityController {
  /// The running activity's id. Activity isn't Sendable, so the calls look it up off the main actor by id.
  private var activity: String?
  private var sent: LiveCallAttributes.ContentState?
  private var sentAt = Date.distantPast
  private var spin = 0
  private var loop: Task<Void, Never>?

  /// Wires the island's buttons to the call and follows it. Activities left over from a crash are closed first.
  func attach(_ live: GPTLive) {
    LiveCallControl.toggleMute = { [weak live] in live?.muted.toggle() }
    LiveCallControl.hangUp = { [weak live] in live?.stop() }
    guard loop == nil else { return }
    loop = Task { [weak self, weak live] in
      await Self.endAll()
      while !Task.isCancelled {
        guard let self, let live else { return }
        await self.tick(live)
        try? await Task.sleep(for: .milliseconds(250))
      }
    }
  }

  private func tick(_ live: GPTLive) async {
    let raw = LiveCallState.of(phase: live.phase, speaking: live.speaking, muted: live.muted,
                               micAudio: live.micAudio, voiceAudio: live.voiceAudio, spin: spin + 1)
    guard let next = raw else { return await end() }
    let since = Date.now.timeIntervalSince(sentAt)
    guard activity == nil || LiveCallState.due(next, after: sent, since: since) else { return }
    if next.spin != 0 { spin += 1 }
    sent = next; sentAt = .now
    let content = ActivityContent(state: next, staleDate: nil)
    if let activity {
      await Self.update(activity, content)
    } else {
      guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
      activity = (try? Activity.request(attributes: LiveCallAttributes(start: .now), content: content, pushType: nil))?.id
    }
  }

  private func end() async {
    guard let id = activity else { return }
    activity = nil; sent = nil; spin = 0
    await Self.end(id)
  }

  private nonisolated static func endAll() async {
    for a in Activity<LiveCallAttributes>.activities { await a.end(nil, dismissalPolicy: .immediate) }
  }
  private nonisolated static func find(_ id: String) -> Activity<LiveCallAttributes>? {
    Activity<LiveCallAttributes>.activities.first { $0.id == id }
  }
  private nonisolated static func update(_ id: String, _ c: ActivityContent<LiveCallAttributes.ContentState>) async {
    await find(id)?.update(c)
  }
  private nonisolated static func end(_ id: String) async {
    await find(id)?.end(nil, dismissalPolicy: .immediate)
  }
}
