// The stream from "Jeff Bildschirm": the handshake against the published vectors, nonsense from the other side, how much is sent, and
// the session going back and forth between it and Screen Sharing. The Mac's end is the real one (screen/Core), with made-up pictures.
import CoreVideo
import CryptoKit
import Network
import XCTest
@testable import Jeff

final class StreamCoreTests: XCTestCase {
  private func h(_ s: String) -> Data { Data(stride(from: 0, to: s.count, by: 2).map { i in let a = s.index(s.startIndex, offsetBy: i); return UInt8(s[a..<s.index(a, offsetBy: 2)], radix: 16)! }) }

  /// https://github.com/haskell-cryptography/cacophony, vectors/cacophony.txt, Noise_XX_25519_ChaChaPoly_SHA256
  func testTheHandshakeMatchesThePublishedVector() throws {
    let key = { (s: String) in try NoiseXX.Private(rawRepresentation: self.h(s)) }, pro = Data("John Galt".utf8)
    var a = NoiseXX(starts: true, me: try key("e61ef9919cde45dd5f82166404bd08e38bceb5dfdfded0a34c8df7ed542214d1"), prologue: pro, fresh: try key("893e28b9dc6ca8d611ab664754b8ceb7bac5117349a4439a6b0569da977c464a"))
    var b = NoiseXX(starts: false, me: try key("4a3acbfdb163dec651dfa3194dece676d437029c62a408b4c5ea9114246e4893"), prologue: pro, fresh: try key("bbdb4cdbd309f1a1f2e1456967fe288cadd6f712d65dc7b7793d5e63da6b375b"))
    XCTAssertEqual(try b.read(try a.write(Data("Ludwig von Mises".utf8))), Data("Ludwig von Mises".utf8))
    XCTAssertEqual(try a.read(try b.write(Data("Murray Rothbard".utf8))), Data("Murray Rothbard".utf8))
    XCTAssertEqual(try b.read(try a.write(Data("F. A. Hayek".utf8))), Data("F. A. Hayek".utf8))
    XCTAssertEqual(a.transcript, h("c8e5f64e846193be2a834104c2a009868d6c9f3bd3c186299888b488b2f1f58e"))
    XCTAssertEqual(b.transcript, a.transcript)
    var (out, _) = try a.split(), (_, into) = try b.split()
    var sealed = try out.seal(Data("eins".utf8)), second = try out.seal(Data("zwei".utf8))
    XCTAssertEqual(try into.open(sealed), Data("eins".utf8))
    // The same record again, or a changed one, is refused.
    XCTAssertThrowsError(try into.open(sealed))
    second[0] ^= 1; sealed = second
    XCTAssertThrowsError(try into.open(sealed))
  }

  func testAChangedHandshakeFails() throws {
    for step in 0..<3 {
      var a = NoiseXX(starts: true, me: .init(), prologue: Data()), b = NoiseXX(starts: false, me: .init(), prologue: Data()), broke = false
      do {
        for i in 0..<3 {
          var m = try i % 2 == 0 ? a.write() : b.write()
          if i == step { m[m.count - 1] ^= 1 }
          _ = try i % 2 == 0 ? b.read(m) : a.read(m)
        }
      } catch { broke = true }
      XCTAssertTrue(broke, "\(step)")
    }
    // A key of zeros would make a secret everyone knows.
    var b = NoiseXX(starts: false, me: .init(), prologue: Data())
    XCTAssertThrowsError(try { _ = try b.read(Data(count: 32)); _ = try b.write() }())
  }

  func testTheCodeNeedsAllThree() {
    let t = Data(repeating: 1, count: 32), d = PairCode.nonce(), m = PairCode.nonce()
    let c = PairCode.digits(t, device: d, mac: m)
    XCTAssertEqual(c.count, 7); XCTAssertEqual(c.filter(\.isNumber).count, 6)
    XCTAssertEqual(c, PairCode.digits(t, device: d, mac: m))
    let others = Set((0..<40).map { _ in PairCode.digits(t, device: d, mac: PairCode.nonce()) })
    XCTAssertGreaterThan(others.count, 35)
  }

  func testMessagesComeBackAsTheyWere() throws {
    let s = StreamScreen(id: 7, name: "Studio Display ü", width: 5120, height: 2880, isMain: true)
    let mac: [FromMac] = [.state(.ready, [s, s]), .state(.locked, []), .format(.init(hevc: true, width: 1890, height: 1228, screen: 7, part: CGRect(x: 64, y: 0, width: 1280, height: 832), sets: [Data([1]), Data([2, 3]), Data([4])])),
      .frame(id: 9, key: true, data: Data([1, 2, 3])), .cursor(width: 1, height: 2, hotX: 3, hotY: 4, rgba: Data(count: 8)), .pong(5), .commitment(Data(count: 32)), .reveal(Data(count: 32)), .paired(true)]
    for m in mac { XCTAssertEqual(try FromMac(m.data), m); if m.data.count > 2, m != mac[3] { XCTAssertThrowsError(try FromMac(m.data.dropLast()), "\(m)") }; if m != mac[3] { XCTAssertThrowsError(try FromMac(m.data + [0])) } }
    let device: [FromDevice] = [.pointer(screen: 7, x: 12.5, y: 3, buttons: 5), .scroll(screen: 1, x: 1, y: 2, dx: -3, dy: 400, phase: 2, momentum: 0), .key(0x0100_20ac, down: true),
      .look(screen: 7, part: CGRect(x: 1, y: 2, width: 3, height: 4), glassWidth: 5, glassHeight: 6), .got(8), .wholePicture, .ping(9), .number(Data(count: 32)), .confirm(name: "iPad")]
    for m in device { XCTAssertEqual(try FromDevice(m.data), m); XCTAssertThrowsError(try FromDevice(m.data + [0])) }
  }

  func testNonsenseIsRefusedAndNeverCrashes() {
    for bad in [FromDevice.pointer(screen: 1, x: .nan, y: 0, buttons: 0).data, FromDevice.pointer(screen: 1, x: .infinity, y: 0, buttons: 0).data, FromDevice.look(screen: 1, part: CGRect(x: 0, y: 0, width: 0, height: 9), glassWidth: 1, glassHeight: 1).data, Data(), Data([200])] {
      XCTAssertThrowsError(try FromDevice(bad))
    }
    XCTAssertThrowsError(try FromMac(FromMac.cursor(width: 513, height: 1, hotX: 0, hotY: 0, rgba: Data(count: 513 * 4)).data))
    XCTAssertThrowsError(try FromMac(FromMac.format(.init(hevc: false, width: 9_000, height: 10, screen: 1, part: CGRect(x: 0, y: 0, width: 1, height: 1), sets: [Data([1]), Data([1])])).data))
    var g = SystemRandomNumberGenerator()
    for _ in 0..<20_000 {
      var d = Data((0..<Int.random(in: 1...90, using: &g)).map { _ in UInt8.random(in: 0...255, using: &g) })
      d[0] = UInt8.random(in: 1...8, using: &g); _ = try? FromMac(d)
      d[0] = UInt8.random(in: 33...41, using: &g); _ = try? FromDevice(d)
    }
  }

  /// Encoder and decoder of this machine together (the simulator has no fast HEVC: there it falls back).
  func testAPictureGoesThrough() async throws {
    for hevc in [true, false] {
      let e = try XCTUnwrap(Encoder(width: 640, height: 480, rate: 2e6, hevc: hevc))
      var b: CVPixelBuffer?
      CVPixelBufferCreate(nil, 640, 480, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &b)
      CVPixelBufferLockBaseAddress(b!, []); memset(CVPixelBufferGetBaseAddress(b!)!, 120, CVPixelBufferGetDataSize(b!)); CVPixelBufferUnlockBaseAddress(b!, [])
      let got = expectation(description: "codiert"), box = Hold<Encoder.Frame?>(nil)
      e.encode(b!, key: true) { box.value = $0; got.fulfill() }
      await fulfillment(of: [got], timeout: 5)
      let f = try XCTUnwrap(box.value, "hevc \(e.hevc)")
      XCTAssertTrue(f.key)
      let d = StreamDecoder()
      try d.use(.init(hevc: f.hevc, width: 640, height: 480, screen: 1, part: CGRect(x: 0, y: 0, width: 640, height: 480), sets: f.sets))
      XCTAssertEqual(try d.picture(f.data).width, 640)
    }
  }

  func testRubbishPicturesAreAnErrorNotACrash() {
    let d = StreamDecoder()
    XCTAssertThrowsError(try d.picture(Data([0, 0, 0, 1, 9])))
    for hevc in [true, false] {
      XCTAssertThrowsError(try d.use(.init(hevc: hevc, width: 640, height: 480, screen: 1, part: CGRect(x: 0, y: 0, width: 640, height: 480), sets: Array(repeating: Data(repeating: 0x42, count: 40), count: hevc ? 3 : 2))))
    }
  }

  // MARK: How much is sent

  /// A way with a rate and a delay, second by second in numbers only.
  private func run(rate: Double, delay: Double, seconds: Double, _ p: inout StreamPace, from t0: Double = 0) -> (sent: Double, worst: Double) {
    var t = t0, free = t0, id: UInt32 = UInt32(t0 * 1000) + 1, back: [(at: Double, id: UInt32, took: Double)] = [], bits = 0.0, worst = 0.0
    while t < t0 + seconds {
      t += 1.0 / 30
      while let f = back.first, f.at <= t { _ = p.answered(f.id, at: f.at); if t > t0 + seconds / 2 { worst = max(worst, f.took) }; back.removeFirst() }
      guard p.mayMake(at: t) else { continue }
      let bytes = Int(p.rate / 30 / 8)
      free = max(free, t) + Double(bytes * 8) / rate
      p.sent(id, bytes: bytes, at: t); back.append((free + delay, id, free + delay - t)); id += 1
      if t > t0 + seconds / 2 { bits += Double(bytes * 8) }
    }
    for f in back { _ = p.answered(f.id, at: f.at) }
    return (bits / (seconds / 2), worst)
  }
  func testTheRateFindsTheWayAndDoesNotFillIt() {
    for (rate, delay) in [(1e6, 0.5), (2e6, 0.3), (5e6, 0.15), (10e6, 0.05)] {
      var p = StreamPace()
      let r = run(rate: rate, delay: delay, seconds: 40, &p)
      XCTAssertGreaterThan(r.sent, rate * 0.5, "\(rate)"); XCTAssertLessThanOrEqual(r.sent, rate * 1.05, "\(rate)")
      XCTAssertLessThan(r.worst, delay + 0.8, "\(rate)")
    }
  }
  func testAWayThatGetsWorseIsFollowed() {
    var p = StreamPace()
    _ = run(rate: 10e6, delay: 0.05, seconds: 20, &p)
    let r = run(rate: 1e6, delay: 0.05, seconds: 20, &p, from: 100)
    XCTAssertLessThan(p.rate, 1.6e6); XCTAssertLessThan(r.worst, 1)
  }
  func testNothingIsMadeWhileNothingIsAnswered() {
    var p = StreamPace(), n = 0
    for i in 0..<300 { let t = Double(i) / 30; if p.mayMake(at: t) { n += 1; p.sent(UInt32(i), bytes: 9_000, at: t) } }
    XCTAssertLessThan(n, 20)
  }
  func testTheSizeFitsTheGlassAndTheWay() {
    let mac = CGSize(width: 3024, height: 1964), phone = CGSize(width: 1206, height: 800), pad = CGSize(width: 2752, height: 2064)
    XCTAssertLessThanOrEqual(StreamPace.size(part: mac, glass: phone, rate: 20e6, now: nil).width, 1_600)
    XCTAssertGreaterThan(StreamPace.size(part: mac, glass: pad, rate: 20e6, now: nil).width, 2_600)
    let slow = StreamPace.size(part: mac, glass: pad, rate: 5e5, now: nil)
    XCTAssertGreaterThanOrEqual(slow.width, 1_300); XCTAssertLessThan(slow.width, 2_000)
    // A little more or less is not worth a new start.
    XCTAssertEqual(StreamPace.size(part: mac, glass: pad, rate: 6e5, now: slow), slow)
    let s = StreamPace.size(part: CGSize(width: 333, height: 211), glass: pad, rate: 5e6, now: nil)
    XCTAssertEqual(s.width.truncatingRemainder(dividingBy: 2), 0); XCTAssertLessThanOrEqual(s.width, 334)
  }
}

private final class Book: DeviceBook, @unchecked Sendable {
  let me = NoiseXX.Private()
  private let l = NSLock(); private var d: [PairedDevice] = []
  var devices: [PairedDevice] { l.withLock { d } }
  func add(_ x: PairedDevice) -> Bool { l.withLock { d.append(x) }; return true }
  func remove(_ k: Data) { l.withLock { d.removeAll { $0.key == k } } }
}
/// Two screens, each in its own grey, a new picture every 50 ms.
private final class Greys: PictureSource, @unchecked Sendable {
  let screens = [StreamScreen(id: 1, name: "Links", width: 640, height: 480, isMain: true), StreamScreen(id: 2, name: "Rechts", width: 800, height: 600, isMain: false)]
  private let q = DispatchQueue(label: "greys"); private var timer: DispatchSourceTimer?
  func show(_ s: UInt32, part: CGRect, size: CGSize, picture: @escaping @Sendable (CVPixelBuffer, CGRect) -> Void) {
    q.async { [self] in
      timer?.cancel()
      let t = DispatchSource.makeTimerSource(queue: q); var n: Int32 = 0
      t.schedule(deadline: .now(), repeating: .milliseconds(50))
      t.setEventHandler {
        var b: CVPixelBuffer?
        CVPixelBufferCreate(nil, Int(size.width), Int(size.height), kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &b)
        CVPixelBufferLockBaseAddress(b!, []); n += 1
        memset(CVPixelBufferGetBaseAddress(b!)!, (s == 1 ? 60 : 180) + n % 8, CVPixelBufferGetDataSize(b!)); CVPixelBufferUnlockBaseAddress(b!, [])
        nonisolated(unsafe) let p = b!; picture(p, part)
      }
      timer = t; t.resume()
    }
  }
  func stop() { q.async { self.timer?.cancel(); self.timer = nil } }
  func cursor(fresh: Bool) -> FromMac? { nil }
}
private final class Hits: Hand, @unchecked Sendable {
  private let l = NSLock(); private var a: [String] = []
  var all: [String] { l.withLock { a } }
  func pointer(_ s: UInt32, _ p: CGPoint, buttons: UInt8) { l.withLock { a.append("\(s) \(Int(p.x)),\(Int(p.y)) \(buttons)") } }
  func scroll(_ s: UInt32, _ p: CGPoint, dx: Int, dy: Int, phase: UInt8, momentum: UInt8) {}
  func key(_ k: UInt32, down: Bool) { l.withLock { a.append("\(k) \(down)") } }
  func letGo() {}
}
private final class Hold<T>: @unchecked Sendable { private let l = NSLock(); private var v: T; init(_ v: T) { self.v = v }; var value: T { get { l.withLock { v } } set { l.withLock { v = newValue } } } }

@MainActor final class StreamSessionTests: XCTestCase {
  private let book = Book(), hits = Hits(), can = Hold(StreamServer.Ability.ready), status = Hold(StreamServer.Status())
  private var server: StreamServer?, mac: FakeMac!, s: RemoteSession!, port: UInt16 = 0
  private let login = MacLogin(user: "alex", password: "geheim")

  override func setUp() async throws {
    Tailnet.loopback = true
    for k in ["macScreenStream", "macScreenSaving"] { UserDefaults.standard.removeObject(forKey: k) }
    port = UInt16.random(in: 20_000...50_000)
    var plan = FakeMac.Plan(); plan.width = 640; plan.height = 480
    mac = try await FakeMac(plan)
    s = RemoteSession(); s.streamPort = port; s.canKeep = { true }; s.keepPin = { _, _ in }
  }
  override func tearDown() async throws { s.disconnect(); server?.shutDown(); mac.stop(); Tailnet.loopback = false; UserDefaults.standard.removeObject(forKey: "macScreenStream") }

  private func serve() async throws {
    let can = can, status = status
    let v = StreamServer(book: book, source: Greys(), hand: hits, port: port, ability: { can.value }, onStatus: { status.value = $0 })
    v.local = "127.0.0.1"; v.start(); server = v
    try await wait("Server") { status.value.address != nil }
  }
  private func pin() -> StreamPin { let k = NoiseXX.Private(); _ = book.add(PairedDevice(key: k.publicKey.rawRepresentation, name: "Test", since: .now)); return StreamPin(key: k, mac: book.me.publicKey.rawRepresentation) }
  private func wait(_ what: String, _ seconds: Double = 8, _ ok: () -> Bool) async throws {
    let end = Date.now + seconds
    while !ok() { guard .now < end else { return XCTFail("nicht: \(what), \(s.phase) \(s.way) \(String(describing: s.news))") }; try await Task.sleep(for: .milliseconds(10)) }
  }
  private var streams: Bool { s.way == .stream && s.phase == .connected && s.hasPicture }
  private var shares: Bool { s.way == .sharing && s.phase == .connected && s.hasPicture }

  func testPairedItStreamsWithoutALogin() async throws {
    try await serve()
    s.connect(host: "127.0.0.1", login: nil, pin: pin())
    try await wait("Stream") { streams }
    XCTAssertEqual(s.size, CGSize(width: 640, height: 480)); XCTAssertEqual(mac.greetings, 0)
    s.click(at: CGPoint(x: 10, y: 20), button: 1); s.key(RemoteKey.returnKey, with: [.command])
    try await wait("Eingaben") { hits.all == ["1 10,20 0", "1 10,20 1", "1 10,20 0", "65515 true", "65293 true", "65293 false", "65515 false"] }
    s.choose(stream: s.streams[1])
    try await wait("zweiter Bildschirm") { s.size == CGSize(width: 800, height: 600) }
    s.look(at: CGRect(x: 100, y: 100, width: 200, height: 150), need: 3)
    try await wait("Ausschnitt") { s.spot.map { $0.width < 500 && $0.contains(CGRect(x: 100, y: 100, width: 200, height: 150)) } == true }
  }

  func testLockedItGoesToScreenSharingAndBack() async throws {
    try await serve()
    s.connect(host: "127.0.0.1", port: mac.port, login: login, pin: pin())
    try await wait("Stream") { streams }
    can.value = .locked
    try await wait("Bildschirmfreigabe") { shares }
    XCTAssertNotNil(s.news)
    let n = hits.all.count
    s.key(RemoteKey.escape)
    XCTAssertEqual(hits.all.count, n)
    can.value = .ready
    try await wait("wieder Stream") { streams }
    XCTAssertNil(s.news)
  }

  func testLockedWithoutALoginSaysSo() async throws {
    can.value = .locked
    try await serve()
    s.connect(host: "127.0.0.1", login: nil, pin: pin())
    try await wait("sagt es") { s.phase == .failed(.streamLocked) }
  }

  func testTheProgramGoneIsScreenSharingAtOnce() async throws {
    let p = pin(), t = Date.now
    s.connect(host: "127.0.0.1", port: mac.port, login: login, pin: p)
    try await wait("Bildschirmfreigabe") { shares }
    XCTAssertLessThan(Date.now.timeIntervalSince(t), 3.5)
    s.disconnect()
    try await serve()
    s.connect(host: "127.0.0.1", port: mac.port, login: login, pin: p)
    try await wait("Stream") { streams }
    server?.giveUp()
    try await wait("Rückfall") { shares }
  }

  func testAnotherKeyThanTheMacsGetsNothing() async throws {
    try await serve()
    let p = pin()
    s.connect(host: "127.0.0.1", port: mac.port, login: login, pin: StreamPin(key: p.key, mac: Data(repeating: 3, count: 32)))
    try await wait("Bildschirmfreigabe") { shares }
    XCTAssertFalse(s.paired); XCTAssertNotNil(s.news); XCTAssertNil(status.value.watching)
  }

  func testStoppedOrTakenStaysOff() async throws {
    try await serve()
    let p = pin()
    s.connect(host: "127.0.0.1", port: mac.port, login: login, pin: p)
    try await wait("Stream") { streams }
    server?.stopWatching()
    try await wait("beendet") { s.phase == .failed(.streamStopped) }
    try await Task.sleep(for: .seconds(1))
    XCTAssertEqual(mac.greetings, 0); XCTAssertNil(status.value.watching)
    // Taken off the list while it is away: refused, and the login is what is left.
    server?.remove(p.key.publicKey.rawRepresentation)
    s.connect(host: "127.0.0.1", port: mac.port, login: login, pin: p)
    try await wait("Bildschirmfreigabe") { shares }
    XCTAssertFalse(s.paired)
  }

  func testPairingNeedsBothSides() async throws {
    try await serve()
    s.connect(host: "127.0.0.1", port: mac.port, login: login)
    try await wait("Bildschirmfreigabe") { shares }
    s.pair()
    try await wait("niemand wartet") { if case .note = s.news { true } else { false } }
    server?.openPairing()
    try await wait("offen") { status.value.asks }
    s.pair()
    try await wait("Code") { status.value.code != nil && s.news == .code(status.value.code!) }
    server?.confirmPairing()
    try await Task.sleep(for: .milliseconds(300))
    XCTAssertTrue(book.devices.isEmpty); XCTAssertFalse(s.paired)
    s.confirmPair()
    try await wait("Stream") { streams }
    XCTAssertEqual(book.devices.count, 1); XCTAssertTrue(s.paired)
    s.stream(false)
    try await wait("ausgeschaltet") { shares }
    s.stream(true)
    try await wait("an") { streams }
  }

  func testAwayAndBack() async throws {
    try await serve()
    s.connect(host: "127.0.0.1", port: mac.port, login: login, pin: pin())
    try await wait("Stream") { streams }
    s.leave()
    XCTAssertNil(s.picture); XCTAssertFalse(s.hasPicture)
    try await wait("Mac überträgt nicht mehr") { status.value.watching == nil }
    s.back()
    try await wait("wieder da") { streams }
  }
}
