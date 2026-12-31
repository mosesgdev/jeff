// The Mac's screen (Jeff/Remote): sign-in, picture, input, what a broken or hostile server sends, the states and the way
// through the tailnet. All against FakeMac on this machine; the real Mac is Alex's own test.
import Network
import SwiftUI
import XCTest
@testable import Jeff

@MainActor final class RemoteTests: XCTestCase {
  private let right = MacLogin(user: "alex", password: "geheim")
  private var macs: [FakeMac] = [], sessions: [RemoteSession] = []

  override func setUp() async throws { Tailnet.loopback = true }
  override func tearDown() async throws {
    sessions.forEach { $0.disconnect() }; macs.forEach { $0.stop() }; sessions = []; macs = []
    Tailnet.loopback = false
  }

  private func mac(_ f: (inout FakeMac.Plan) -> Void = { _ in }) async throws -> FakeMac {
    var p = FakeMac.Plan(); f(&p)
    let m = try await FakeMac(p); macs.append(m); return m
  }
  private func session(_ m: FakeMac, _ login: MacLogin? = nil, signedIn: (() -> Void)? = nil) -> RemoteSession {
    let s = RemoteSession(); sessions.append(s)
    s.connect(host: "127.0.0.1", port: m.port, login: login ?? right, signedIn: signedIn)
    return s
  }
  private func wait(_ what: String, _ seconds: Double = 6, _ ok: () -> Bool) async throws {
    let end = Date.now + seconds
    while !ok() { guard .now < end else { return XCTFail("nicht: \(what)") }; try await Task.sleep(for: .milliseconds(10)) }
  }
  private func fault(_ f: (inout FakeMac.Plan) -> Void) async throws -> RemoteFault? {
    let s = session(try await mac(f))
    try await wait("Fehler") { if case .failed = s.phase { true } else { false } }
    if case .failed(let e) = s.phase { return e }
    return nil
  }

  // MARK: Picture and input

  func testSignsInAndShowsThePicture() async throws {
    let m = try await mac(); var kept = 0
    let s = session(m) { kept += 1 }
    try await wait("Bild") { s.hasPicture }
    XCTAssertEqual(s.phase, .connected); XCTAssertEqual(kept, 1)
    XCTAssertEqual(s.size, CGSize(width: 64, height: 48))
    XCTAssertEqual((s.picture?.image.dataProvider?.data as Data?)?.prefix(4), Data([255, 0, 0, 255]))
  }

  /// The view asks `open` before the login and must hear when it turns true, or the sign-in form stays up.
  func testTheScreenHearsThatTheLoginWorked() async throws {
    let s = RemoteSession()
    let heard = expectation(description: "open")
    withObservationTracking { XCTAssertFalse(s.open) } onChange: { heard.fulfill() }
    s.demo(.connected, .init(image: UIGraphicsImageRenderer(size: CGSize(width: 8, height: 8)).image { _ in }.cgImage!, size: CGSize(width: 8, height: 8)))
    await fulfillment(of: [heard], timeout: 1)
    XCTAssertTrue(s.open)
  }

  func testInputOnTheWire() async throws {
    let m = try await mac(), s = session(m)
    try await wait("Bild") { s.hasPicture }
    s.click(at: CGPoint(x: 5, y: 6), button: 1)
    s.click(at: CGPoint(x: 900, y: -3), button: 4) // never outside the screen
    s.type("ü€\n")
    s.tap(.command); s.key(RemoteKey.tab)
    s.key(RemoteKey.escape) // the modifier counted once
    let pointer = { (b: UInt8, x: UInt8, y: UInt8) in Data([5, b, 0, x, 0, y]) }
    let key = { (d: UInt8, k: UInt32) -> Data in var m = Data([4, d, 0, 0]); m.appendUInt32BE(k); return m }
    var want = pointer(0, 5, 6) + pointer(1, 5, 6) + pointer(0, 5, 6) + pointer(0, 63, 0) + pointer(4, 63, 0) + pointer(0, 63, 0)
    for k: UInt32 in [0xfc, 0x0100_20ac, 0xff0d] { want += key(1, k) + key(0, k) }
    want += key(1, 0xffeb) + key(1, 0xff09) + key(0, 0xff09) + key(0, 0xffeb) + key(1, 0xff1b) + key(0, 0xff1b)
    try await wait("Eingaben") { m.input.range(of: want) != nil }
  }

  func testDragHoldsTheModifier() async throws {
    let m = try await mac(), s = session(m)
    try await wait("Bild") { s.hasPicture }
    s.tap(.shift); s.press(1, at: CGPoint(x: 1, y: 1)); s.move(to: CGPoint(x: 9, y: 1), buttons: 1); s.release(at: CGPoint(x: 9, y: 1))
    let want = Data([4, 1, 0, 0, 0, 0, 0xff, 0xe1, 5, 1, 0, 1, 0, 1, 5, 1, 0, 9, 0, 1, 5, 0, 0, 9, 0, 1, 4, 0, 0, 0, 0, 0, 0xff, 0xe1])
    try await wait("Ziehen") { m.input.range(of: want) != nil }
    XCTAssertEqual(s.modifiers.active, [])
  }

  // MARK: Sign-in

  func testWrongPasswordIsTriedOnce() async throws {
    let m = try await mac(); var kept = false
    let s = session(m, MacLogin(user: "alex", password: "falsch")) { kept = true }
    try await wait("abgelehnt") { s.phase == .failed(.login) }
    try await Task.sleep(for: .milliseconds(900))
    XCTAssertEqual(m.tries, 1); XCTAssertFalse(kept)
  }
  func testOnlyAMacGetsTheLogin() async throws {
    var m = try await mac { $0.greeting = "RFB 003.008\n" }
    var s = session(m)
    try await wait("kein Mac") { s.phase == .failed(.notAMac) }
    XCTAssertEqual(m.sent, 0)
    // No way without the Mac's own sign-in: neither "none" (1) nor a VNC password (2).
    m = try await mac { $0.types = [1, 2] }; s = session(m)
    try await wait("keine Mac-Anmeldung") { s.phase == .failed(.notAMac) }
    XCTAssertEqual(m.sent, 12); XCTAssertEqual(m.tries, 0)
  }
  func testAWeakKeyGetsNoPassword() async throws {
    let m = try await mac { $0.bits = 1024 }, s = session(m)
    try await wait("schwacher Schlüssel") { s.phase == .failed(.broken) }
    XCTAssertEqual(m.tries, 0)
  }
  func testRefused() async throws { let f = try await fault { $0.types = [] }; XCTAssertEqual(f, .refused) }
  func testTooLong() async throws {
    let m = try await mac(), s = session(m, MacLogin(user: "alex", password: String(repeating: "ä", count: 32)))
    try await wait("zu lang") { s.phase == .failed(.loginTooLong) }
    XCTAssertEqual(m.sent, 0)
  }
  func testTheLoginNeverPrints() {
    let l = MacLogin(user: "alex", password: "geheim")
    var d = ""; dump(l, to: &d); dump(Optional([l]), to: &d)
    for t in ["\(l)", String(reflecting: l), String(describing: Optional(l)), d] { XCTAssertFalse(t.contains("geheim") || t.contains("alex"), t) }
  }

  // MARK: A broken or hostile server

  func testBadData() async throws {
    var huge = Data(); huge.appendUInt32BE(0xffff_ffff)
    var junk = Data(); junk.appendUInt32BE(4); junk.append(contentsOf: [1, 2, 3, 4])
    var clip = Data([3, 0, 0, 0]); clip.appendUInt32BE(0xffff_fff0)
    let cases: [(String, Data)] = [
      ("Rechteck ausserhalb", FakeMac.update([FakeMac.solid(1, 0, 64, 48, [0, 0, 255])])),
      ("roh, riesig", FakeMac.update([FakeMac.rect(0, 0, 65_535, 65_535, 0)])),
      ("Kopie von ausserhalb", FakeMac.update([FakeMac.rect(0, 0, 64, 48, 1, Data([0, 9, 0, 9]))])),
      ("Länge riesig", FakeMac.update([FakeMac.rect(0, 0, 64, 48, 16, huge)])),
      ("kein zlib", FakeMac.update([FakeMac.rect(0, 0, 64, 48, 16, junk)])),
      ("kein zlib, Art 6", FakeMac.update([FakeMac.rect(0, 0, 64, 48, 6, junk)])),
      ("unbekannte Art", FakeMac.update([FakeMac.rect(0, 0, 64, 48, 7)])),
      ("Zeiger riesig", FakeMac.update([FakeMac.rect(0, 0, 9_000, 9_000, -239)])),
      ("Bildschirm null", FakeMac.update([FakeMac.rect(0, 0, 0, 0, -223)])),
      ("Bildschirm riesig", FakeMac.update([FakeMac.rect(0, 0, 16_000, 16_000, -223)])),
      ("Zwischenablage riesig", clip), ("unbekannte Nachricht", Data([99])),
    ]
    for (what, bytes) in cases {
      let f = try await fault { $0.first = bytes }
      XCTAssertEqual(f, .broken, what)
    }
    for (w, h) in [(0, 0), (16_384, 16_384), (65_535, 65_535)] as [(UInt16, UInt16)] {
      let f = try await fault { $0.width = w; $0.height = h; $0.first = Data() }
      XCTAssertEqual(f, .broken, "\(w) × \(h)")
    }
    let name = try await fault { $0.nameLength = 0xffff_ffff }
    XCTAssertEqual(name, .broken)
  }

  /// A small zlib stream that would unpack to far more than the rectangle holds.
  func testBombStopsEarly() throws {
    let bomb = try ZlibFixture().compress(Data(count: 60_000_000))
    XCTAssertLessThan(bomb.count, 200_000)
    XCTAssertThrowsError(try ZRLEDecoder().decode(bomb, width: 64, height: 64, format: .fullColor))
  }

  func testRandomBytesNeverCrash() async throws {
    var g = SystemRandomNumberGenerator()
    for i in 0..<60 {
      var d = Data((0..<Int.random(in: 1...400, using: &g)).map { _ in UInt8.random(in: 0...255, using: &g) })
      if i % 2 == 0 { // a believable start, then nonsense
        d = FakeMac.update([FakeMac.rect(0, 0, 64, 48, [0, 1, 6, 16, -239].randomElement()!, d)], count: 3)
      }
      // The connection ends after it, so a client that waits for more is not stuck.
      let m = try await mac { $0.first = d; $0.drops = true }, s = session(m)
      try await wait("Ende \(d.base64EncodedString())") { [.failed(.broken), .failed(.lost), .again].contains(s.phase) }
      s.disconnect(); m.stop()
    }
  }

  // MARK: States

  func testNothingListens() async throws {
    let m = try await mac(); m.stop()
    let s = session(m)
    try await wait("aus") { s.phase == .failed(.sharingOff) }
  }

  func testComesBackAfterADrop() async throws {
    let m = try await mac(), s = session(m)
    try await wait("Bild") { s.hasPicture }
    m.cut()
    try await wait("weg") { s.phase == .again }
    XCTAssertTrue(s.hasPicture); XCTAssertTrue(s.open)
    try await wait("wieder da") { s.phase == .connected }
    XCTAssertEqual(m.tries, 2)
  }

  func testAPasswordChangedMeanwhileEndsIt() async throws {
    let m = try await mac(), s = session(m)
    try await wait("Bild") { s.hasPicture }
    m.change { $0.password = "neu" }; m.cut()
    try await wait("abgelehnt") { s.phase == .failed(.login) }
    XCTAssertFalse(s.open); XCTAssertNil(s.picture)
  }

  func testBackgroundEndsTheConnection() async throws {
    let m = try await mac(), s = session(m)
    try await wait("Bild") { s.hasPicture }
    s.cover(true); XCTAssertTrue(s.covered)
    s.leave()
    XCTAssertNil(s.picture); XCTAssertEqual(s.phase, .again)
    try await Task.sleep(for: .milliseconds(700))
    XCTAssertEqual(m.tries, 1, "im Hintergrund keine Verbindung")
    s.back()
    try await wait("wieder da") { s.phase == .connected && s.hasPicture }
    XCTAssertFalse(s.covered)
    s.leave(); s.back(now: .now + RemoteSession.away + 1)
    XCTAssertEqual(s.phase, .idle)
  }

  func testLeavingEndsEverything() async throws {
    let m = try await mac(), s = session(m)
    try await wait("Bild") { s.hasPicture }
    s.disconnect()
    XCTAssertEqual(s.phase, .idle); XCTAssertNil(s.picture)
    XCTAssertFalse(UIApplication.shared.isIdleTimerDisabled)
    try await Task.sleep(for: .milliseconds(700))
    XCTAssertEqual(m.tries, 1); XCTAssertEqual(s.phase, .idle)
  }

  // MARK: Tailnet

  func testAddresses() {
    for a in ["100.64.0.1", "100.127.255.254", "100.89.1.2%utun4", "fd7a:115c:a1e0::1"] { XCTAssertTrue(Tailnet.isAddress(a), a) }
    for a in ["100.63.0.1", "100.128.0.1", "192.168.1.5", "127.0.0.1", "8.8.8.8", "fd00::1", "::ffff:100.64.0.1", "mac", ""] { XCTAssertFalse(Tailnet.isAddress(a), a) }
  }
  func testOnlyThroughTheTunnel() {
    let ok = Tailnet.Path(remote: "100.89.0.1", local: "100.70.0.2", interface: "utun3")
    XCTAssertEqual(Tailnet.decide([ok], tunnel: true), .ok("100.89.0.1"))
    XCTAssertEqual(Tailnet.decide([ok], tunnel: false), .off)
    XCTAssertEqual(Tailnet.decide([], tunnel: true), .unknown)
    let bad = [Tailnet.Path(remote: "100.89.0.1", local: "100.70.0.2", interface: "pdp_ip0"), // a carrier's own 100.64/10
               Tailnet.Path(remote: "100.89.0.1", local: "10.0.0.2", interface: "utun3"), // another VPN
               Tailnet.Path(remote: "100.89.0.1", local: nil, interface: nil), Tailnet.Path(remote: "192.168.1.9", local: "192.168.1.4", interface: "en0")]
    for b in bad { XCTAssertEqual(Tailnet.decide([b], tunnel: true), .outside); XCTAssertEqual(Tailnet.decide([ok, b], tunnel: true), .outside) }
  }
  func testLoopbackIsOnlyForTests() async {
    Tailnet.loopback = false
    let r = await Tailnet.route(to: "127.0.0.1", port: 5900)
    XCTAssertTrue([.off, .outside].contains(r), "\(r)")
    XCTAssertFalse(Tailnet.allows(remote: "127.0.0.1", local: "127.0.0.1"))
  }

  /// Against a real Mac in the tailnet, by hand (TEST_RUNNER_MAC=100.…): the way is found and accepted. Never signs in.
  func testTheWayToARealMac() async throws {
    guard let mac = ProcessInfo.processInfo.environment["MAC"] else { throw XCTSkip("nur von Hand") }
    Tailnet.loopback = false
    let r = await Tailnet.route(to: mac, port: 5900)
    XCTAssertEqual(r, .ok(mac))
    let c = NWConnection(host: NWEndpoint.Host(mac), port: 5900, using: .tcp); defer { c.cancel() }
    c.start(queue: .main)
    try await wait("Verbindung") { c.state == .ready }
    XCTAssertTrue(Tailnet.allows(remote: RFBClient.address(c.currentPath?.remoteEndpoint), local: RFBClient.address(c.currentPath?.localEndpoint)))
  }
}
