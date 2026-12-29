// GPT Live on the phone, like web/src/lib/gptlive.ts: OpenAI's live voice model listens and speaks over
// WebRTC; whenever something needs knowing or doing it delegates, and we hand that to Jeff (his Hermes
// session, the same one as the Jeff chat) and give the voice his answer to say. The OpenAI key stays on
// mini1: the phone sends its offer to /api/voice/live and gets OpenAI's answer back (server/voice).
// While the camera is on (LiveCamera.swift) the voice sees it, and a delegation carries one still of it.
@preconcurrency import AVFoundation
import Foundation
import Observation
import UIKit
@preconcurrency import WebRTC

struct LiveLine: Identifiable, Hashable, Sendable {
  enum Who: Sendable { case du, jeff }
  let id: Int
  let who: Who
  var text: String
}

@MainActor @Observable
final class GPTLive {
  enum Phase: Equatable { case connecting, listening, asking, error, ended }

  /// nil = no call; the fullscreen view shows while a call (or its end) is on.
  private(set) var phase: Phase?
  private(set) var lines: [LiveLine] = []
  private(set) var error: String?
  var muted = false { didSet { mic?.isEnabled = !muted } }
  /// Levels 0…1 from WebRTC's stats (read-only): Alex's mic and Jeff's voice.
  private(set) var micLevel: Double = 0
  private(set) var voiceLevel: Double = 0
  /// The same two as WebRTC reports them (`audioLevel`, peak-based, unlifted), for the voice glow's own curve.
  private(set) var micAudio: Double = 0
  private(set) var voiceAudio: Double = 0
  /// Jeff's voice is audible right now.
  private(set) var speaking = false
  /// Alex's camera in the call: closed at the start of every one.
  let camera = LiveCamera()

  private var pc: RTCPeerConnection?
  private var dc: RTCDataChannel?
  private var mic: RTCAudioTrack?
  private var bridge: Bridge?
  /// The offer's video line, empty until the camera opens; `sees`: the answer and the model take it.
  private var video: RTCRtpTransceiver?
  private var sees = false
  private var told = 0
  private var away: [NSObjectProtocol] = []
  private var meter: Task<Void, Never>?
  private var closed = true
  /// Which call this is: one that was hung up while it still connected must not go on inside the next.
  private var run = 0
  /// A call is on or being set up; there is never a second one.
  var inCall: Bool { !closed || phase == .connecting || phase == .listening || phase == .asking }
  /// When Alex's words go to Jeff (Core/CallTurn.swift).
  private var turn = CallTurn()
  private var ask: Ask?
  typealias Ask = @MainActor (String, Upload?, Bool) async throws -> String
  private var n = 0
  private var lineId = 0
  /// The stills of the hand-offs so far: each goes out after the one before it.
  private var drawn: Task<Void, Never>?
  private var heardAt = Date.distantPast
  /// How the call's Unter-Sessions stand, for the voice (Core/CallStand.swift).
  private var stand: CallStand?
  private var source: StandSource?
  private var standNo = 0
  private var standAt = Date.distantPast
  /// When the line broke during a talk (ms), nil when Alex hung up: the next call may go on there.
  private(set) var brokeAt: Double?
  private static var ms: Double { Date.now.timeIntervalSince1970 * 1000 }

  private static let factory: RTCPeerConnectionFactory = {
    // Voice chat on the loudspeaker (or headset), echo cancellation by the voice-processing unit.
    let c = RTCAudioSessionConfiguration.webRTC()
    c.category = AVAudioSession.Category.playAndRecord.rawValue
    c.mode = AVAudioSession.Mode.voiceChat.rawValue
    c.categoryOptions = [.defaultToSpeaker, .allowBluetoothHFP]
    RTCAudioSessionConfiguration.setWebRTC(c)
    RTCInitializeSSL()
    return RTCPeerConnectionFactory()
  }()

  /// Starts a conversation. `ask` gets what Alex said since the last hand-off (one still while his camera
  /// is on, and whether his last sentence goes on) and returns Jeff's answer. `stand`: where the voice learns how its Unter-Sessions stand. While a call runs
  /// nothing happens: it goes on.
  func start(context: String? = nil, stand source: StandSource? = nil, ask: @escaping Ask) async {
    guard !inCall else { return }
    stop()
    closed = false
    run += 1
    brokeAt = nil
    self.source = source
    let me = run
    var gone: Bool { closed || run != me }
    AudioUse.shared.liveBegins()
    phase = .connecting; lines = []; error = nil; muted = false; speaking = false
    turn = CallTurn()
    self.ask = ask

    // A dictation still open: its words are kept, the audio session is free before WebRTC takes it.
    await Dictation.shared.release()
    if gone { return }
    let allowed = await AVAudioApplication.requestRecordPermission()
    if gone { return }
    guard allowed else {
      return fail("Kein Zugriff auf das Mikrofon. Erlaube es in den iOS-Einstellungen unter Jeff.")
    }

    let f = Self.factory
    let config = RTCConfiguration()
    config.sdpSemantics = .unifiedPlan
    let none = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
    let bridge = Bridge()
    guard let pc = f.peerConnection(with: config, constraints: none, delegate: bridge) else { return fail("WebRTC ließ sich nicht starten.") }
    self.pc = pc
    self.bridge = bridge
    let track = f.audioTrack(with: f.audioSource(with: none), trackId: "mic")
    pc.add(track, streamIds: ["mic"])
    mic = track
    // An empty video line: opens nothing, asks nothing; the camera only goes on it later.
    video = LiveVideo.line(pc)
    guard let dc = pc.dataChannel(forLabel: "oai-events", configuration: RTCDataChannelConfiguration()) else { return fail("WebRTC ließ sich nicht starten.") }
    dc.delegate = bridge
    self.dc = dc

    bridge.onMessage = { [weak self] data in if self?.run == me { self?.event(data) } }
    bridge.onConnection = { [weak self] st in
      guard let self, !self.closed, self.run == me, self.phase != .ended else { return }
      if st == .failed || st == .disconnected { self.fail("Die Verbindung zu GPT Live ist abgerissen.") }
    }

    do {
      let offer = try await pc.offerAsync(none)
      try await pc.setLocalAsync(offer)
      // Send the offer once its candidates are in (no trickle on this path), at most 2.5 s.
      await bridge.gathered(pc, timeout: 2.5)
      guard !gone, let sdp = pc.localDescription?.sdp else { return }
      struct R: Decodable { let sdp: String; let video: Bool? }
      let data = try await API.post("/api/voice/live", ["sdp": sdp, "context": context ?? "Jeff auf dem \(Device.kind)"])
      let r = try JSONDecoder().decode(R.self, from: data)
      if gone { return }
      sees = r.video == true && LiveCamera.takesVideo(r.sdp)
      try await pc.setRemoteAsync(RTCSessionDescription(type: .answer, sdp: r.sdp))
    } catch {
      return gone ? () : fail(error.localizedDescription)
    }
    if gone { return }
    meter = Task { [weak self] in
      while !Task.isCancelled {
        await self?.measure()
        try? await Task.sleep(for: .milliseconds(90))
      }
    }
  }

  /// Hangs up (or closes the ended view). `broke`: the line did, the call may go on; otherwise the server hears that it is
  /// over and sorts its session if it is not yet (server/sessions/index.ts callEnded).
  func stop(broke: Bool = false) {
    let wasOpen = !closed
    if wasOpen, !broke, let id = source?.session() {
      Task { try? await API.post("/api/voice/ended", ["session": id]) }
    }
    if wasOpen, let out = turn.close(Self.ms) { act(out) }
    ask = nil
    closed = true
    if wasOpen { AudioUse.shared.liveEnds() }
    meter?.cancel(); meter = nil
    camera.end()
    away.forEach(NotificationCenter.default.removeObserver)
    away = []; video = nil; sees = false
    if wasOpen, let dc, dc.readyState == .open { send(["type": "session.close", "event_id": "close"]) }
    mic?.isEnabled = false
    let pc = self.pc
    if let pc { DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { pc.close() } }
    self.pc = nil; dc = nil; mic = nil; bridge = nil
    micLevel = 0; voiceLevel = 0; micAudio = 0; voiceAudio = 0; speaking = false
    stand = nil; source = nil
    phase = nil
  }

  #if DEBUG
  /// Debug builds only, screenshot switch `JeffLiveDemo <state>` (listen-high, listen-low, speak, think, connect,
  /// mute, error, cam, cam-off, cam-denied, cam-error): the fullscreen call with a made-up, steady level (glow level 0.25 / 0.9 / 0.6, as the reference
  /// shots of the original) and transcript, no network and no microphone.
  func demo(_ state: String) {
    closed = true
    lines = [LiveLine(id: 1, who: .du, text: "Was steht heute noch an?"),
             LiveLine(id: 2, who: .jeff, text: "Zwei Termine am Nachmittag und drei Mails, die auf dich warten.")]
    muted = state == "mute"
    error = state == "error" ? "Die Verbindung zu GPT Live ist abgerissen." : nil
    phase = switch state { case "error": .error; case "think": .asking; case "connect": .connecting; default: .listening }
    speaking = state == "speak"
    let glow = state == "listen-high" ? 0.9 : state == "listen-low" ? 0.25 : state == "speak" ? 0.6 : 0
    let audio = glow / VoiceGlowLevel.gain
    micAudio = state.hasPrefix("listen") ? audio : 0
    voiceAudio = state == "speak" ? audio : 0
    micLevel = micAudio > 0 ? 0.5 : 0
    voiceLevel = voiceAudio > 0 ? 0.5 : 0
    switch state {
    case "cam": camera.demo(.on)
    case "cam-denied": camera.demo(.off, note: .init(text: "Kein Zugriff auf die Kamera.", settings: true))
    case "cam-error": camera.demo(.off, note: .init(text: LiveCamera.failed))
    case "cam-off": camera.demo(.off)
    default: break
    }
  }
  #endif

  private func fail(_ msg: String) {
    // Not even connected again: the next try still goes on there.
    let at = stand != nil ? Self.ms : source?.since
    stop(broke: true)
    brokeAt = at
    error = msg
    phase = .error
  }

  private func send(_ o: [String: Any]) {
    guard let dc, let d = try? JSONSerialization.data(withJSONObject: o) else { return }
    dc.sendData(RTCDataBuffer(data: d, isBinary: false))
  }

  /// A line of the transcript grows while one side keeps talking.
  private func say(_ who: LiveLine.Who, _ delta: String) {
    if let last = lines.last, last.who == who { lines[lines.count - 1].text += delta }
    else { lineId += 1; lines.append(LiveLine(id: lineId, who: who, text: String(delta.drop { $0.isWhitespace }))) }
    if lines.count > 30 { lines.removeFirst(lines.count - 30) }
  }

  /// What `turn` decided: Alex's words go to Jeff, his answer to the voice.
  private func act(_ out: CallTurn.Out) {
    switch out {
    case .same(let id, let working):
      n += 1
      send(["type": working ? "session.thinking.append" : "session.commentary.append", "event_id": "stand_same_\(n)", "delegation_id": id, "content": working ? CallTurn.working : CallTurn.again])
      stand?.answered("", Self.ms)
      if !turn.busy, phase == .asking { phase = .listening }
    case .go(let h):
      guard let ask else { return }
      if h.id == nil { stand?.asked(Self.ms); phase = .asking }
      let me = run
      // In the order he spoke: an addition never overtakes an order whose picture is not taken yet.
      let shot = Task { await camera.still() }
      let before = drawn
      drawn = Task { _ = await before?.value; _ = await shot.value }
      Task {
        await before?.value
        let answer: String
        do { answer = try await ask(h.text, await shot.value, h.more) } catch { answer = "Das hat nicht geklappt: \(error.localizedDescription)" }
        guard !closed, run == me else { return }
        n += 1
        let say = turn.answered(h.key, answer, Self.ms)
        // At most ~500 tokens go back; the voice summarises anyway. An answer it has got already is not said again.
        send(["type": say ? "session.commentary.append" : "session.thinking.append", "event_id": "jeff_\(n)", "delegation_id": h.id.map { $0 as Any } ?? NSNull(), "content": say ? String(answer.prefix(1800)) : CallTurn.sameAnswer])
        stand?.answered(answer, Self.ms)
        if phase == .asking, !turn.busy { phase = .listening }
      }
    }
  }

  private func event(_ data: Data) {
    guard !closed, let e = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let type = e["type"] as? String else { return }
    switch type {
    case "session.started":
      phase = .listening
      readyCamera()
      if let source, stand == nil {
        stand = CallStand(since: source.since)
        lookAtStand()
      }
    case "session.input_transcript.delta":
      let d = e["delta"] as? String ?? ""
      turn.heard(d, Self.ms)
      stand?.heard(d, Self.ms)
      say(.du, d)
    case "session.output_transcript.delta":
      let d = e["delta"] as? String ?? ""
      turn.spoke(Self.ms)
      stand?.spoke(d, Self.ms)
      say(.jeff, d)
    case "session.delegation.created":
      let id = (e["delegation"] as? [String: Any])?["id"] as? String ?? e["delegation_id"] as? String ?? ""
      // Alex may not have finished: the words go when he has (`turn`, `act`).
      phase = .asking
      if turn.delegated(id, Self.ms) { stand?.asked(Self.ms) }
    case "session.closed":
      // Its time was up or the line broke: Alex did not hang up.
      let broke = ["expired", "connection_lost"].contains(e["reason"] as? String ?? "")
      stop(broke: broke)
      if broke { brokeAt = Self.ms }
      phase = .ended
    case "error":
      // The voice did not take the word about the camera or the Unter-Sessions: no reason to end the call.
      let mine = (e["error"] as? [String: Any])?["client_event_id"] as? String ?? e["client_event_id"] as? String ?? ""
      if mine.hasPrefix("camera_") || mine.hasPrefix("stand_") { return }
      fail(((e["error"] as? [String: Any])?["message"] as? String) ?? "GPT Live hat einen Fehler gemeldet.")
    default:
      break
    }
  }

  /// The Unter-Sessions as the server's list has them now; the voice hears only what changed.
  private func lookAtStand() {
    guard var s = stand, let source, let dc, dc.readyState == .open else { return }
    standAt = .now
    let out = s.tick(now: Self.ms, sessions: source.sessions(), call: source.session(), online: source.online(), mic: micAudio > 0.02, voice: voiceAudio > 0.01)
    stand = s
    for o in out {
      standNo += 1
      let (type, text) = switch o { case .know(let t): ("session.thinking.append", t); case .say(let t): ("session.commentary.append", t) }
      send(["type": type, "event_id": "stand_\(standNo)", "delegation_id": NSNull(), "content": text])
    }
  }

  /// The camera button may show; in the background the camera goes off, the sound goes on.
  private func readyCamera() {
    guard sees, let video, camera.state == .none else { return }
    let eye = DeviceCamera(sender: video.sender, factory: Self.factory)
    camera.ready(eye) { [weak self] on in
      guard let self, !self.closed, self.dc?.readyState == .open else { return }
      self.told += 1
      self.send(["type": "session.instructions.append", "event_id": "camera_\(self.told)", "delegation_id": NSNull(), "content": on ? LiveCamera.sharing : LiveCamera.stopped])
    }
    // Also when iOS takes the camera away (another app, too hot): never "on" without a picture.
    let ends: [(Notification.Name, Any?)] = [(UIApplication.didEnterBackgroundNotification, nil), (AVCaptureSession.wasInterruptedNotification, eye.session), (AVCaptureSession.runtimeErrorNotification, eye.session)]
    away = ends.map { name, of in
      NotificationCenter.default.addObserver(forName: name, object: of, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated { self?.camera.stop() }
      }
    }
  }

  /// Audio levels from WebRTC's stats: media-source (the mic) and inbound-rtp (Jeff's voice).
  private func measure() async {
    guard let pc, !closed else { return }
    let (m, v) = await pc.levels()
    guard !closed else { return }
    // Speech sits low on this scale; lift it so normal talking fills the bars.
    let lift = { (x: Double) in min(1, max(0, pow(x, 0.5) * 1.5 - 0.05)) }
    micAudio = muted ? 0 : m
    voiceAudio = v
    micLevel = muted ? 0 : lift(m)
    voiceLevel = lift(v)
    if voiceLevel > 0.08 { heardAt = .now; speaking = true }
    else if speaking, Date.now.timeIntervalSince(heardAt) > 0.45 { speaking = false }
    if let out = turn.tick(Self.ms, mic: micAudio > 0.02) { act(out) }
    if stand != nil, Date.now.timeIntervalSince(standAt) >= 0.25 { lookAtStand() }
  }
}

/// WebRTC calls its delegates on its own threads; this hands everything to the main actor.
private final class Bridge: NSObject, RTCPeerConnectionDelegate, RTCDataChannelDelegate, @unchecked Sendable {
  var onMessage: (@MainActor (Data) -> Void)?
  var onConnection: (@MainActor (RTCPeerConnectionState) -> Void)?
  private var gatherWaiters: [CheckedContinuation<Void, Never>] = []
  private let lock = NSLock()

  func gathered(_ pc: RTCPeerConnection, timeout: Double) async {
    if pc.iceGatheringState == .complete { return }
    await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
      lock.lock(); gatherWaiters.append(c); lock.unlock()
      DispatchQueue.global().asyncAfter(deadline: .now() + timeout) { [weak self] in self?.releaseGather() }
      if pc.iceGatheringState == .complete { releaseGather() }
    }
  }
  private func releaseGather() {
    lock.lock(); let w = gatherWaiters; gatherWaiters = []; lock.unlock()
    w.forEach { $0.resume() }
  }

  func dataChannel(_ dataChannel: RTCDataChannel, didReceiveMessageWith buffer: RTCDataBuffer) {
    let d = buffer.data
    Task { @MainActor in self.onMessage?(d) }
  }
  func dataChannelDidChangeState(_ dataChannel: RTCDataChannel) {}
  func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState) {
    if newState == .complete { releaseGather() }
  }
  func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCPeerConnectionState) {
    Task { @MainActor in self.onConnection?(newState) }
  }
  func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}
  func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
  func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
  func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {}
  func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState) {}
  func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {}
  func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
  func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {}
}

private struct WebRTCError: LocalizedError {
  let message: String
  var errorDescription: String? { message }
}

extension RTCPeerConnection {
  fileprivate func offerAsync(_ c: RTCMediaConstraints) async throws -> RTCSessionDescription {
    try await withCheckedThrowingContinuation { cont in
      offer(for: c) { sdp, err in
        if let sdp { cont.resume(returning: sdp) } else { cont.resume(throwing: err ?? WebRTCError(message: "Kein Angebot erzeugt.")) }
      }
    }
  }
  fileprivate func setLocalAsync(_ d: RTCSessionDescription) async throws {
    try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
      setLocalDescription(d) { err in if let err { cont.resume(throwing: err) } else { cont.resume() } }
    }
  }
  fileprivate func setRemoteAsync(_ d: RTCSessionDescription) async throws {
    try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
      setRemoteDescription(d) { err in if let err { cont.resume(throwing: err) } else { cont.resume() } }
    }
  }
  /// (mic, voice) audio levels 0…1.
  fileprivate func levels() async -> (Double, Double) {
    await withCheckedContinuation { cont in
      statistics { report in
        var mic = 0.0, voice = 0.0
        for s in report.statistics.values {
          guard (s.values["kind"] as? String) == "audio", let l = (s.values["audioLevel"] as? NSNumber)?.doubleValue else { continue }
          if s.type == "media-source" { mic = l } else if s.type == "inbound-rtp" { voice = l }
        }
        cont.resume(returning: (mic, voice))
      }
    }
  }
}
