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

  func mac(_ f: (inout FakeMac.Plan) -> Void = { _ in }) async throws -> FakeMac {
    var p = FakeMac.Plan(); f(&p)
    let m = try await FakeMac(p); macs.append(m); return m
  }
  func session(_ m: FakeMac, _ login: MacLogin? = nil, signedIn: (() -> Void)? = nil) -> RemoteSession {
    let s = RemoteSession(); sessions.append(s)
    s.connect(host: "127.0.0.1", port: m.port, login: login ?? right, signedIn: signedIn)
    return s
  }
  func wait(_ what: String, _ seconds: Double = 6, _ ok: @escaping @MainActor () -> Bool) async throws {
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

/// Stage 2: two screens, slow way, paste, unlock, mouse.
extension RemoteTests {
  private func start(_ f: (inout FakeMac.Plan) -> Void = { _ in }) async throws -> (FakeMac, RemoteSession) {
    let m = try await mac(f), s = session(m)
    try await wait("Bild") { s.hasPicture }
    return (m, s)
  }
  private static func rgba(_ w: Int, _ h: Int, _ screens: [CGRect]) -> Data {
    let i = UIGraphicsImageRenderer(size: CGSize(width: w, height: h), format: { let f = UIGraphicsImageRendererFormat(); f.scale = 1; f.opaque = true; return f }()).image { c in
      UIColor.black.setFill(); c.fill(CGRect(x: 0, y: 0, width: w, height: h))
      for (n, r) in screens.enumerated() {
        UIColor(red: 0.2, green: 0.4 + 0.3 * CGFloat(n), blue: 0.5, alpha: 1).setFill(); c.fill(r)
        UIColor.black.setFill(); c.fill(CGRect(x: r.midX - 90, y: r.midY - 60, width: 180, height: 120)) // a dark window
      }
    }.cgImage!
    var out = Data(count: w * h * 4)
    out.withUnsafeMutableBytes { p in
      let c = CGContext(data: p.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
      c.draw(i, in: CGRect(x: 0, y: 0, width: w, height: h))
    }
    return out
  }

  func testTellsTwoScreensApart() {
    // The MacBook (1512 × 982) with the wide one (3840 × 1200) beside and above it, at both scales.
    let cases: [(String, Int, Int, [CGRect], [String])] = [
      ("rechts", 5352, 1200, [CGRect(x: 0, y: 218, width: 1512, height: 982), CGRect(x: 1512, y: 0, width: 3840, height: 1200)], ["Links", "Rechts"]),
      ("links, mittig", 5352, 1200, [CGRect(x: 0, y: 0, width: 3840, height: 1200), CGRect(x: 3840, y: 100, width: 1512, height: 982)], ["Links", "Rechts"]),
      ("oben", 3840, 2182, [CGRect(x: 0, y: 0, width: 3840, height: 1200), CGRect(x: 1160, y: 1200, width: 1512, height: 982)], ["Oben", "Unten"]),
      ("volle Pixel", 6864, 1964, [CGRect(x: 0, y: 0, width: 3024, height: 1964), CGRect(x: 3024, y: 400, width: 3840, height: 1200)], ["Links", "Rechts"]),
    ]
    for (what, w, h, areas, names) in cases {
      var d = DisplaySplit()
      let found = d.look(at: Self.rgba(w, h, areas), width: w, height: h)
      XCTAssertEqual(found.map(\.name), names, what)
      for (f, a) in zip(found, areas) {
        for (x, y) in [(f.area.minX, a.minX), (f.area.minY, a.minY), (f.area.maxX, a.maxX), (f.area.maxY, a.maxY)] { XCTAssertEqual(x, y, accuracy: 16, "\(what) \(f.area)") }
      }
    }
    var one = DisplaySplit()
    XCTAssertEqual(one.look(at: Self.rgba(1512, 982, [CGRect(x: 0, y: 0, width: 1512, height: 982)]), width: 1512, height: 982), [])
    // All black (asleep), and a black corner that is no screen.
    var dark = DisplaySplit()
    XCTAssertEqual(dark.look(at: Self.rgba(1512, 982, []), width: 1512, height: 982), [])
  }

  func testOneScreenIsAllThatIsAskedFor() async throws {
    let (m, s) = try await start()
    let right = DisplaySplit.Screen(name: "Rechts", area: CGRect(x: 40, y: 8, width: 24, height: 32))
    s.choose(right)
    let ask = RFBClient.request(incremental: false, x: 40, y: 8, width: 24, height: 32)
    try await wait("nur der Teil") { m.input.range(of: ask) != nil }
    var b = Data(); b.append(Data(repeating: 9, count: 24 * 32 * 4))
    m.say(FakeMac.update([FakeMac.rect(40, 8, 24, 32, 0, b)]))
    try await wait("Ausschnitt") { s.size == CGSize(width: 24, height: 32) }
    s.click(at: CGPoint(x: 1, y: 2), button: 1)
    try await wait("Klick dort") { m.input.range(of: Data([5, 1, 0, 41, 0, 10])) != nil }
    XCTAssertNotNil(m.input.range(of: RFBClient.request(incremental: true, x: 40, y: 8, width: 24, height: 32)))
    // The other screen is unplugged: back to everything.
    m.say(FakeMac.update([FakeMac.rect(0, 0, 50, 48, -223)]))
    try await wait("wieder alles") { s.size == CGSize(width: 50, height: 48) && s.chosen == nil }
  }

  func testSparingAsksForFewerColours() async throws {
    UserDefaults.standard.removeObject(forKey: "macScreenLow")
    let (m, s) = try await start { $0.first = FakeMac.update([FakeMac.rect(0, 0, 8, 8, 0, Data(count: 8 * 8 * 4))]) }
    m.change { $0.first = FakeMac.update([FakeMac.rect(0, 0, 8, 8, 0, Data(count: 8 * 8 * 2))]) }
    defer { UserDefaults.standard.removeObject(forKey: "macScreenLow") }
    s.setLow(true)
    try await wait("neu verbunden") { m.tries == 2 && s.phase == .connected }
    let was = m.input.count
    XCTAssertLessThan(m.input.count - was, 100)
    try await Task.sleep(for: .milliseconds(300))
    XCTAssertEqual(s.phase, .connected)
  }

  func testPasteTypesEveryCharacterInOrder() async throws {
    let (m, s) = try await start()
    s.paste("aß\r\n\u{7}z")
    var want = Data()
    let key = { (d: UInt8, k: UInt32) in want += Data([4, d, 0, 0]); want.appendUInt32BE(k) }
    for k: UInt32 in [0x61, 0xdf] { key(1, k); key(0, k) }
    key(1, 0xffe1); key(1, 0xff0d); key(0, 0xff0d); key(0, 0xffe1); key(1, 0x7a); key(0, 0x7a)
    try await wait("Text") { m.input.range(of: want) != nil }
  }

  func testUnlockTypesThePasswordOnce() async throws {
    let (m, s) = try await start()
    s.tap(.command) // must not hang on the password
    s.unlock()
    var want = Data()
    for k in "geheim".unicodeScalars.map(\.value) + [0xff0d] { for d: UInt8 in [1, 0] { want += Data([4, d, 0, 0]); want.appendUInt32BE(k) } }
    try await wait("Passwort") { m.input.range(of: want) != nil }
    // Left in between: nothing is typed.
    let (m2, s2) = try await start()
    s2.unlock(); s2.leave()
    try await Task.sleep(for: .seconds(1.6))
    XCTAssertNil(m2.input.range(of: want))
  }

  func testTheMouse() async throws {
    let (m, s) = try await start()
    let v = RemoteCanvasView(session: s, controller: CanvasController()); v.frame = CGRect(x: 0, y: 0, width: 640, height: 480); v.layoutIfNeeded()
    v.point(at: CGPoint(x: 100, y: 50)); v.button(4, with: [.option]); v.point(at: CGPoint(x: 200, y: 50)); v.button(0)
    let want = Data([5, 0, 0, 10, 0, 5, 4, 1, 0, 0, 0, 0, 0xff, 0xe7, 5, 4, 0, 10, 0, 5, 5, 4, 0, 20, 0, 5, 5, 0, 0, 20, 0, 5, 4, 0, 0, 0, 0, 0, 0xff, 0xe7])
    try await wait("Maus") { m.input.range(of: want) != nil }
  }

  // MARK: Screen Sharing that is not ready yet (seen on the real MacBook right after it was switched on)

  private func impatient(_ m: FakeMac) -> RemoteSession {
    let s = RemoteSession(); sessions.append(s); s.greeting = 0.4
    s.connect(host: "127.0.0.1", port: m.port, login: right); return s
  }
  func testNoListOfSignInsIsTriedAgain() async throws {
    for hangsUp in [false, true] {
      let m = try await mac { $0.stalls = 2; $0.hangsUp = hangsUp }, s = impatient(m)
      try await wait("meldet es") { s.waits && s.phase == .connecting }
      try await wait("Bild") { s.hasPicture }
      XCTAssertEqual(m.greetings, 3); XCTAssertEqual(m.tries, 1); XCTAssertFalse(s.waits)
    }
  }
  func testNeverReadyEndsWithClearWordsAndNoLogin() async throws {
    let m = try await mac { $0.stalls = 99 }, s = impatient(m)
    try await wait("Ende", 10) { s.phase == .failed(.notReady) }
    XCTAssertEqual(m.greetings, 3); XCTAssertEqual(m.tries, 0); XCTAssertEqual(m.sent, 12)
    XCTAssertTrue(RemoteFault.notReady.text.contains("nicht gesendet"))
    // Given up by hand while it waits: nothing goes on.
    let m2 = try await mac { $0.stalls = 99 }, s2 = impatient(m2)
    try await wait("wartet") { s2.waits }
    s2.disconnect(); let n = m2.greetings
    try await Task.sleep(for: .seconds(1.8))
    XCTAssertEqual(m2.greetings, n); XCTAssertEqual(s2.phase, .idle)
  }

  // MARK: Apple Pencil

  private func place(_ b: UInt8, _ x: Int, _ y: Int) -> Data { Data([5, b, UInt8(x >> 8), UInt8(x & 255), UInt8(y >> 8), UInt8(y & 255)]) }
  private func canvas(_ s: RemoteSession) -> RemoteCanvasView {
    let v = RemoteCanvasView(session: s, controller: CanvasController()); v.frame = CGRect(x: 0, y: 0, width: 640, height: 480); v.layoutIfNeeded(); return v
  }

  func testPencilTapIsOneClickAndTremblingIsNoDrag() {
    var p = PencilStroke()
    XCTAssertEqual(p.began(CGPoint(x: 50, y: 50), at: 1), [.press(CGPoint(x: 50, y: 50))])
    XCTAssertEqual(p.went([CGPoint(x: 51, y: 50), CGPoint(x: 52, y: 51)]), [])
    XCTAssertEqual(p.ended([CGPoint(x: 51, y: 51)], at: 1.1), [.release, .clicked])
    // The second tap of a double tap takes the first one's place; later or farther away it has its own.
    XCTAssertEqual(p.began(CGPoint(x: 58, y: 54), at: 1.3), [.press(CGPoint(x: 50, y: 50))])
    _ = p.ended([], at: 1.35)
    XCTAssertEqual(p.began(CGPoint(x: 58, y: 54), at: 3), [.press(CGPoint(x: 58, y: 54))])
    _ = p.ended([], at: 3.05)
    XCTAssertEqual(p.began(CGPoint(x: 90, y: 54), at: 3.2), [.press(CGPoint(x: 90, y: 54))])
  }

  func testPencilLineKeepsEveryPoint() {
    var p = PencilStroke(); _ = p.began(.zero, at: 1)
    let line = (1...400).map { CGPoint(x: Double($0) * 0.7, y: Double($0) * 0.3) }
    var out: [PencilStroke.Step] = []
    for i in stride(from: 0, to: 400, by: 4) { out += p.went(Array(line[i..<i + 4])) }
    out += p.ended([], at: 2)
    XCTAssertEqual(out, line.map(PencilStroke.Step.move) + [.release])
  }

  func testThePalmDoesNothing() async throws {
    var p = PencilStroke()
    XCTAssertFalse(p.ignoresFingers(at: 1))
    _ = p.began(.zero, at: 1); XCTAssertTrue(p.ignoresFingers(at: 9))
    _ = p.ended([], at: 9); XCTAssertTrue(p.ignoresFingers(at: 9.3)); XCTAssertFalse(p.ignoresFingers(at: 9.5))
    // On the canvas: a held finger (the palm) ends without a click when the tip lands.
    let (m, s) = try await start(); let v = canvas(s)
    v.perform(.holdBegan(CGPoint(x: 300, y: 300)), on: .touch)
    v.pencilDown(at: CGPoint(x: 100, y: 50), time: 1)
    XCTAssertTrue(v.ignoresFingers(at: 1.1))
    v.pencilUp([], time: 1.1)
    try await wait("Klick") { m.input.range(of: self.place(1, 10, 5)) != nil }
    XCTAssertNil(m.input.range(of: Data([5, 4])))
  }

  func testPencilLandsExactlyAlsoZoomed() async throws {
    let (m, s) = try await start(); let v = canvas(s)
    v.pencilDown(at: CGPoint(x: 105, y: 205), time: 1); v.pencilWent([CGPoint(x: 155, y: 205), CGPoint(x: 255, y: 305)]); v.pencilUp([], time: 1.5)
    try await wait("Ziehen") { m.input.range(of: self.place(0, 10, 20) + self.place(1, 10, 20) + self.place(1, 15, 20) + self.place(1, 25, 30) + self.place(0, 25, 30)) != nil }
    // Twice as large around the point (320, 240) = pixel (32, 24): 20 points are one pixel.
    v.perform(.pinchBegan(CGPoint(x: 320, y: 240)), on: .touch); v.perform(.pinchMoved(scale: 2, center: CGPoint(x: 320, y: 240)), on: .touch); v.perform(.pinchEnded, on: .touch)
    v.pencilDown(at: CGPoint(x: 331, y: 251), time: 5); v.pencilWent([CGPoint(x: 431, y: 151)]); v.pencilUp([], time: 5.5)
    try await wait("gezoomt") { m.input.range(of: self.place(1, 32, 24) + self.place(1, 37, 19) + self.place(0, 37, 19)) != nil }
  }

  func testPencilOnTheSecondScreen() async throws {
    let (m, s) = try await start(); let v = canvas(s)
    s.choose(.init(name: "Rechts", area: CGRect(x: 40, y: 8, width: 24, height: 18)))
    m.say(FakeMac.update([FakeMac.rect(40, 8, 24, 18, 0, Data(repeating: 9, count: 24 * 18 * 4))]))
    try await wait("Ausschnitt") { s.size == CGSize(width: 24, height: 18) }
    v.setNeedsLayout(); v.layoutIfNeeded()
    // 640 / 24 points per pixel: (100, 100) is pixel (3, 3) of that screen.
    v.pencilDown(at: CGPoint(x: 100, y: 100), time: 1); v.pencilUp([], time: 1.05)
    try await wait("dort") { m.input.range(of: self.place(1, 43, 11) + self.place(0, 43, 11)) != nil }
  }

  func testPencilRightClickAndLeaving() async throws {
    let (m, s) = try await start(); let v = canvas(s)
    v.secondary(at: CGPoint(x: 205, y: 105))
    try await wait("Rechtsklick") { m.input.range(of: self.place(4, 20, 10) + self.place(0, 20, 10)) != nil }
    // Not while the tip draws; and the app leaving lets the button go.
    v.pencilDown(at: CGPoint(x: 105, y: 55), time: 9); v.secondary(at: nil); s.cover(true)
    try await wait("los") { m.input.range(of: self.place(1, 10, 5) + self.place(0, 10, 5)) != nil }
    v.pencilWent([CGPoint(x: 300, y: 300)])
    try await Task.sleep(for: .milliseconds(100))
    XCTAssertNil(m.input.range(of: place(1, 30, 30)))
  }

  // MARK: Slow network, turning

  /// The picture comes in crumbs with gaps, as over a bad relay; input goes out meanwhile, and nothing is given up.
  func testASlowNetworkStillGetsThere() async throws {
    let (m, s) = try await start()
    var n = 0; let old = s.onPicture; s.onPicture = { n += 1; old?() }
    let d = FakeMac.update([FakeMac.rect(0, 0, 64, 48, 0, Data(repeating: 0x40, count: 64 * 48 * 4))])
    let step = d.count / 40 + 1
    for i in stride(from: 0, to: d.count, by: step) {
      m.say(d[i..<min(i + step, d.count)]); try await Task.sleep(for: .milliseconds(60))
      if i == step * 20 { s.click(at: CGPoint(x: 7, y: 9), button: 1) }
    }
    try await wait("Bild") { n > 0 }
    XCTAssertNotNil(m.input.range(of: place(1, 7, 9))); XCTAssertEqual(s.phase, .connected); XCTAssertEqual(m.tries, 1)
  }

  /// Cut in the middle of a picture: the half is dropped, the next connection starts clean.
  func testCutInTheMiddleOfAPicture() async throws {
    let (m, s) = try await start()
    let d = FakeMac.update([FakeMac.rect(0, 0, 64, 48, 0, Data(count: 64 * 48 * 4))])
    m.say(d.prefix(d.count / 2)); try await Task.sleep(for: .milliseconds(80)); m.cut()
    try await wait("neu") { m.tries == 2 && s.phase == .connected }
    s.click(at: CGPoint(x: 3, y: 4), button: 1)
    try await wait("Klick") { m.input.range(of: self.place(1, 3, 4)) != nil }
  }

  /// Turned: a click still lands where the picture shows it.
  func testTurningKeepsThePlace() async throws {
    let (m, s) = try await start(); let v = canvas(s)
    v.frame = CGRect(x: 0, y: 0, width: 480, height: 640); v.layoutIfNeeded()
    // 7.5 points a pixel, the picture 360 high from y = 140.
    v.perform(.tap(CGPoint(x: 79, y: 219), fingers: 1), on: .touch)
    try await wait("hoch") { m.input.range(of: self.place(1, 10, 10)) != nil }
    v.frame = CGRect(x: 0, y: 0, width: 640, height: 480); v.layoutIfNeeded()
    try await Task.sleep(for: .milliseconds(500))
    v.perform(.tap(CGPoint(x: 205, y: 305), fingers: 1), on: .touch)
    try await wait("quer") { m.input.range(of: self.place(1, 20, 30)) != nil }
  }

  /// How long one whole picture of both screens takes from the wire to the view.
  func testABigPictureIsQuick() async throws {
    let t0 = Date.now
    let (_, s) = try await start { $0.width = 6864; $0.height = 1964 }
    XCTAssertEqual(s.size, CGSize(width: 6864, height: 1964))
    print("grosses Bild: \(Date.now.timeIntervalSince(t0)) s")
    XCTAssertLessThan(Date.now.timeIntervalSince(t0), 6)
  }
}
