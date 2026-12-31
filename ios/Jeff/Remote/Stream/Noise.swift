// The handshake between Jeff and "Jeff Bildschirm" on the Mac: Noise_XX_25519_ChaChaPoly_SHA256 exactly as published
// (https://noiseprotocol.org/noise.html, revision 34), with CryptoKit's primitives and checked against the public test vectors.
// Both sides prove their long-lived key, each connection has fresh keys, and nobody on the way learns who talks to whom.
import CryptoKit
import Foundation

struct NoiseFault: Error {}

/// One direction of the finished channel, or the one cipher during the handshake.
struct NoiseCipher {
  fileprivate var key: SymmetricKey?
  private var n: UInt64 = 0
  init(key: SymmetricKey? = nil) { self.key = key }

  private mutating func nonce() throws -> ChaChaPoly.Nonce {
    guard n < .max else { throw NoiseFault() }
    defer { n += 1 }
    return try ChaChaPoly.Nonce(data: Data(count: 4) + withUnsafeBytes(of: n.littleEndian) { Data($0) })
  }
  mutating func seal(_ plain: Data, _ ad: Data = Data()) throws -> Data {
    guard let key else { return plain }
    let b = try ChaChaPoly.seal(plain, using: key, nonce: nonce(), authenticating: ad)
    return Data([UInt8](b.ciphertext) + [UInt8](b.tag))
  }
  mutating func open(_ sealed: Data, _ ad: Data = Data()) throws -> Data {
    guard let key else { return sealed }
    guard sealed.count >= 16 else { throw NoiseFault() }
    return try ChaChaPoly.open(.init(nonce: nonce(), ciphertext: sealed.dropLast(16), tag: sealed.suffix(16)), using: key, authenticating: ad)
  }
}

struct NoiseXX {
  typealias Private = Curve25519.KeyAgreement.PrivateKey
  typealias Public = Curve25519.KeyAgreement.PublicKey

  private var chain: Data, hash: Data, cipher = NoiseCipher()
  private let me: Private, fresh: Private, starts: Bool
  private var theirFresh: Public?
  /// The other side's long-lived key, once it proved it.
  private(set) var them: Public?
  private var step = 0
  var done: Bool { step == 3 }
  /// Both sides have the same one only if nobody sits between them.
  var transcript: Data { hash }

  init(starts: Bool, me: Private, prologue: Data, fresh: Private = Private()) {
    self.starts = starts; self.me = me; self.fresh = fresh
    let name = Data("Noise_XX_25519_ChaChaPoly_SHA256".utf8) // exactly 32 bytes, so it is the first hash itself
    hash = name; chain = name
    mix(prologue)
  }

  private mutating func mix(_ d: Data) { hash = Data(SHA256.hash(data: hash + d)) }
  private mutating func mix(_ secret: SharedSecret) throws {
    let raw = secret.withUnsafeBytes { Data($0) }
    // A key of small order gives all zeros: such a peer is lying.
    guard raw.contains(where: { $0 != 0 }) else { throw NoiseFault() }
    let (a, b) = Self.pair(chain, raw)
    chain = a; cipher = NoiseCipher(key: SymmetricKey(data: b))
  }
  private static func pair(_ chain: Data, _ input: Data) -> (Data, Data) {
    func mac(_ k: Data, _ d: Data) -> Data { Data(HMAC<SHA256>.authenticationCode(for: d, using: SymmetricKey(data: k))) }
    let t = mac(chain, input), a = mac(t, Data([1]))
    return (a, mac(t, a + Data([2])))
  }
  private mutating func seal(_ d: Data) throws -> Data { let c = try cipher.seal(d, hash); mix(c); return c }
  private mutating func open(_ c: Data) throws -> Data { let d = try cipher.open(c, hash); mix(c); return d }
  private var mine: Bool { (step % 2 == 0) == starts }

  /// → e / ← e, ee, s, es / → s, se
  mutating func write(_ payload: Data = Data()) throws -> Data {
    guard mine, step < 3 else { throw NoiseFault() }
    var out = Data()
    if step < 2 { let e = fresh.publicKey.rawRepresentation; out += e; mix(e) }
    if step == 1 {
      guard let theirFresh else { throw NoiseFault() }
      try mix(fresh.sharedSecretFromKeyAgreement(with: theirFresh))
      out += try seal(me.publicKey.rawRepresentation)
      try mix(me.sharedSecretFromKeyAgreement(with: theirFresh))
    }
    if step == 2 {
      guard let theirFresh else { throw NoiseFault() }
      out += try seal(me.publicKey.rawRepresentation)
      try mix(me.sharedSecretFromKeyAgreement(with: theirFresh))
    }
    out += try seal(payload)
    step += 1
    return out
  }

  mutating func read(_ message: Data) throws -> Data {
    guard !mine, step < 3 else { throw NoiseFault() }
    var rest = Data(message)
    func take(_ n: Int) throws -> Data { guard rest.count >= n else { throw NoiseFault() }; defer { rest = Data(rest.dropFirst(n)) }; return Data(rest.prefix(n)) }
    if step < 2 { let e = try take(32); theirFresh = try Public(rawRepresentation: e); mix(e) }
    if step > 0 {
      if step == 1 { try mix(fresh.sharedSecretFromKeyAgreement(with: theirFresh!)) }
      let s = try Public(rawRepresentation: open(take(48)))
      try mix(fresh.sharedSecretFromKeyAgreement(with: s))
      them = s
    }
    let payload = try open(rest)
    step += 1
    return payload
  }

  /// What seals outgoing and opens incoming records from now on.
  func split() throws -> (out: NoiseCipher, in: NoiseCipher) {
    guard done else { throw NoiseFault() }
    let (a, b) = Self.pair(chain, Data())
    let first = NoiseCipher(key: SymmetricKey(data: a)), second = NoiseCipher(key: SymmetricKey(data: b))
    return starts ? (first, second) : (second, first)
  }
}

/// The six digits both screens show while a device is paired. Each side adds a random number the other could not know before its
/// own was fixed, so somebody in between has one try in a million, however long he computes.
enum PairCode {
  static func nonce() -> Data { Data((0..<32).map { _ in UInt8.random(in: 0...255) }) }
  static func commitment(_ mac: Data) -> Data { Data(SHA256.hash(data: Data("Jeff Bildschirm Zusage".utf8) + mac)) }
  static func digits(_ transcript: Data, device: Data, mac: Data) -> String {
    let h = SHA256.hash(data: Data("Jeff Bildschirm Code".utf8) + transcript + device + mac)
    let v = h.prefix(8).reduce(UInt64(0)) { $0 << 8 | UInt64($1) } % 1_000_000
    let s = String(v), six = String(repeating: "0", count: 6 - s.count) + s
    return six.prefix(3) + " " + six.suffix(3)
  }
}
