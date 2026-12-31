// What Jeff and "Jeff Bildschirm" say to each other inside the encrypted channel. One byte says what follows. Every length is
// checked before anything is read, on both sides.
import CoreGraphics
import Foundation

enum StreamWire {
  static let port: UInt16 = 4790
  static let prologue = Data("Jeff Bildschirm 1".utf8)
  /// The largest message in each direction. A picture frame is the only big thing there is.
  static let mostFromMac = 8 * 1024 * 1024, mostFromDevice = 4_096
}

/// One of the Mac's screens. Places are in its own pixels, from its upper left corner.
struct StreamScreen: Equatable, Sendable { let id: UInt32; let name: String; let width: Int; let height: Int; let isMain: Bool }

struct StreamFormat: Equatable, Sendable {
  var hevc: Bool
  /// The coded picture, and which part of which screen it shows, in that screen's pixels.
  var width: Int, height: Int, screen: UInt32, part: CGRect
  /// VPS, SPS, PPS or SPS, PPS.
  var sets: [Data]
}

enum FromMac: Equatable, Sendable {
  enum State: UInt8, Sendable {
    case ready, locked
    /// Bildschirmaufnahme or Bedienungshilfen is not allowed (yet).
    case notAllowed
    /// This device is not paired, and the Mac is not waiting for one.
    case unknownDevice
    /// The Mac waits for a new device: the code comes next.
    case pairing
    /// Another of his devices took over.
    case replaced
    case stopped
  }
  case state(State, [StreamScreen])
  case format(StreamFormat)
  case frame(id: UInt32, key: Bool, data: Data)
  /// The pointer's shape in the screen's pixels, R G B A premultiplied.
  case cursor(width: Int, height: Int, hotX: Int, hotY: Int, rgba: Data)
  case pong(UInt32)
  case commitment(Data), reveal(Data), paired(Bool)
}

enum FromDevice: Equatable, Sendable {
  case pointer(screen: UInt32, x: Float, y: Float, buttons: UInt8)
  case scroll(screen: UInt32, x: Float, y: Float, dx: Int16, dy: Int16, phase: UInt8, momentum: UInt8)
  case key(UInt32, down: Bool)
  /// What is on the glass: a part of one screen, and how many pixels the glass has for it.
  case look(screen: UInt32, part: CGRect, glassWidth: Int, glassHeight: Int)
  /// The frame arrived whole.
  case got(UInt32)
  case wholePicture
  case ping(UInt32)
  /// Pairing: this device's number; then that he confirmed the code, with the device's name.
  case number(Data), confirm(name: String)
}

struct WireFault: Error {}

private struct Out {
  var d: Data
  init(_ kind: UInt8) { d = Data([kind]) }
  mutating func u8(_ v: UInt8) { d.append(v) }
  mutating func u16(_ v: Int) { d.appendUInt16BE(UInt16(clamping: v)) }
  mutating func u32(_ v: UInt32) { d.appendUInt32BE(v) }
  mutating func f(_ v: CGFloat) { u32(Float(v).bitPattern) }
  mutating func rect(_ r: CGRect) { f(r.minX); f(r.minY); f(r.width); f(r.height) }
  mutating func text(_ s: String) { let b = Data(s.utf8.prefix(200)); u8(UInt8(b.count)); d.append(b) }
}
private struct In {
  private let d: Data
  private var at = 0
  init(_ d: Data) { self.d = Data(d) }
  mutating func take(_ n: Int) throws -> Data { guard n >= 0, d.count - at >= n else { throw WireFault() }; defer { at += n }; return Data(d[at..<(at + n)]) }
  mutating func u8() throws -> UInt8 { try take(1)[0] }
  mutating func u16() throws -> Int { Int(try take(2).uint16BE(at: 0)) }
  mutating func u32() throws -> UInt32 { try take(4).uint32BE(at: 0) }
  mutating func f() throws -> Float { let v = Float(bitPattern: try u32()); guard v.isFinite, abs(v) < 100_000 else { throw WireFault() }; return v }
  mutating func rect() throws -> CGRect { CGRect(x: CGFloat(try f()), y: CGFloat(try f()), width: CGFloat(try f()), height: CGFloat(try f())) }
  mutating func text() throws -> String { let n = Int(try u8()); return String(decoding: try take(n), as: UTF8.self) }
  mutating func rest() -> Data { defer { at = d.count }; return Data(d[at...]) }
  func end() throws { guard at == d.count else { throw WireFault() } }
}

extension FromMac {
  var data: Data {
    switch self {
    case .state(let s, let screens):
      var o = Out(1); o.u8(s.rawValue); o.u8(UInt8(clamping: screens.count))
      for s in screens.prefix(255) { o.u32(s.id); o.u16(s.width); o.u16(s.height); o.u8(s.isMain ? 1 : 0); o.text(s.name) }
      return o.d
    case .format(let f):
      var o = Out(2); o.u8(f.hevc ? 1 : 0); o.u16(f.width); o.u16(f.height); o.u32(f.screen); o.rect(f.part); o.u8(UInt8(clamping: f.sets.count))
      for s in f.sets { o.u16(s.count); o.d.append(s) }
      return o.d
    case .frame(let id, let key, let data): var o = Out(3); o.u32(id); o.u8(key ? 1 : 0); o.d.append(data); return o.d
    case .cursor(let w, let h, let x, let y, let rgba): var o = Out(4); for v in [w, h, x, y] { o.u16(v) }; o.d.append(rgba); return o.d
    case .pong(let n): var o = Out(5); o.u32(n); return o.d
    case .commitment(let d): return Data([6]) + d
    case .reveal(let d): return Data([7]) + d
    case .paired(let ok): return Data([8, ok ? 1 : 0])
    }
  }

  init(_ d: Data) throws {
    var i = In(d)
    switch try i.u8() {
    case 1:
      guard let s = State(rawValue: try i.u8()) else { throw WireFault() }
      let n = Int(try i.u8())
      var screens: [StreamScreen] = []
      for _ in 0..<n {
        let id = try i.u32(), w = try i.u16(), h = try i.u16(), main = try i.u8() == 1, name = try i.text()
        guard w > 0, h > 0, w <= 16_384, h <= 16_384 else { throw WireFault() }
        screens.append(StreamScreen(id: id, name: name, width: w, height: h, isMain: main))
      }
      self = .state(s, screens)
    case 2:
      let hevc = try i.u8() == 1, w = try i.u16(), h = try i.u16(), screen = try i.u32(), part = try i.rect(), n = Int(try i.u8())
      guard w > 0, h > 0, w <= 8_192, h <= 8_192, n == (hevc ? 3 : 2), part.width >= 1, part.height >= 1 else { throw WireFault() }
      var sets: [Data] = []
      for _ in 0..<n { let c = try i.u16(); guard c > 0, c <= 1_024 else { throw WireFault() }; sets.append(try i.take(c)) }
      self = .format(StreamFormat(hevc: hevc, width: w, height: h, screen: screen, part: part, sets: sets))
    case 3: self = .frame(id: try i.u32(), key: try i.u8() == 1, data: i.rest())
    case 4:
      let w = try i.u16(), h = try i.u16(), x = try i.u16(), y = try i.u16()
      guard w <= 512, h <= 512 else { throw WireFault() }
      self = .cursor(width: w, height: h, hotX: x, hotY: y, rgba: try i.take(w * h * 4))
    case 5: self = .pong(try i.u32())
    case 6: self = .commitment(try i.take(32))
    case 7: self = .reveal(try i.take(32))
    case 8: self = .paired(try i.u8() == 1)
    default: throw WireFault()
    }
    try i.end()
  }
}

extension FromDevice {
  var data: Data {
    switch self {
    case .pointer(let s, let x, let y, let b): var o = Out(33); o.u32(s); o.f(CGFloat(x)); o.f(CGFloat(y)); o.u8(b); return o.d
    case .scroll(let s, let x, let y, let dx, let dy, let p, let m):
      var o = Out(34); o.u32(s); o.f(CGFloat(x)); o.f(CGFloat(y)); o.d.appendUInt16BE(UInt16(bitPattern: dx)); o.d.appendUInt16BE(UInt16(bitPattern: dy)); o.u8(p); o.u8(m); return o.d
    case .key(let k, let down): var o = Out(35); o.u32(k); o.u8(down ? 1 : 0); return o.d
    case .look(let s, let part, let w, let h): var o = Out(36); o.u32(s); o.rect(part); o.u16(w); o.u16(h); return o.d
    case .got(let id): var o = Out(37); o.u32(id); return o.d
    case .wholePicture: return Data([38])
    case .ping(let n): var o = Out(39); o.u32(n); return o.d
    case .number(let d): return Data([40]) + d
    case .confirm(let name): var o = Out(41); o.text(name); return o.d
    }
  }

  init(_ d: Data) throws {
    var i = In(d)
    switch try i.u8() {
    case 33: self = .pointer(screen: try i.u32(), x: try i.f(), y: try i.f(), buttons: try i.u8() & 7)
    case 34:
      let s = try i.u32(), x = try i.f(), y = try i.f(), dx = Int16(bitPattern: UInt16(try i.u16())), dy = Int16(bitPattern: UInt16(try i.u16())), p = try i.u8(), m = try i.u8()
      guard [0, 1, 2, 4].contains(p), m <= 3 else { throw WireFault() }
      self = .scroll(screen: s, x: x, y: y, dx: dx, dy: dy, phase: p, momentum: m)
    case 35: self = .key(try i.u32(), down: try i.u8() == 1)
    case 36:
      let s = try i.u32(), r = try i.rect(), w = try i.u16(), h = try i.u16()
      guard r.width >= 1, r.height >= 1, w > 0, h > 0 else { throw WireFault() }
      self = .look(screen: s, part: r, glassWidth: w, glassHeight: h)
    case 37: self = .got(try i.u32())
    case 38: self = .wholePicture
    case 39: self = .ping(try i.u32())
    case 40: self = .number(try i.take(32))
    case 41: self = .confirm(name: try i.text())
    default: throw WireFault()
    }
    try i.end()
  }
}
