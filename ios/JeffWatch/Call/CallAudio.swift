// The watch's sound for a call: microphone in, Jeff's voice out, through one AVAudioEngine.
// - Half duplex, no voice processing: while Jeff's voice plays (and `echoTail` after it) the mic sends only silence,
//   so Jeff never hears himself. The watch's voice processing is left off on purpose: on the first real watch the
//   call stayed silent and the app crashed (22 Dec, build 74/75), and voice processing stops and reconfigures the
//   engine on its own on real hardware, and, without it, the voice-chat mode only lowers the speaker's level. An
//   audible Jeff and a stable app come before talking over him: to stop him, Alex taps him (`interrupt`), and the
//   server drops the rest of his turn (`cut`).
// - In: the input node's own format (no fixed format at the tap: a route change cannot mismatch it), converted to
//   16 kHz mono and cut into 100 ms ADPCM frames (CallWire.swift).
// - Out: a player node fed with Jeff's 100 ms frames as they arrive, a short lead of silence when it starts again so
//   uneven delivery (WatchConnectivity comes in bursts) does not stutter, at most `maxQueued` frames waiting.
//
// Threads: every engine and player call runs on the serial queue `q` (never on the mic's tap thread, never two at
// once, never `play()` while the engine is stopped: AVAudioEngine throws Objective-C exceptions for that, which
// crash the app). The tap thread and the player's callbacks only touch the counters and buffers behind `lock`.
// A configuration change (route, headphones) that stopped the engine starts it again on `q`.
@preconcurrency import AVFoundation
import Foundation

final class CallAudio: @unchecked Sendable {
  static let shared = CallAudio()

  static let maxQueued = 10
  /// Silence ahead of Jeff's first frame after a pause (one buffer), in 100 ms.
  static let lead = 2
  /// Below this a mic frame is a pause: only a silence marker goes out. Speech keeps full frames for `hangover`
  /// frames after it, so word ends and soft syllables are never cut.
  static let speechLevel: Float = 0.006
  static let hangover = 4
  /// After Jeff's last sound the mic stays closed this long: the speaker's tail must not reach GPT Live as Alex.
  static let echoTail: TimeInterval = 0.3
  /// After a tap on Jeff his voice waits until the server names where it is new again (`cutAt`): older frames are
  /// dropped, newer ones play. At most this long, and at most `maxQueued` frames wait.
  static let cutMax: TimeInterval = 8
  /// A stopped engine is started again at most this often (no loop of restarts).
  static let reviveGap: TimeInterval = 1

  struct Handlers: Sendable {
    /// A mic frame ready to go (ADPCM payload).
    var frame: (@Sendable (Data) -> Void)?
    /// Mic level (0 while Jeff speaks), Jeff's level, whether his voice is playing; about ten times a second.
    var level: (@Sendable (_ mic: Float, _ voice: Float, _ playing: Bool) -> Void)?
    /// The sound broke and could not be brought back: words for Alex.
    var trouble: (@Sendable (String) -> Void)?
  }

  /// What happened to the frames (for the report and the "Jeff is silent" check).
  struct Counts: Sendable, Equatable {
    /// Jeff's frames from the iPhone, those played to the end, those of them with sound.
    var got = 0, played = 0, heard = 0
    /// Dropped: the queue was full, the engine was stopped, after a tap on Jeff.
    var full = 0, stopped = 0, cut = 0
    /// Mic frames sent; configuration changes; restarts of the engine; taps on Jeff.
    var sent = 0, changes = 0, restarts = 0, cuts = 0
    /// Frames that could have played (not dropped after a tap).
    var kept: Int { got - cut }

    var dict: [String: Int] {
      ["voiceGot": got, "voicePlayed": played, "voiceHeard": heard, "dropFull": full, "dropStopped": stopped, "dropCut": cut,
       "micSent": sent, "configChanges": changes, "restarts": restarts, "cuts": cuts]
    }
  }

  /// Without the mic (tests): no audio session, only the player.
  init(mic: Bool = true) { self.mic = mic }
  private let mic: Bool
  // The main actor waits on it (start, stop, check): as urgent as the main thread, no priority inversion.
  private let q = DispatchQueue(label: "dev.mosesgdev.jeff.call-audio", qos: .userInteractive)
  private let lock = NSLock()

  // On `q` only.
  private var engine: AVAudioEngine?
  private var player: AVAudioPlayerNode?
  private var observer: NSObjectProtocol?
  private var revivedAt = Date.distantPast

  // Behind `lock`.
  private var handlers = Handlers()
  private var converter: AVAudioConverter?
  private var pending: [Int16] = []
  private var seq: UInt16 = 0
  private var coder = ADPCM.Coder()
  private var queued = 0
  /// Counts flushes: a stopped buffer's late completion must not count against the ones scheduled after it.
  private var gen = 0
  private var sending = false
  private var muted = false
  private var speechLeft = 0
  private var voiceLevel: Float = 0
  private var micOpenAt = Date.distantPast
  private var cut: (since: Date, from: UInt16?)?
  /// Frames that came after a tap, before the server's `cutAt`.
  private var held: [(seq: UInt16, pcm: [Int16], sound: Bool)] = []
  /// Between start and stop: frames count only then.
  private var live = false
  private var counts = Counts()

  private static let out = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: CallFrame.rate, channels: 1, interleaved: false)!
  private static let wire = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: CallFrame.rate, channels: 1, interleaved: false)!

  private func locked<T>(_ f: () -> T) -> T {
    lock.lock(); defer { lock.unlock() }
    return f()
  }

  // MARK: start, stop, health (from the main actor)

  /// Opens the audio session and starts the engine for a new call. Throws with words for Alex.
  func start(_ h: Handlers) throws {
    try q.sync { try open(h) }
  }

  func stop() { q.sync { shut() } }

  /// Whether the engine runs; a stopped one is started again (at most every `reviveGap`). From the call's ticker.
  func check() -> Bool {
    q.sync {
      guard let e = engine, let p = player else { return false }
      if e.isRunning { return true }
      return revive(e, p, "check")
    }
  }

  var stats: Counts { locked { counts } }
  var running: Bool { q.sync { engine?.isRunning ?? false } }

  /// Frames go out only once the server listens, and never while muted.
  func setSending(_ on: Bool) { locked { sending = on } }
  func setMuted(_ on: Bool) { locked { muted = on } }

  // MARK: on q

  private func open(_ h: Handlers) throws {
    shut()
    locked {
      handlers = h
      pending = []; queued = 0; gen += 1; seq = 0; coder = ADPCM.Coder(); speechLeft = 0; voiceLevel = 0
      micOpenAt = .distantPast; cut = nil; held = []; counts = Counts(); sending = false; muted = false; converter = nil
    }
    if mic {
      let s = AVAudioSession.sharedInstance()
      do {
        try s.setCategory(.playAndRecord, mode: .default, options: [.allowBluetoothHFP])
        try s.setActive(true)
      } catch {
        CallDiag.mark("session failed: \((error as NSError).code)")
        throw CallAudioError("Der Ton der Uhr ließ sich nicht öffnen.")
      }
      // Where the voice goes (speaker, headphones) is in the report.
      noteRoute(s)
    }
    let e = AVAudioEngine()
    let p = AVAudioPlayerNode()
    e.attach(p)
    e.connect(p, to: e.mainMixerNode, format: Self.out)
    if mic { try tap(e) }
    e.prepare()
    do { try e.start() } catch {
      CallDiag.mark("engine start failed: \((error as NSError).code)")
      if mic { e.inputNode.removeTap(onBus: 0) }
      throw CallAudioError(mic ? "Das Mikrofon der Uhr ließ sich nicht starten." : "Der Ton der Uhr ließ sich nicht starten.")
    }
    p.play()
    engine = e; player = p
    locked { live = true }
    CallDiag.fact("duplex", "half (no voice processing)")
    CallDiag.fact("outRate", "\(Int(e.outputNode.outputFormat(forBus: 0).sampleRate))")
    CallDiag.mark("engine running")
    observer = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: e, queue: nil) { @Sendable [weak self] _ in
      guard let self else { return }
      self.q.async { self.changed(e) }
    }
  }

  private func shut() {
    if let o = observer { NotificationCenter.default.removeObserver(o) }
    observer = nil
    let e = engine, p = player
    engine = nil; player = nil
    locked {
      handlers = Handlers(); converter = nil; sending = false; queued = 0; pending = []; gen += 1; cut = nil; held = []; voiceLevel = 0
      live = false
    }
    guard let e else { return }
    p?.stop()
    if mic { e.inputNode.removeTap(onBus: 0) }
    e.stop()
    if mic { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
    CallDiag.mark("engine stopped")
  }

  /// The mic's tap in the input's own format (nil: whatever the hardware delivers now). No mic (0 Hz): an error.
  private func tap(_ e: AVAudioEngine) throws {
    let input = e.inputNode
    let fmt = input.outputFormat(forBus: 0)
    CallDiag.fact("micRate", "\(Int(fmt.sampleRate))/\(fmt.channelCount)ch")
    guard fmt.sampleRate > 0, fmt.channelCount > 0 else {
      CallDiag.mark("no mic format")
      throw CallAudioError("Das Mikrofon der Uhr ist nicht verfügbar.")
    }
    input.removeTap(onBus: 0)
    input.installTap(onBus: 0, bufferSize: 1600, format: nil) { @Sendable [weak self] buf, _ in self?.captured(buf) }
  }

  /// A configuration change: posted for many reasons; only a stopped engine needs anything.
  private func changed(_ e: AVAudioEngine) {
    guard e === engine, let p = player else { return }
    locked { counts.changes += 1 }
    CallDiag.mark("config change, engine \(e.isRunning ? "running" : "stopped")")
    if mic { noteRoute(AVAudioSession.sharedInstance()) }
    if !e.isRunning { _ = revive(e, p, "config change") }
  }

  /// Starts a stopped engine again: tap anew (the format may have changed with the route), start, play.
  private func revive(_ e: AVAudioEngine, _ p: AVAudioPlayerNode, _ why: String) -> Bool {
    guard Date().timeIntervalSince(revivedAt) >= Self.reviveGap else { return false }
    revivedAt = Date()
    locked { counts.restarts += 1; queued = 0; gen += 1; voiceLevel = 0; converter = nil; pending = [] }
    p.stop()
    do {
      if mic { try tap(e) }
      e.prepare()
      try e.start()
    } catch {
      CallDiag.mark("restart failed (\(why)): \((error as NSError).code)")
      locked { handlers }.trouble?("Der Ton der Uhr ist ausgefallen und ließ sich nicht wieder starten.")
      return false
    }
    p.play()
    CallDiag.mark("restarted (\(why))")
    return true
  }

  private func noteRoute(_ s: AVAudioSession) {
    let r = s.currentRoute
    CallDiag.fact("routeIn", r.inputs.map(\.portType.rawValue).joined(separator: "+"))
    CallDiag.fact("routeOut", r.outputs.map(\.portType.rawValue).joined(separator: "+"))
    CallDiag.fact("sessionRate", "\(Int(s.sampleRate))")
    CallDiag.fact("outVolume", String(format: "%.2f", s.outputVolume))
  }

  // MARK: in (the tap's thread)

  private func captured(_ buf: AVAudioPCMBuffer) {
    #if DEBUG
    if injecting { return }
    #endif
    guard buf.frameLength > 0, buf.format.sampleRate > 0 else { return }
    let conv: AVAudioConverter? = locked {
      if let c = converter, c.inputFormat == buf.format { return c }
      converter = AVAudioConverter(from: buf.format, to: Self.wire)
      return converter
    }
    guard let conv else { return }
    let ratio = CallFrame.rate / buf.format.sampleRate
    guard let o = AVAudioPCMBuffer(pcmFormat: Self.wire, frameCapacity: AVAudioFrameCount(Double(buf.frameLength) * ratio) + 32) else { return }
    var used = false
    var err: NSError?
    conv.convert(to: o, error: &err) { _, status in
      if used { status.pointee = .noDataNow; return nil }
      used = true
      status.pointee = .haveData
      return buf
    }
    guard err == nil, let ch = o.int16ChannelData, o.frameLength > 0 else { return }
    feed(Array(UnsafeBufferPointer(start: ch[0], count: Int(o.frameLength))))
  }

  /// 16 kHz samples from the mic (or, in debug runs, from a file instead of it).
  func feed(_ samples: [Int16]) {
    var frames: [[Int16]] = []
    locked {
      pending.append(contentsOf: samples)
      while pending.count >= CallFrame.samples {
        frames.append(Array(pending.prefix(CallFrame.samples)))
        pending.removeFirst(CallFrame.samples)
      }
    }
    for f in frames { frameIn(f) }
  }

  #if DEBUG
  /// Debug runs feed a file instead of the mic: the mic's own frames are left out then.
  var injecting = false
  #endif

  private func frameIn(_ f: [Int16]) {
    let level = Self.rms(f)
    let now = Date()
    let (data, mic, voice, playing, h) = locked { () -> (Data?, Float, Float, Bool, Handlers) in
      let playing = queued > 0
      // Half duplex: while Jeff speaks (and just after) only silence goes out.
      let closed = playing || now < micOpenAt
      var data: Data?
      if sending && !muted {
        if closed { speechLeft = 0 } else if level > Self.speechLevel { speechLeft = Self.hangover } else if speechLeft > 0 { speechLeft -= 1 }
        data = speechLeft > 0 ? ADPCM.encode(seq: seq, f, &coder) : ADPCM.silence(seq: seq, coder)
        seq &+= 1
        counts.sent += 1
      }
      return (data, closed || muted ? 0 : min(1, level * 6), voiceLevel, playing, handlers)
    }
    if let data { h.frame?(data) }
    h.level?(mic, voice, playing)
  }

  static func rms(_ f: [Int16]) -> Float {
    guard !f.isEmpty else { return 0 }
    var s: Float = 0
    for v in f { let x = Float(v) / 32768; s += x * x }
    return (s / Float(f.count)).squareRoot()
  }

  // MARK: out

  /// One of Jeff's frames (any thread): scheduled on `q`.
  func play(_ payload: Data) {
    guard let (seq, pcm) = ADPCM.decode(payload), !pcm.isEmpty else { return }
    let sound = payload.count > 6
    guard locked({ () -> Bool in if live { counts.got += 1 }; return live }) else { return }
    q.async { self.schedule(seq, pcm, sound: sound) }
  }

  private func schedule(_ seq: UInt16, _ pcm: [Int16], sound: Bool) {
    guard let e = engine, let p = player else { return }
    let level = sound ? Self.rms(pcm) : 0
    let now = Date()
    // Dropped after a tap on Jeff (until the server names the seq where he is new), or when too much waits.
    let wanted: Bool = locked {
      if let c = cut {
        if now.timeIntervalSince(c.since) > Self.cutMax { cut = nil; held = [] }
        else if let from = c.from {
          if Int16(bitPattern: seq &- from) >= 0 { cut = nil } else { counts.cut += 1; return false }
        } else {
          // Not known yet whether it is the old turn or the next: it waits for `cutAt`.
          held.append((seq, pcm, sound))
          if held.count > Self.maxQueued { held.removeFirst(); counts.cut += 1 }
          return false
        }
      }
      return true
    }
    guard wanted else { return }
    // Never schedule into a stopped engine (and never `play()` on it): start it again first, or drop the frame.
    if !e.isRunning && !revive(e, p, "play") {
      locked { counts.stopped += 1 }
      return
    }
    let admit: (lead: Bool, gen: Int)? = locked {
      guard queued < Self.maxQueued else { counts.full += 1; return nil }
      return (queued == 0, gen)
    }
    guard let admit else { return }
    let g = admit.gen
    var bufs: [(AVAudioPCMBuffer, Bool)] = []
    if admit.lead, let gap = AVAudioPCMBuffer(pcmFormat: Self.out, frameCapacity: AVAudioFrameCount(CallFrame.samples * Self.lead)) {
      // Silence ahead of the first frame: room for the next ones to arrive late.
      gap.frameLength = gap.frameCapacity
      bufs.append((gap, false))
    }
    guard let b = AVAudioPCMBuffer(pcmFormat: Self.out, frameCapacity: AVAudioFrameCount(pcm.count)), let ch = b.floatChannelData else { return }
    b.frameLength = AVAudioFrameCount(pcm.count)
    for i in 0..<pcm.count { ch[0][i] = Float(pcm[i]) / 32768 }
    bufs.append((b, true))
    let current = locked { () -> Bool in
      guard g == gen else { return false }
      queued += bufs.count
      if sound { voiceLevel = min(1, level * 5) }
      return true
    }
    guard current else { return }
    for (buf, frame) in bufs {
      p.scheduleBuffer(buf, completionCallbackType: .dataPlayedBack) { @Sendable [weak self] _ in self?.played(g, frame: frame, sound: sound) }
    }
    if !p.isPlaying { p.play() }
  }

  private func played(_ g: Int, frame: Bool, sound: Bool) {
    locked {
      guard g == gen else { return }
      queued = max(0, queued - 1)
      if frame { counts.played += 1; if sound { counts.heard += 1 } }
      if queued == 0 {
        voiceLevel = 0
        micOpenAt = Date().addingTimeInterval(Self.echoTail)
      }
    }
  }

  /// Alex taps Jeff: silence now, what is queued is thrown away, and so is everything still on its way until the
  /// server names the seq where Jeff is new again (`cutFrom`).
  func interrupt() {
    q.async { [self] in
      locked {
        gen += 1; queued = 0; voiceLevel = 0; counts.cuts += 1
        cut = (Date(), nil)
        micOpenAt = Date()
      }
      guard let e = engine, let p = player else { return }
      p.stop()
      if e.isRunning { p.play() }
      CallDiag.mark("cut")
      #if DEBUG
      CallDebug.log.notice("interrupted: playback stopped, queue dropped")
      #endif
    }
  }

  #if DEBUG
  /// Tests: the engine stopped behind the call's back (as a route change or the system does), the engine itself, and
  /// a point after everything queued on `q` so far.
  func stopEngineBehindItsBack() { q.sync { engine?.stop() } }
  var engineForTests: AVAudioEngine? { q.sync { engine } }
  func settle() { q.sync {} }
  #endif

  /// The server's answer to a cut: frames from `seq` on are Jeff's next turn.
  func cutFrom(_ seq: UInt16) {
    let waiting: [(seq: UInt16, pcm: [Int16], sound: Bool)] = locked {
      guard cut != nil else { return [] }
      cut?.from = seq
      defer { held = [] }
      return held
    }
    guard !waiting.isEmpty else { return }
    q.async { for h in waiting.sorted(by: { Int16(bitPattern: $0.seq &- $1.seq) < 0 }) { self.schedule(h.seq, h.pcm, sound: h.sound) } }
  }
}

struct CallAudioError: LocalizedError {
  let message: String
  init(_ m: String) { message = m }
  var errorDescription: String? { message }
}
