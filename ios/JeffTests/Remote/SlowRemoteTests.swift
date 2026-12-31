// The Mac's screen over a slow way: what is asked for, in which size, and that input still lands. Against a desk that answers
// like macOS' own Screen Sharing (SlowMac.swift); whether the real one does the same only a signed-in connection can show.
import XCTest
@testable import Jeff

final class RemoteLinkTests: XCTestCase {
  private let desk = CGRect(x: 0, y: 0, width: 3024, height: 1964)
  private func aim(_ seen: CGRect? = nil, _ shown: CGRect? = nil, need: CGFloat, slow: Bool, scales: Bool = true, now: PictureAim = PictureAim()) -> PictureAim {
    PictureAim.choose(shown: shown ?? desk, seen: seen ?? shown ?? desk, need: need, slow: slow, scales: scales, now: now)
  }

  func testHowSmallAndWhichPart() {
    // Fast: as fine as the glass, an iPad nearly all of it, a phone held upright half.
    XCTAssertEqual(aim(need: 0.91, slow: false), PictureAim(level: 1, area: desk))
    XCTAssertEqual(aim(need: 0.4, slow: false), PictureAim(level: 2, area: desk))
    // Slow: half; both screens a third.
    XCTAssertEqual(aim(need: 0.91, slow: true), PictureAim(level: 2, area: desk))
    XCTAssertEqual(aim(nil, CGRect(x: 0, y: 0, width: 6864, height: 1964), need: 0.4, slow: true).level, 3)
    // Zoomed to a quarter: sharp, and only that with some edge.
    let quarter = CGRect(x: 700, y: 500, width: 1512, height: 982)
    let a = aim(quarter, need: 1.8, slow: true, now: PictureAim(level: 2, area: desk))
    XCTAssertEqual(a.level, 1); XCTAssertTrue(a.area.contains(quarter)); XCTAssertLessThan(a.area.width * a.area.height, desk.width * desk.height * 0.45)
    // A small step within the edge asks for nothing; out of it does.
    XCTAssertEqual(aim(quarter.offsetBy(dx: 60, dy: 40), need: 1.8, slow: true, now: a), a)
    XCTAssertNotEqual(aim(quarter.offsetBy(dx: 600, dy: 0), need: 1.8, slow: true, now: a).area, a.area)
    // A Mac that does not scale, and never outside the chosen screen.
    XCTAssertEqual(aim(need: 0.4, slow: true, scales: false).level, 1)
    let right = CGRect(x: 3024, y: 400, width: 3840, height: 1200)
    XCTAssertTrue(right.contains(aim(CGRect(x: 3024, y: 400, width: 900, height: 600), right, need: 2, slow: true).area))
    XCTAssertEqual(PictureAim.size(3024, 1964, 2).h, 982); XCTAssertEqual(PictureAim.size(6864, 1965, 2).h, 983); XCTAssertEqual(PictureAim.size(6864, 1964, 3).h, 655)
  }

  func testSlowSoonFastOnlyAfterAWhile() {
    var m = LinkMeter()
    m.greeted(in: 0.4); m.greeted(in: 0.15)
    XCTAssertTrue(m.slow); XCTAssertEqual(m.delay, 0.15)
    m.system(0.0002); XCTAssertEqual(m.delay, 0.15) // no real way is that short
    m.system(0.008); m.filled(4_000_000, in: 0.5)
    XCTAssertFalse(m.judge(at: 10)); XCTAssertFalse(m.judge(at: 17)); XCTAssertTrue(m.judge(at: 18.5)); XCTAssertFalse(m.slow)
    // The device's Wi-Fi naps for a moment: nothing turns.
    m.system(0.09); XCTAssertFalse(m.judge(at: 20)); XCTAssertFalse(m.judge(at: 23)); m.system(0.008); XCTAssertFalse(m.judge(at: 24)); m.system(0.09); XCTAssertFalse(m.judge(at: 26))
    m.system(0.008); XCTAssertFalse(m.judge(at: 27)); for _ in 0..<6 { m.filled(200_000, in: 0.5) }
    XCTAssertFalse(m.judge(at: 30)); XCTAssertTrue(m.judge(at: 31.6)); XCTAssertTrue(m.slow)
    m.got(1_000, at: 40); m.got(3_000, at: 41); m.showed(at: 41); XCTAssertEqual(m.rates(at: 41.5).bytes, 2_000); XCTAssertEqual(m.rates(at: 41.5).pictures, 0.5)
    XCTAssertEqual(m.rates(at: 60).bytes, 0)
  }

  @MainActor func testTheGaugesWords() {
    let r = RemoteReading(delay: 0.1834, bytes: 162_500, pictures: 6.5, sent: CGSize(width: 1512, height: 982), whole: CGSize(width: 3024, height: 1964), saving: true)
    XCTAssertEqual(RemoteGauge.words(r, long: true), ["183 ms", "1,3 Mbit/s", "6,5 Bilder/s", "1512 × 982 von 3024 × 1964", "Sparsam"])
    XCTAssertEqual(RemoteGauge.words(r, long: false)[3], "1512 × 982")
    XCTAssertEqual(RemoteGauge.words(RemoteReading(), long: true), ["– ms", "0,0 Mbit/s", "0 Bilder/s", "–"])
    XCTAssertEqual(RemoteGauge.words(nil, long: true), ["Misst …"])
  }
}

extension RemoteTests {
  private func desk(_ f: (Desk) -> Void = { _ in }, line: Line.Kind? = nil, saving: RemoteSaving = .off) async throws -> (Desk, FakeMac, RemoteSession) {
    let d = Desk(width: 960, height: 640); f(d)
    let m = try await mac { $0.width = 960; $0.height = 640; $0.desk = d; $0.line = line }
    let s = session(m); s.save(saving)
    try await wait("Bild", 12) { s.hasPicture }
    return (d, m, s)
  }
  private var all: CGRect { CGRect(x: 0, y: 0, width: 960, height: 640) }
  private func scale(_ v: Double) -> Data { RFBClient.scale(v) }
  private func forget() { UserDefaults.standard.removeObject(forKey: "macScreenSaving") }

  func testTheScalingMessage() {
    XCTAssertEqual(RFBClient.scale(0.5), Data([8, 0, 0x3f, 0xe0, 0, 0, 0, 0, 0, 0]))
    XCTAssertEqual(RFBClient.scale(1), Data([8, 0, 0x3f, 0xf0, 0, 0, 0, 0, 0, 0]))
  }

  func testASmallerPictureKeepsThePlaces() async throws {
    defer { forget() }
    let (d, m, s) = try await desk()
    s.look(at: all, need: 0.5)
    try await wait("halb") { s.picture?.image.width == 480 }
    XCTAssertEqual(s.size, all.size); XCTAssertEqual(s.picture?.image.height, 320)
    // The pointer speaks in the Mac's pixels, whatever the picture's size.
    s.click(at: CGPoint(x: 700, y: 500), button: 1)
    try await wait("Klick") { m.input.range(of: Data([5, 1, 2, 188, 1, 244])) != nil }
    d.change(CGRect(x: 600, y: 400, width: 100, height: 100)) { c in c.setFillColor(ink(1, 0, 0)); c.fill(CGRect(x: 600, y: 400, width: 100, height: 100)) }
    try await wait("Änderung") { self.colour(s, 650, 450) == [255, 0, 0] }
    // Zoomed in: full size, only the part, and the rest stays as it was meanwhile.
    s.look(at: CGRect(x: 560, y: 360, width: 200, height: 200), need: 3)
    try await wait("scharf") { s.picture?.image.width == 960 }
    XCTAssertEqual(colour(s, 650, 450), [255, 0, 0]); XCTAssertNotEqual(colour(s, 100, 500), [0, 0, 0])
    let whole = RFBClient.request(incremental: false, width: 960, height: 640)
    try await wait("nur der Teil") { m.input.suffix(10).first == 3 && m.input.suffix(10) != whole && m.input.suffix(9).first == 1 }
    s.click(at: CGPoint(x: 650, y: 450), button: 1)
    try await wait("Klick gezoomt") { m.input.range(of: Data([5, 1, 2, 138, 1, 194])) != nil }
    XCTAssertEqual(d.lost, 0); XCTAssertEqual(m.tries, 1); XCTAssertEqual(s.phase, .connected)
  }
  private func colour(_ s: RemoteSession, _ x: CGFloat, _ y: CGFloat) -> [UInt8] {
    guard let p = s.picture else { return [] }
    let k = CGFloat(p.image.width) / p.size.width, one = p.image.cropping(to: CGRect(x: (x * k).rounded(), y: (y * k).rounded(), width: 1, height: 1))
    var b = [UInt8](repeating: 0, count: 4)
    guard let one else { return [] }
    CGContext(data: &b, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!.draw(one, in: CGRect(x: 0, y: 0, width: 1, height: 1))
    return Array(b.prefix(3))
  }

  func testAMacThatDoesNotScale() async throws {
    defer { forget() }
    // It stays silent about it: after a moment everything goes on in full size.
    let (d, m, s) = try await desk { $0.scales = false }
    s.look(at: all, need: 0.5)
    try await wait("gefragt") { m.input.range(of: self.scale(0.5)) != nil }
    try await wait("wieder ganz", 8) { m.input.range(of: RFBClient.request(incremental: false, width: 960, height: 640)) != nil }
    d.change(CGRect(x: 800, y: 500, width: 60, height: 60)) { c in c.setFillColor(ink(0, 1, 0)); c.fill(CGRect(x: 800, y: 500, width: 60, height: 60)) }
    try await wait("Änderung") { self.colour(s, 830, 530) == [0, 255, 0] }
    XCTAssertEqual(s.picture?.image.width, 960); XCTAssertEqual(m.tries, 1)
  }
  func testAMacThatHangsUpOverIt() async throws {
    defer { forget() }
    let (_, m, s) = try await desk { $0.hatesScaling = true }
    s.look(at: all, need: 0.5)
    try await wait("neu verbunden", 8) { m.tries == 2 && s.phase == .connected }
    try await Task.sleep(for: .seconds(1))
    XCTAssertEqual(m.tries, 2); XCTAssertEqual(s.phase, .connected)
    XCTAssertNil(m.input.range(of: scale(0.5)), "nicht noch einmal")
  }

  func testSavingChangesColoursWithoutANewSignIn() async throws {
    defer { forget() }
    let (d, m, s) = try await desk()
    s.save(.on)
    try await wait("weniger Farben") { m.input.range(of: RFBPixelFormat.thousands.setPixelFormatMessage) != nil }
    d.change(CGRect(x: 100, y: 500, width: 60, height: 60)) { c in c.setFillColor(ink(0, 0, 1)); c.fill(CGRect(x: 100, y: 500, width: 60, height: 60)) }
    try await wait("blau") { self.colour(s, 130, 530) == [0, 0, 255] }
    s.save(.off)
    try await wait("alle Farben") { m.input.range(of: RFBPixelFormat.fullColor.setPixelFormatMessage) != nil }
    d.change(CGRect(x: 100, y: 500, width: 60, height: 60)) { c in c.setFillColor(ink(1, 1, 0)); c.fill(CGRect(x: 100, y: 500, width: 60, height: 60)) }
    try await wait("gelb") { self.colour(s, 130, 530) == [255, 255, 0] }
    XCTAssertEqual(m.tries, 1); XCTAssertEqual(d.lost, 0)
  }

  func testASlowWaySavesByItselfAndHisSwitchWins() async throws {
    defer { forget() }
    let slow = Line.Kind(ms: 120, mbit: 5)
    let (_, m, s) = try await desk(line: slow, saving: .auto)
    s.gauges = true
    try await wait("Messwerte") { s.reading?.saving == true }
    XCTAssertGreaterThan(s.reading?.delay ?? 0, 0.1); XCTAssertEqual(s.reading?.whole, all.size)
    s.save(.off)
    try await wait("alle Farben") { m.input.range(of: RFBPixelFormat.fullColor.setPixelFormatMessage) != nil }
    try await wait("Schalter") { s.reading?.saving == false }
    s.gauges = false; XCTAssertNil(s.reading)
  }

  /// Zooming, moving, scaling and colours all at once: never two whole requests in a row that wipe each other out, and it ends right.
  func testNoRequestIsLostWhateverHeDoes() async throws {
    defer { forget() }
    let (d, m, s) = try await desk(line: Line.Kind(ms: 60, mbit: 20), saving: .auto)
    for i in 0..<14 {
      s.look(at: i % 3 == 0 ? all : CGRect(x: CGFloat(i * 40), y: 100, width: 300, height: 200), need: i % 3 == 0 ? 0.5 : 2)
      if i % 5 == 4 { s.save(i % 2 == 0 ? .on : .off) }
      d.letter(i); s.move(to: CGPoint(x: i * 9, y: i * 7)); s.refresh()
      try await Task.sleep(for: .milliseconds(90))
    }
    s.look(at: all, need: 1)
    d.change(CGRect(x: 40, y: 560, width: 60, height: 60)) { c in c.setFillColor(ink(1, 0, 0)); c.fill(CGRect(x: 40, y: 560, width: 60, height: 60)) }
    try await wait("am Ende richtig", 10) { self.colour(s, 70, 590) == [255, 0, 0] }
    XCTAssertEqual(d.lost, 0); XCTAssertEqual(m.tries, 1)
  }

  func testTheChosenScreenStaysWhenTheSizeChanges() async throws {
    defer { forget() }
    let (_, m, s) = try await desk()
    let right = DisplaySplit.Screen(name: "Rechts", area: CGRect(x: 480, y: 100, width: 480, height: 400))
    s.choose(right)
    try await wait("Ausschnitt") { s.size == right.area.size }
    s.look(at: CGRect(origin: .zero, size: right.area.size), need: 0.5)
    try await wait("halb") { s.picture?.image.width == 240 }
    XCTAssertEqual(s.chosen, right); XCTAssertEqual(s.size, right.area.size)
    XCTAssertNotNil(m.input.range(of: RFBClient.request(incremental: false, x: 240, y: 50, width: 240, height: 200)))
    s.click(at: CGPoint(x: 10, y: 20), button: 1)
    try await wait("Klick dort") { m.input.range(of: Data([5, 1, 1, 234, 0, 120])) != nil }
  }

  func testTheViewAsksForWhatItShows() async throws {
    defer { forget() }
    let (_, m, s) = try await desk()
    let v = RemoteCanvasView(session: s, controller: CanvasController()); v.frame = CGRect(x: 0, y: 0, width: 960, height: 640); v.layoutIfNeeded()
    v.perform(.pinchBegan(CGPoint(x: 0, y: 0)), on: .touch); v.perform(.pinchMoved(scale: 3, center: CGPoint(x: 0, y: 0)), on: .touch); v.perform(.pinchEnded, on: .touch)
    // The upper left third, with an edge.
    try await wait("Teil") { m.input.range(of: RFBClient.request(incremental: true, width: 448, height: 320)) != nil }
    v.perform(.slideBegan(CGPoint(x: 900, y: 600)), on: .touch); v.perform(.slideMoved(CGPoint(x: -900, y: 0), speed: 0), on: .touch); v.perform(.slideEnded(velocity: .zero), on: .touch)
    try await wait("daneben") { let d = m.input; return d.range(of: Data([3, 0]) + Data([0]), in: d.startIndex..<d.endIndex) != nil && d.suffix(10).first == 3 && d.suffix(8).prefix(2) != Data([0, 0]) }
  }

  func testManyMovesFewPackets() async throws {
    defer { forget() }
    let (m, s) = (try await mac(), 0); _ = s
    let c = session(m)
    try await wait("Bild") { c.hasPicture }
    for i in 0..<60 { c.move(to: CGPoint(x: i, y: 1)) }
    try await wait("der letzte") { m.input.range(of: Data([5, 0, 0, 59, 0, 1])) != nil }
    XCTAssertLessThan(m.input.count, 20 * 6)
  }
}
