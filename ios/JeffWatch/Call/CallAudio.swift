// The watch's sound for a call: microphone in, Jeff's voice out, through one AVAudioEngine.
// - In: the input node with the system's voice processing (echo cancellation: Jeff's voice from the watch speaker
//   must not count as Alex speaking), converted to 16 kHz mono and cut into 100 ms ADPCM frames (CallWire.swift).
//   Without voice processing (it can fail on some routes) the call runs half duplex: while Jeff speaks nothing goes
//   out, so he can never hear himself.
// - Out: a player node fed with Jeff's 100 ms frames as they arrive, a short lead of silence when it starts again so
//   uneven delivery (WatchConnectivity comes in bursts) does not stutter, and at most `maxQueued` frames waiting (beyond that, late frames are dropped:
//   the conversation stays live rather than falling behind).
// - Interrupting: Alex speaking clearly while Jeff talks (two frames over `bargeLevel` after echo cancellation)
//   stops the playback at once and throws away what is queued and what is still on its way (`dropFor`). The voice
//   model hears him too and stops on its side.
//
// Everything here runs on the audio thread or WatchConnectivity's queue, never the main actor (a @MainActor
// closure called from those threads traps). Shared state is behind `lock`.
@preconcurrency import AVFoundation
import Foundation

final class CallAudio: @unchecked Sendable {
  static let shared = CallAudio()

  static let maxQueued = 10
  /// Silence ahead of Jeff's first frame after a pause (one buffer), in 100 ms.
  static let lead = 2
  static let bargeLevel: Float = 0.04
  /// Below this (after echo cancellation) a frame is a pause: only a silence marker goes out. Speech keeps full
  /// frames for `hangover` frames after it, so word ends and soft syllables are never cut.
  static let speechLevel: Float = 0.006
  static let hangover = 4
  static let dropFor: TimeInterval = 0.8

  /// A frame ready to go (ADPCM payload).
  var onFrame: (@Sendable (Data) -> Void)?
  /// Mic level (after echo cancellation) and Jeff's level, 0…1, about ten times a second.
  var onLevel: (@Sendable (_ mic: Float, _ voice: Float, _ playing: Bool) -> Void)?

  private let lock = NSLock()
  private var engine: AVAudioEngine?
  private var player: AVAudioPlayerNode?
  private var converter: AVAudioConverter?
  private var pending: [Int16] = []
  private var seq: UInt16 = 0
  private var coder = ADPCM.Coder()
  private var queued = 0
  /// Counts flushes: a stopped buffer's late completion must not count against the ones scheduled after it.
  private var gen = 0
  private var sending = false
  private var muted = false
  private var dropUntil = Date.distantPast
  private var loud = 0
  private var speechLeft = 0
  private var voiceLevel: Float = 0
  private(set) var fullDuplex = false

  private static let out = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: CallFrame.rate, channels: 1, interleaved: false)!
  private static let wire = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: CallFrame.rate, channels: 1, interleaved: false)!

  private func locked<T>(_ f: () -> T) -> T {
    lock.lock(); defer { lock.unlock() }
    return f()
  }

  /// Opens the audio session and starts the engine for a new call. Throws with words for Alex.
  func start() throws {
    stop()
    let s = AVAudioSession.sharedInstance()
    do {
      try s.setCategory(.playAndRecord, mode: .voiceChat)
      try s.setActive(true)
    } catch {
      throw CallAudioError("Der Ton der Uhr ließ sich nicht öffnen.")
    }
    let e = AVAudioEngine()
    let p = AVAudioPlayerNode()
    let input = e.inputNode
    // Echo cancellation; when the route does not offer it, half duplex.
    let duplex = (try? input.setVoiceProcessingEnabled(true)) != nil && input.isVoiceProcessingEnabled
    e.attach(p)
    e.connect(p, to: e.mainMixerNode, format: Self.out)
    let inFmt = input.outputFormat(forBus: 0)
    guard inFmt.sampleRate > 0, let conv = AVAudioConverter(from: inFmt, to: Self.wire) else { throw CallAudioError("Das Mikrofon der Uhr ist nicht verfügbar.") }
    input.installTap(onBus: 0, bufferSize: 1600, format: inFmt) { @Sendable [weak self] buf, _ in self?.captured(buf) }
    e.prepare()
    do { try e.start() } catch { throw CallAudioError("Das Mikrofon der Uhr ließ sich nicht starten.") }
    p.play()
    locked {
      engine = e; player = p; converter = conv
      pending = []; queued = 0; loud = 0; dropUntil = .distantPast; fullDuplex = duplex
      seq = 0; coder = ADPCM.Coder()
    }
  }

  func stop() {
    let (e, p) = locked { () -> (AVAudioEngine?, AVAudioPlayerNode?) in
      let r = (engine, player)
      engine = nil; player = nil; converter = nil; sending = false; queued = 0; pending = []; gen += 1
      return r
    }
    p?.stop()
    e?.inputNode.removeTap(onBus: 0)
    e?.stop()
    if e != nil { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
  }

  /// The engine stopped by itself (a route change: headphones on or off). Turning on voice processing posts a
  /// configuration change too while the engine keeps running: that one is no reason to start over.
  var stalled: Bool { locked { engine.map { !$0.isRunning } ?? false } }

  /// Starts the same engine again (voice processing stays on; switching it again would stop the engine again).
  /// If the mic's format changed with the route, its tap and converter follow. The call's numbering goes on.
  func restart() throws {
    guard let (e, p, old) = locked({ () -> (AVAudioEngine, AVAudioPlayerNode, AVAudioFormat?)? in
      guard let engine, let player else { return nil }
      return (engine, player, converter?.inputFormat)
    }) else { return }
    let input = e.inputNode
    let fmt = input.outputFormat(forBus: 0)
    if fmt != old {
      guard fmt.sampleRate > 0, let conv = AVAudioConverter(from: fmt, to: Self.wire) else { throw CallAudioError("Das Mikrofon der Uhr ist nicht verfügbar.") }
      input.removeTap(onBus: 0)
      input.installTap(onBus: 0, bufferSize: 1600, format: fmt) { @Sendable [weak self] buf, _ in self?.captured(buf) }
      locked { converter = conv; pending = [] }
    }
    e.prepare()
    do { try e.start() } catch { throw CallAudioError("Das Mikrofon der Uhr ließ sich nicht starten.") }
    p.play()
    locked { fullDuplex = input.isVoiceProcessingEnabled; queued = 0; gen += 1 }
  }

  /// Frames go out only once the server listens, and never while muted.
  func setSending(_ on: Bool) { locked { sending = on } }
  func setMuted(_ on: Bool) { locked { muted = on } }

  // MARK: in

  private func captured(_ buf: AVAudioPCMBuffer) {
    #if DEBUG
    if injecting { return }
    #endif
    guard let conv = locked({ converter }) else { return }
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
    let (go, data, barge, playing, voice) = locked { () -> (Bool, Data?, Bool, Bool, Float) in
      let playing = queued > 0
      var barge = false
      if playing && level > Self.bargeLevel { loud += 1 } else { loud = 0 }
      if loud >= 2 && fullDuplex { barge = true; loud = 0 }
      // Half duplex: nothing goes out while Jeff speaks.
      let go = sending && !muted && (fullDuplex || !playing)
      var data: Data?
      if go {
        if level > Self.speechLevel { speechLeft = Self.hangover } else if speechLeft > 0 { speechLeft -= 1 }
        data = speechLeft > 0 ? ADPCM.encode(seq: seq, f, &coder) : ADPCM.silence(seq: seq, coder)
        seq &+= 1
      }
      return (go, data, barge, playing, voiceLevel)
    }
    if barge { interrupt() }
    if go, let data { onFrame?(data) }
    onLevel?(muted ? 0 : min(1, level * 6), voice, playing && !barge)
  }

  static func rms(_ f: [Int16]) -> Float {
    guard !f.isEmpty else { return 0 }
    var s: Float = 0
    for v in f { let x = Float(v) / 32768; s += x * x }
    return (s / Float(f.count)).squareRoot()
  }

  // MARK: out

  /// One of Jeff's frames from the iPhone (WatchConnectivity's queue).
  func play(_ payload: Data) {
    guard let (_, pcm) = ADPCM.decode(payload), !pcm.isEmpty else { return }
    let level = Self.rms(pcm)
    guard let (p, lead, g) = locked({ () -> (AVAudioPlayerNode, Bool, Int)? in
      guard let player, Date() >= dropUntil, queued < Self.maxQueued else { return nil }
      let lead = queued == 0
      queued += lead ? 2 : 1
      voiceLevel = min(1, level * 5)
      return (player, lead, gen)
    }) else { return }
    if lead, let gap = AVAudioPCMBuffer(pcmFormat: Self.out, frameCapacity: AVAudioFrameCount(1600 * Self.lead)) {
      // Silence ahead of the first frame: room for the next ones to arrive late.
      gap.frameLength = AVAudioFrameCount(1600 * Self.lead)
      p.scheduleBuffer(gap, completionCallbackType: .dataPlayedBack) { @Sendable [weak self] _ in self?.played(g) }
    }
    guard let b = AVAudioPCMBuffer(pcmFormat: Self.out, frameCapacity: AVAudioFrameCount(pcm.count)), let ch = b.floatChannelData else { return }
    b.frameLength = AVAudioFrameCount(pcm.count)
    for i in 0..<pcm.count { ch[0][i] = Float(pcm[i]) / 32768 }
    p.scheduleBuffer(b, completionCallbackType: .dataPlayedBack) { @Sendable [weak self] _ in self?.played(g) }
  }

  private func played(_ g: Int) {
    locked {
      guard g == gen else { return }
      queued = max(0, queued - 1)
      if queued == 0 { voiceLevel = 0 }
    }
  }

  /// Alex speaks over Jeff: silence now, and what is queued or still on its way is thrown away.
  func interrupt() {
    guard let p = locked({ () -> AVAudioPlayerNode? in
      dropUntil = Date().addingTimeInterval(Self.dropFor)
      queued = 0
      gen += 1
      voiceLevel = 0
      return player
    }) else { return }
    p.stop()
    p.play()
    #if DEBUG
    CallDebug.log.notice("interrupted: playback stopped, queue dropped")
    #endif
  }
}

struct CallAudioError: LocalizedError {
  let message: String
  init(_ m: String) { message = m }
  var errorDescription: String? { message }
}
