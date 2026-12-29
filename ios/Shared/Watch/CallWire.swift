// "Jeff fragen" on the watch is a voice call with GPT Live: these frames go watch ⇄ iPhone over WatchConnectivity
// (sendMessageData, no reply handler) and iPhone ⇄ server over one WebSocket (/api/voice/watch). The iPhone
// relays them unchanged and answers only `delegate` itself. Byte for byte the same as server/voice/watchWire.ts.
//
//   [0] 0x4A   [1] kind   [2..5] call id (UInt32 LE)   [6...] payload
//
// Audio: 16 kHz mono, 100 ms per frame, IMA ADPCM (4:1). The encoder runs on across frames; each frame carries the
// predictor and step index it starts from, so it decodes on its own. A header without nibbles is 100 ms of silence
// (the watch sends that while Alex says nothing).
//   [0..1] seq (UInt16 LE)  [2..3] predictor (Int16 LE)  [4] step index  [5] 0  [6...] nibbles, low first
import Foundation

enum CallKind: UInt8, Sendable {
  // watch → server
  case start = 1, audio = 2, mute = 3, hangup = 4, ping = 5
  /// Alex tapped Jeff to stop him (the watch plays half duplex): the server drops the rest of his turn.
  case cut = 7
  /// iPhone → server: Jeff's answer to a delegation, JSON {id, text}.
  case answer = 6
  /// iPhone → server: the session the call's questions go to, JSON {id}; the server tells the voice how its
  /// Unter-Sessions stand.
  case session = 8
  // server → watch
  case state = 20, voice = 21, line = 23, ended = 24, failed = 25
  /// server → iPhone only: the voice model hands a question to Jeff, JSON {id, text}.
  case delegate = 26
  /// server → watch: after a `cut`, Jeff's voice is new again from this voice seq (UInt16 LE) on.
  case cutAt = 27
}

/// The server's word on the call (besides the sound: "Jeff spricht" the watch knows from what it plays).
enum CallServerState: UInt8, Sendable { case connecting = 0, listening = 1, thinking = 2 }

struct CallFrame: Equatable, Sendable {
  static let magic: UInt8 = 0x4A
  static let rate = 16_000.0
  static let samples = 1600

  let kind: CallKind
  let call: UInt32
  let payload: Data

  init(_ kind: CallKind, call: UInt32, payload: Data = Data()) {
    self.kind = kind
    self.call = call
    self.payload = payload
  }
  init(_ kind: CallKind, call: UInt32, text: String) { self.init(kind, call: call, payload: Data(text.utf8)) }

  var data: Data {
    var d = Data([Self.magic, kind.rawValue])
    withUnsafeBytes(of: call.littleEndian) { d.append(contentsOf: $0) }
    d.append(payload)
    return d
  }
  var text: String { String(decoding: payload, as: UTF8.self) }

  /// nil: not a call frame (or an unknown kind).
  init?(_ d: Data) {
    let b = [UInt8](d.prefix(6))
    guard b.count == 6, b[0] == Self.magic, let k = CallKind(rawValue: b[1]) else { return nil }
    kind = k
    call = UInt32(b[2]) | UInt32(b[3]) << 8 | UInt32(b[4]) << 16 | UInt32(b[5]) << 24
    payload = d.count > 6 ? Data(d.dropFirst(6)) : Data()
  }

  /// Whether a WatchConnectivity message is one of these (the typed requests are JSON and start with "{").
  static func isCall(_ d: Data) -> Bool { d.first == magic }
}

/// IMA ADPCM, the standard tables: 1600 samples in 800 bytes.
enum ADPCM {
  private static let steps: [Int32] = [
    7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157,
    173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707,
    1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635,
    13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
  ]
  private static let index: [Int] = [-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8]

  @inline(__always) private static func step(_ pred: inout Int32, _ idx: inout Int, _ nib: UInt8) {
    let s = steps[idx]
    var diff = s >> 3
    if nib & 4 != 0 { diff += s }
    if nib & 2 != 0 { diff += s >> 1 }
    if nib & 1 != 0 { diff += s >> 2 }
    pred = min(32767, max(-32768, nib & 8 != 0 ? pred - diff : pred + diff))
    idx = min(88, max(0, idx + index[Int(nib)]))
  }

  /// One direction's running state.
  struct Coder: Sendable { var pred: Int32 = 0; var index = 0 }

  static func encode(seq: UInt16, _ pcm: [Int16], _ c: inout Coder) -> Data {
    let n = pcm.count & ~1
    var out = [UInt8](repeating: 0, count: 6 + n / 2)
    var pred = c.pred
    var idx = c.index
    out[0] = UInt8(seq & 0xff); out[1] = UInt8(seq >> 8)
    let p = UInt16(bitPattern: Int16(pred))
    out[2] = UInt8(p & 0xff); out[3] = UInt8(p >> 8)
    out[4] = UInt8(idx)
    for i in 0..<n {
      let s = steps[idx]
      var diff = Int32(pcm[i]) - pred
      var nib: UInt8 = 0
      if diff < 0 { nib = 8; diff = -diff }
      if diff >= s { nib |= 4; diff -= s }
      if diff >= s >> 1 { nib |= 2; diff -= s >> 1 }
      if diff >= s >> 2 { nib |= 1 }
      step(&pred, &idx, nib)
      if i & 1 == 1 { out[6 + (i >> 1)] |= nib << 4 } else { out[6 + (i >> 1)] = nib }
    }
    c = Coder(pred: pred, index: idx)
    return Data(out)
  }

  /// 100 ms of silence: the header alone.
  static func silence(seq: UInt16, _ c: Coder) -> Data {
    let p = UInt16(bitPattern: Int16(c.pred))
    return Data([UInt8(seq & 0xff), UInt8(seq >> 8), UInt8(p & 0xff), UInt8(p >> 8), UInt8(c.index), 0])
  }

  static func decode(_ d: Data) -> (seq: UInt16, pcm: [Int16])? {
    let b = [UInt8](d)
    guard b.count >= 6 else { return nil }
    if b.count == 6 { return (UInt16(b[0]) | UInt16(b[1]) << 8, [Int16](repeating: 0, count: CallFrame.samples)) }
    var pred = Int32(Int16(bitPattern: UInt16(b[2]) | UInt16(b[3]) << 8))
    var idx = min(88, Int(b[4]))
    var pcm = [Int16](repeating: 0, count: (b.count - 6) * 2)
    for i in 0..<pcm.count {
      let nib = (b[6 + (i >> 1)] >> (i & 1 == 1 ? 4 : 0)) & 15
      step(&pred, &idx, nib)
      pcm[i] = Int16(pred)
    }
    return (UInt16(b[0]) | UInt16(b[1]) << 8, pcm)
  }
}

/// Puts audio frames back in order (WatchConnectivity does not keep the order of messages), as Reorder in
/// server/voice/watchWire.ts: a frame that runs ahead waits for the missing one, or until `window` frames wait
/// (then the gap is skipped); one from before what went out is dropped; `flush` hands out what waits.
struct Reorder<T> {
  let window: Int
  private var next: UInt16?
  private var held: [UInt16: T] = [:]
  init(window: Int = 3) { self.window = window }

  var waiting: Int { held.count }

  mutating func push(_ seq: UInt16, _ v: T) -> [T] {
    if next == nil { next = seq }
    guard Int16(bitPattern: seq &- next!) >= 0 else { return [] }
    held[seq] = v
    let out = drain()
    return held.count >= window ? out + flush() : out
  }

  mutating func flush() -> [T] {
    var out: [T] = []
    while let n = next, let best = held.keys.min(by: { ($0 &- n) < ($1 &- n) }) {
      next = best
      out += drain()
    }
    return out
  }

  private mutating func drain() -> [T] {
    var out: [T] = []
    while let n = next, let v = held.removeValue(forKey: n) {
      out.append(v)
      next = n &+ 1
    }
    return out
  }
}

/// Several frames in one WatchConnectivity message: [0x4B] then, per frame, its length (UInt16 LE) and its bytes.
enum CallBatch {
  static let magic: UInt8 = 0x4B

  static func pack(_ frames: [Data]) -> Data {
    var d = Data([magic])
    for f in frames {
      let n = UInt16(min(f.count, Int(UInt16.max)))
      d.append(UInt8(n & 0xff)); d.append(UInt8(n >> 8))
      d.append(f.prefix(Int(n)))
    }
    return d
  }

  /// nil: not a batch.
  static func unpack(_ d: Data) -> [Data]? {
    let b = [UInt8](d)
    guard b.first == magic else { return nil }
    var out: [Data] = []
    var i = 1
    while i + 2 <= b.count {
      let n = Int(b[i]) | Int(b[i + 1]) << 8
      i += 2
      guard i + n <= b.count else { return nil }
      out.append(Data(b[i..<i + n]))
      i += n
    }
    return i == b.count ? out : nil
  }

  /// A call's WatchConnectivity message (a batch, or a single frame).
  static func isCall(_ d: Data) -> Bool { d.first == magic || d.first == CallFrame.magic }
  static func frames(_ d: Data) -> [Data] { unpack(d) ?? (CallFrame.isCall(d) ? [d] : []) }
}

/// One direction of a call over WatchConnectivity. Messages go with a reply as receipt, at most `inFlight` at a time
/// (more only adds waiting: a Simulator pair carries about one message a second however many are on the way);
/// whatever comes in meanwhile waits and goes out together in the next message. So the link never builds up a
/// backlog (WatchConnectivity queues without limit, and in a test the delay grew to seconds): when it is slower than
/// the sound, the oldest sound that waits is dropped (`maxWaiting`) and the conversation stays live. Control frames
/// (start, mute, hang-up, cut, ended, failed, cutAt) never wait and are never dropped.
final class CallPipe: @unchecked Sendable {
  typealias Send = @Sendable (_ message: Data, _ done: @escaping @Sendable (_ delivered: Bool) -> Void) -> Void

  private let lock = NSLock()
  private let send: Send
  private let inFlight: Int
  private let maxWaiting: Int
  private var out = 0
  private var waiting: [Data] = []
  private(set) var dropped = 0
  private(set) var messages = 0
  private var frames = 0
  /// Round trips of the receipts (ms), for the debug log.
  private var trips: [Int] = []

  init(inFlight: Int = 2, maxWaiting: Int = 10, send: @escaping Send) {
    self.inFlight = inFlight
    self.maxWaiting = maxWaiting
    self.send = send
  }

  static func urgent(_ k: CallKind) -> Bool { [.start, .mute, .hangup, .cut, .ended, .failed, .cutAt].contains(k) }

  func push(_ frame: CallFrame) {
    if Self.urgent(frame.kind) {
      lock.lock(); messages += 1; lock.unlock()
      return send(frame.data) { _ in }
    }
    lock.lock()
    frames += 1
    waiting.append(frame.data)
    // Only sound is dropped (lines and states are tiny and few).
    while waiting.count > maxWaiting, let i = waiting.firstIndex(where: { CallFrame($0)?.kind == .audio || CallFrame($0)?.kind == .voice }) {
      waiting.remove(at: i)
      dropped += 1
    }
    lock.unlock()
    pump()
  }

  private func pump() {
    lock.lock()
    guard out < inFlight, !waiting.isEmpty else { lock.unlock(); return }
    let batch = waiting
    waiting = []
    out += 1
    messages += 1
    lock.unlock()
    let t0 = Date()
    send(batch.count == 1 ? batch[0] : CallBatch.pack(batch)) { [weak self] _ in
      guard let self else { return }
      self.lock.lock(); self.out -= 1; self.trips.append(Int(Date().timeIntervalSince(t0) * 1000)); self.lock.unlock()
      self.pump()
    }
  }

  /// A new call: nothing of the last one goes out any more.
  func reset() {
    lock.lock(); waiting = []; dropped = 0; messages = 0; frames = 0; trips = []; lock.unlock()
  }

  var stats: (messages: Int, dropped: Int, medianTrip: Int) {
    lock.lock(); defer { lock.unlock() }
    return (messages, dropped, trips.isEmpty ? 0 : trips.sorted()[trips.count / 2])
  }

  /// How the link held up, as JSON for the server's log (no content, only counts): how fast WatchConnectivity
  /// really is on Alex's watch shows there.
  var report: Data {
    lock.lock(); defer { lock.unlock() }
    let o: [String: Int] = ["frames": frames, "messages": messages, "dropped": dropped, "tripMs": trips.isEmpty ? 0 : trips.sorted()[trips.count / 2]]
    return (try? JSONSerialization.data(withJSONObject: o, options: .sortedKeys)) ?? Data()
  }
}
