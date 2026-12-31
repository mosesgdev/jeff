// A Mac's Screen Sharing inside the test process: greeting, Mac account sign-in with a real RSA key, a picture in ZRLE, and
// everything a broken or hostile server might send instead. The handshake follows PinchDesk's mock (MIT).
import Foundation
import Network
import Security
import XCTest
@testable import Jeff

final class FakeMac: @unchecked Sendable {
  struct Plan {
    var greeting = "RFB 003.889\n"
    var types: [UInt8] = [30, 33, 36, 35]
    var user = "alex", password = "geheim"
    var bits = 2048
    var width: UInt16 = 64, height: UInt16 = 48
    var name = Data("Mac".utf8), nameLength: UInt32?
    /// Sent once the client asked for the first picture; nil = one plain red picture.
    var first: Data?
    /// The connection ends after the first picture.
    var drops = false
    /// Accepts and then says nothing.
    var mute = false
    /// This many connections get the greeting and then no list of sign-ins; `hangsUp`: they are closed instead.
    var stalls = 0, hangsUp = false
    /// A slow way in both directions, from the first byte on (SlowMac.swift); nil = as fast as this machine.
    var line: Line.Kind?
    /// Answers like the real Mac: only what was asked for, only what changed (SlowMac.swift).
    var desk: Desk?
  }
  private let q = DispatchQueue(label: "fake-mac")
  private var listener: NWListener!
  private var plan: Plan
  private let key: SecKey
  private var got = Data(), logins = 0, open: [NWConnection] = []
  private(set) var port: UInt16 = 0

  init(_ plan: Plan = Plan()) async throws {
    self.plan = plan
    var e: Unmanaged<CFError>?
    key = try XCTUnwrap(SecKeyCreateRandomKey([kSecAttrKeyType: kSecAttrKeyTypeRSA, kSecAttrKeySizeInBits: plan.bits] as CFDictionary, &e))
    listener = try .own(.any)
    listener.newConnectionHandler = { [weak self] c in
      guard let self else { return c.cancel() }
      self.open.append(c); c.start(queue: self.q)
      Task { try? await self.serve(c); }
    }
    await withCheckedContinuation { (k: CheckedContinuation<Void, Never>) in
      listener.stateUpdateHandler = { s in if case .ready = s { k.resume() } }
      listener.start(queue: q)
    }
    listener.stateUpdateHandler = nil
    port = listener.port!.rawValue
  }
  func stop() { listener.cancel(); q.sync { open.forEach { $0.cancel() }; open = [] } }
  func cut() { q.sync { open.forEach { $0.cancel() }; open = [] } }
  func change(_ f: (inout Plan) -> Void) { q.sync { f(&plan) } }
  /// Everything the client sent after its sign-in.
  var input: Data { q.sync { got } }
  private var greeted = 0
  var greetings: Int { q.sync { greeted } }
  var tries: Int { q.sync { logins } }
  /// Bytes the client sent at all on the last connection.
  private var all = 0
  var sent: Int { q.sync { all } }

  func say(_ d: Data) { q.sync { open.last?.send(content: d, completion: .contentProcessed { _ in }) } }

  private func serve(_ c: NWConnection) async throws {
    let p = q.sync { all = 0; got = Data(); lines = lines.filter { $0.key != ObjectIdentifier(c) }; if let l = plan.line { lines[ObjectIdentifier(c)] = Line(c, l, q) }; return plan }
    if p.mute { return }
    try await send(Data(p.greeting.utf8), c)
    _ = try await take(12, c)
    let stall = q.sync { greeted += 1; return greeted <= plan.stalls }
    if stall { if p.hangsUp { c.cancel() }; return }
    try await send(Data([UInt8(p.types.count)] + p.types), c)
    guard p.types.contains(33) else { return }
    _ = try await take(15, c)
    var e: Unmanaged<CFError>?
    let pkcs1 = try XCTUnwrap(SecKeyCopyExternalRepresentation(XCTUnwrap(SecKeyCopyPublicKey(key)), &e) as Data?)
    let spki = Self.der(0x30, Data([0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00]) + Self.der(0x03, Data([0]) + pkcs1))
    var k = Data([0, 1]); k.appendUInt32BE(UInt32(spki.count)); k.append(spki); k.append(0)
    var framed = Data(); framed.appendUInt32BE(UInt32(k.count)); framed.append(k)
    try await send(framed, c)
    let answer = try await take(Int(try await take(4, c).uint32BE(at: 0)), c)
    let aes = try XCTUnwrap(SecKeyCreateDecryptedData(key, .rsaEncryptionPKCS1, Data(answer[138...]) as CFData, &e) as Data?)
    let login = try AppleRSAAuthentication.decryptCredentialsForTesting(Data(answer[8..<136]), aesKey: aes)
    let text = { (d: Data) in String(decoding: d.prefix { $0 != 0 }, as: UTF8.self) }
    q.sync { logins += 1 }
    guard text(Data(login[0..<64])) == p.user, text(Data(login[64..<128])) == p.password else { return try await send(Data([0, 0, 0, 0, 0, 0, 0, 1]), c) }
    try await send(Data(count: 8), c)
    _ = try await take(1, c)
    var s = Data(); s.appendUInt16BE(p.width); s.appendUInt16BE(p.height); s.append(Data(count: 16))
    s.appendUInt32BE(p.nameLength ?? UInt32(p.name.count)); s.append(p.name)
    try await send(s, c)
    // Pixel format, encodings, the first request.
    if let d = p.desk { defer { c.cancel() }; return try await d.serve(first: try await take(20 + FakeMac.encodings, c), read: { try await self.take($0, c) }, write: { try await self.send($0, c) }, heard: { m in self.q.sync { self.got.append(m) } }) }
    _ = try await take(20 + FakeMac.encodings + 10, c)
    try await send(p.first ?? Self.update([Self.solid(0, 0, p.width, p.height, [0, 0, 255])]), c)
    if p.drops { try await Task.sleep(for: .milliseconds(100)); c.cancel(); return }
    while true { let d = try await chunk(c, 65_536); q.sync { got.append(d) } }
  }
  static var encodings: Int { RFBClient.encodings.count }

  // MARK: Pictures

  static func update(_ rects: [Data], count: Int? = nil) -> Data {
    var d = Data([0, 0]); d.appendUInt16BE(UInt16(count ?? rects.count)); rects.forEach { d.append($0) }; return d
  }
  static func rect(_ x: UInt16, _ y: UInt16, _ w: UInt16, _ h: UInt16, _ kind: Int32, _ body: Data = Data()) -> Data {
    var d = Data(); for v in [x, y, w, h] { d.appendUInt16BE(v) }; d.appendInt32BE(kind); d.append(body); return d
  }
  /// One colour (B, G, R) in ZRLE; only the first of a connection (each has its own zlib stream).
  static func solid(_ x: UInt16, _ y: UInt16, _ w: UInt16, _ h: UInt16, _ bgr: [UInt8]) -> Data {
    let tiles = ((Int(w) + 63) / 64) * ((Int(h) + 63) / 64)
    let z = try! ZlibFixture().compress(Data((0..<tiles).flatMap { _ in [1] + bgr }))
    var b = Data(); b.appendUInt32BE(UInt32(z.count)); b.append(z)
    return rect(x, y, w, h, 16, b)
  }

  // MARK: Wire

  private static func der(_ tag: UInt8, _ v: Data) -> Data {
    var d = Data([tag])
    if v.count < 128 { d.append(UInt8(v.count)) } else {
      let b = withUnsafeBytes(of: UInt32(v.count).bigEndian) { Data($0) }.drop { $0 == 0 }
      d.append(0x80 | UInt8(b.count)); d.append(contentsOf: b)
    }
    return d + v
  }
  private var lines: [ObjectIdentifier: Line] = [:]
  private func line(_ c: NWConnection) -> Line? { q.sync { lines[ObjectIdentifier(c)] } }
  /// What the last connection got so far, in bytes.
  var delivered: Int { q.sync { open.last.flatMap { lines[ObjectIdentifier($0)] }?.delivered ?? 0 } }

  private func send(_ d: Data, _ c: NWConnection) async throws {
    if let l = line(c) { return try await l.send(d) }
    try await withCheckedThrowingContinuation { (k: CheckedContinuation<Void, Error>) in
      c.send(content: d, completion: .contentProcessed { e in if let e { k.resume(throwing: e) } else { k.resume() } })
    }
  }
  private func chunk(_ c: NWConnection, _ most: Int) async throws -> Data {
    if let l = line(c) { let d = try await l.read(most); q.sync { all += d.count }; return d }
    let d: Data = try await withCheckedThrowingContinuation { k in
      c.receive(minimumIncompleteLength: 1, maximumLength: most) { d, _, _, e in
        if let d, !d.isEmpty { k.resume(returning: d) } else { k.resume(throwing: e ?? NWError.posix(.ENOTCONN)) }
      }
    }
    q.sync { all += d.count }
    return d
  }
  private func take(_ n: Int, _ c: NWConnection) async throws -> Data {
    var d = Data()
    while d.count < n { d.append(try await chunk(c, n - d.count)) }
    return d
  }
}
