// Where a chat stands while things change (Core/ChatFollow.swift): who is at the end stays there, who scrolled up keeps
// his line. The real session page (Hermes and T3) against FakeJeff, measured on every display frame: a jump that
// corrects itself afterwards is a failure too. Runs on an iPhone and on an iPad.
import SwiftUI
import XCTest
@testable import Jeff

/// What a chat's scroll view showed, frame by frame.
@MainActor final class ScrollTape: NSObject {
  struct Shot { let at: CFTimeInterval; let rest, offset, content: CGFloat }
  private(set) var shots: [Shot] = []
  private var link: CADisplayLink?
  private weak var s: UIScrollView?
  static func rest(_ s: UIScrollView) -> CGFloat { s.contentSize.height + s.adjustedContentInset.bottom - s.bounds.height - s.contentOffset.y }
  init(_ s: UIScrollView) {
    self.s = s
    super.init()
    link = CADisplayLink(target: self, selector: #selector(tick))
    link?.add(to: .main, forMode: .common)
  }
  /// The link fires before the frame is laid out: it reads what the last frame showed.
  @objc private func tick(_ l: CADisplayLink) {
    guard let s else { return }
    shots.append(Shot(at: l.timestamp, rest: Self.rest(s), offset: s.contentOffset.y, content: s.contentSize.height))
  }
  func stop() { link?.invalidate(); link = nil }
  /// Furthest from the end; how long (ms) it was more than 24 pt away; content that grew meanwhile.
  var worst: CGFloat { shots.map { abs($0.rest) }.max() ?? 0 }
  var away: Int { zip(shots, shots.dropFirst()).reduce(0) { $0 + (abs($1.0.rest) > 24 ? Int(($1.1.at - $1.0.at) * 1000) : 0) } }
  var moved: CGFloat { (shots.map(\.offset).max() ?? 0) - (shots.map(\.offset).min() ?? 0) }
  var grew: CGFloat { (shots.last?.content ?? 0) - (shots.first?.content ?? 0) }
  func say(_ what: String) {
    print("MESSUNG \(UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone") \(what): max \(Int(worst)) pt vom Ende, \(away) ms weg, Ende \(Int(shots.last?.rest ?? -1)) pt, Offset bewegt \(Int(moved)) pt, Inhalt \(Int(grew)) pt, \(shots.count) Bilder")
  }
}

/// Alex's finger moves the page and lets go: SwiftUI hears of a drag through the scroll view's delegate. (Just setting the
/// offset is no gesture: a chat at its end goes straight back there.)
@MainActor func swipe(_ s: UIScrollView, to y: CGFloat, steps: Int = 10) async throws {
  s.delegate?.scrollViewWillBeginDragging?(s)
  // A real drag is known to the scroll view at once (isDragging), this one only through SwiftUI's phase.
  try await Task.sleep(for: .milliseconds(40))
  let by = (y - s.contentOffset.y) / CGFloat(steps)
  for _ in 0..<steps {
    s.setContentOffset(CGPoint(x: 0, y: s.contentOffset.y + by), animated: false)
    try await Task.sleep(for: .milliseconds(16))
  }
  s.delegate?.scrollViewDidEndDragging?(s, willDecelerate: false)
}

@MainActor final class ChatScrollTests: XCTestCase {
  enum Kind: String, CaseIterable { case hermes = "Hermes", t3 = "T3" }

  /// TEST_RUNNER_QUER=1 xcodebuild …: the same on an iPad held sideways.
  /// (iPadOS does not let a test turn it: the window is as wide as the iPad is high.)
  static let sideways = ProcessInfo.processInfo.environment["QUER"] == "1"

  /// One session page on screen, its server, and what the test does to it.
  @MainActor final class Page {
    let kind: Kind, fake: FakeJeff, store = Store(), w: UIWindow
    var turns: [(q: String, a: String)]
    var steps = 0
    var running: Bool
    init(_ kind: Kind, turns: [(String, String)], running: Bool = false, steps: Int = 0, type: DynamicTypeSize = .large, size: CGSize? = nil) async throws {
      self.kind = kind; self.turns = turns; self.running = running; self.steps = steps
      fake = try await FakeJeff()
      let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
      w = UIWindow(windowScene: scene)
      if let size { w.frame.size = size } else if ChatScrollTests.sideways { w.frame.size = CGSize(width: w.frame.height, height: w.frame.width) }
      w.overrideUserInterfaceStyle = .light
      publish()
      store.sessions = [session()]
      w.rootViewController = UIHostingController(rootView: NavigationStack { SessionView(id: "s1") }
        .environment(store).environment(Chat()).environment(GPTLive()).environment(AppNav()).environment(\.dynamicTypeSize, type))
      w.makeKeyAndVisible()
    }
    func close() { w.isHidden = true; fake.stop(); ChatKeep.shared.spots["s1"] = nil }
    private func session() -> Session {
      let j: [String: Any] = ["id": "s1", "title": "Abstände", "harness": kind == .t3 ? "t3" : "hermes", "state": running ? "running" : "replied", "updatedAt": 1, "seenAt": 5, "stateAt": running ? 1 : 2]
      return try! JSONDecoder().decode(Session.self, from: JSONSerialization.data(withJSONObject: j))
    }
    /// The turn that has steps: the last one, also when another one follows.
    private var worked: Int?
    private func work(_ i: Int) -> [[String: Any]] {
      guard i == worked ?? turns.count - 1 else { return [] }
      return (0..<steps).flatMap { k -> [[String: Any]] in
        [["id": "w\(i + gone).\(k)", "kind": "assistant", "text": "Zwischenstand \(k): die Abstände der Karten folgen jetzt der Skala, als Nächstes kommen die Listen und danach der Kopf.", "at": 1000 + k],
         ["id": "t\(i + gone).\(k)", "kind": "tool", "name": "Bash", "input": "pnpm test", "status": running && k == steps - 1 ? "running" : "completed", "at": 1000 + k]]
      }
    }
    private var items: [[String: Any]] {
      turns.enumerated().flatMap { i, t -> [[String: Any]] in
        [["id": "u\(i + gone)", "kind": "user", "text": t.q, "at": 900]] + work(i) + (t.a.isEmpty ? [] : [["id": "a\(i + gone)", "kind": "assistant", "text": t.a, "at": 2000]])
      }
    }
    /// What the server holds now.
    private func publish() {
      fake.t3(items, running: running)
      fake.store(turns.enumerated().flatMap { i, t in
        [user(t.q)] + (t.a.isEmpty && work(i).isEmpty ? [] : [jeff(t.a, work(i).isEmpty ? [:] : ["items": work(i) + (t.a.isEmpty ? [] : [["id": "a\(i + gone)", "kind": "assistant", "text": t.a, "at": 2000]])])])
      })
    }
    /// The last answer grows; the same row on the page.
    func grow(_ more: String) {
      turns[turns.count - 1].a += more
      publish()
      if kind == .t3 { fake.push(["type": "item", "item": ["id": "a\(turns.count - 1 + gone)", "kind": "assistant", "text": turns.last!.a, "at": 2000]]) } else { store.reloads += 1 }
    }
    func add(_ q: String, _ a: String) {
      if !running, worked == nil { worked = turns.count - 1 }
      turns.append((q, a)); publish()
      if kind == .t3 { for it in items.suffix(a.isEmpty ? 1 : 2) { fake.push(["type": "item", "item": it]) } } else { store.reloads += 1 }
    }
    /// The turn ends: its steps fold into one line.
    func finish() {
      running = false; publish()
      if kind == .t3 { fake.push(["type": "session", "session": ["state": "idle"]]) }
      store.sessions = [session()]
    }
    /// Hermes summed up the oldest turns: the stored history begins later now, read anew.
    func compact(_ n: Int) { turns.removeFirst(n); gone += n; worked = worked.map { $0 - n }; reread() }
    private var gone = 0
    /// Read anew: the whole history once more, over a new line for T3.
    func reread() { publish(); if kind == .t3 { fake.dropStreams() } else { store.reloads += 1 } }
    func send(_ t: String) async throws {
      guard let f = all(UITextView.self, w).last(where: { $0.isEditable }) else { return XCTFail("kein Feld") }
      f.becomeFirstResponder(); f.insertText(t)
      try await Task.sleep(for: .milliseconds(700))
      try await store.send(store.sessions[0], t)
    }

    func all<V: UIView>(_ t: V.Type, _ v: UIView) -> [V] { ((v as? V).map { [$0] } ?? []) + v.subviews.flatMap { all(t, $0) } }
    var scroller: UIScrollView? {
      all(UIScrollView.self, w).filter { !($0 is UITextView) && !($0 is UICollectionView) && $0.contentSize.height > $0.bounds.height && $0.bounds.width > 200 }.max { $0.bounds.height < $1.bounds.height }
    }
    func open() async throws -> UIScrollView {
      for _ in 0..<60 where scroller == nil { try await Task.sleep(for: .milliseconds(100)) }
      try await Task.sleep(for: .milliseconds(1400))
      return try XCTUnwrap(scroller)
    }
    func drag(_ s: UIScrollView, up: CGFloat) async throws {
      try await swipe(s, to: s.contentOffset.y - up)
      try await Task.sleep(for: .milliseconds(400))
    }
    /// The page's middle as ink per line, to find by how much the text moved.
    private func lines() -> [Double] {
      let f = UIGraphicsImageRendererFormat(); f.scale = 1
      let cg = UIGraphicsImageRenderer(bounds: w.bounds, format: f).image { _ in w.drawHierarchy(in: w.bounds, afterScreenUpdates: false) }.cgImage!
      let wd = cg.width, ht = cg.height
      var px = [UInt8](repeating: 0, count: wd * ht * 4)
      CGContext(data: &px, width: wd, height: ht, bitsPerComponent: 8, bytesPerRow: wd * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!.draw(cg, in: CGRect(x: 0, y: 0, width: wd, height: ht))
      return (0..<ht).map { y in (0..<wd).reduce(0.0) { $0 + Double(255 - Int(px[(y * wd + $1) * 4])) } / Double(wd) }
    }
    /// Where text can really be seen: under the head and above the composer, or above the keyboard when it is up. In
    /// landscape the keyboard covers more than half of the window.
    private var visible: ClosedRange<CGFloat> {
      guard let s = scroller else { return 0...0 }
      let r = s.convert(s.bounds, to: w), top = r.minY + s.adjustedContentInset.top
      return top...max(top, r.maxY - s.adjustedContentInset.bottom)
    }
    private var was: [Double] = [], saw: ClosedRange<CGFloat> = 0...0
    /// `under`: only what stands below this height counts, the rest is about to change.
    func remember(under y: CGFloat = 0) {
      was = lines()
      let v = visible
      saw = min(v.upperBound, max(v.lowerBound, y))...v.upperBound
    }
    /// How far the remembered text stands from its place now (pt); nil = it is not on the page any more. `band`: which part
    /// of the text that could be seen then and can be seen now is looked for.
    func shift(_ band: ClosedRange<Double> = 0.1...0.7) -> Int? {
      let now = lines(), v = visible, lo = max(v.lowerBound, saw.lowerBound), high = min(v.upperBound, saw.upperBound) - lo
      guard high > 0 else { return nil }
      let a = Int(lo + high * band.lowerBound), b = min(now.count, Int(lo + high * band.upperBound))
      // An empty or tiny strip would fit anywhere.
      guard b - a >= 40, let most = was[a..<b].max(), let least = was[a..<b].min(), most - least > 3 else { return nil }
      var best = (d: 0, e: Double.infinity)
      for d in (-a...(now.count - b)).sorted(by: { abs($0) < abs($1) }) {
        let e = zip(was[a..<b], now[(a + d)..<(b + d)]).reduce(0) { $0 + abs($1.0 - $1.1) } / Double(b - a)
        if e < best.e - 0.01 { best = (d, e) }
      }
      return best.e < 1.5 ? best.d : nil
    }
    /// The same place without a picture: where each paragraph's `chatMark` stands in the window.
    var marks: [String: CGFloat] {
      guard let s = scroller, let finder = all(UIView.self, s).first(where: { String(describing: type(of: $0)) == "Finder" }),
        let f = Mirror(reflecting: finder).descendant("follower") as? ChatFollower,
        let all = Mirror(reflecting: f).descendant("marks") else { return [:] }
      return Dictionary(uniqueKeysWithValues: Mirror(reflecting: all).children.compactMap { c in
        let kv = Mirror(reflecting: c.value).children.map(\.value)
        guard kv.count == 2, let id = kv[0] as? String, let y = Mirror(reflecting: kv[1]).descendant("y") as? CGFloat else { return nil }
        return (id, s.convert(CGPoint(x: 0, y: y), to: w).y)
      })
    }
    /// Every place on the page, from the top.
    func seen() -> [(id: String, y: CGFloat)] { let v = visible; return marks.filter { v.contains($0.value) }.sorted { $0.value < $1.value }.map { ($0.key, $0.value) } }
    /// The first paragraph he sees.
    func reading() throws -> (id: String, y: CGFloat) {
      let m = try XCTUnwrap(marks.filter { saw.contains($0.value) }.min { $0.value < $1.value }, "kein Absatz zu sehen")
      return (m.key, m.value)
    }
  }

  static let para = "Ein Absatz mit genug Wörtern, damit er über mehrere Zeilen läuft und seine Höhe von der Schriftgröße und der Breite abhängt. "
  /// Every answer reads differently, so a place in it can be found again.
  static func history(_ n: Int, tall: Int = 5) -> [(String, String)] {
    (0..<n).map { i in ("Frage \(i)", (0..<(1 + (i * 7) % tall)).map { "Absatz \(i).\($0) " + words(i * 31 + $0, 18 + ($0 + i) % 3 * 17) }.joined(separator: "\n\n")) }
  }
  /// Always the same words for the same number, other ones for another.
  static func words(_ seed: Int, _ n: Int) -> String {
    let w = ["Karte", "folgt", "der", "Skala", "und", "Abstand", "Kopfzeile", "bleibt", "im", "Verlauf", "wenn", "Alex", "schnell", "nach", "unten", "Nachrichten", "zeigt", "ein", "Kalender", "Woche", "geladen"]
    var x = UInt64(seed &* 7919 + 17)
    return (0..<n).map { _ in x = x &* 6364136223846793005 &+ 1442695040888963407; return w[Int(x >> 33) % w.count] }.joined(separator: " ") + ". "
  }
  private func each(_ f: (Kind) async throws -> Void) async throws { for k in Kind.allCases { try await f(k) } }
  private func ms(_ n: Int) async throws { try await Task.sleep(for: .milliseconds(n)) }
  /// At the end all the time; `slack`: ms a frame or two may be behind.
  private func stays(_ t: ScrollTape, _ what: String, slack: Int = 0) {
    t.stop(); t.say(what)
    XCTAssertLessThanOrEqual(t.away, slack, "\(what): stand nicht am Ende")
    XCTAssertLessThanOrEqual(abs(t.shots.last?.rest ?? 999), 10, "\(what): steht am Schluss nicht am Ende")
  }

  func testTheDragHelperCountsAsAGesture() async throws {
    @MainActor final class Seen { var phases: [ScrollPhase] = [] }
    let seen = Seen(), scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let w = UIWindow(windowScene: scene)
    w.rootViewController = UIHostingController(rootView: ScrollView { Color.clear.frame(height: 5000) }.onScrollPhaseChange { _, n in seen.phases.append(n) })
    w.makeKeyAndVisible(); defer { w.isHidden = true }
    try await ms(300)
    let p = try await Page(.t3, turns: Self.history(1)); defer { p.close() }
    let s = try XCTUnwrap(p.all(UIScrollView.self, w).first)
    try await p.drag(s, up: -300)
    print("MESSUNG Phasen \(seen.phases)")
    XCTAssertTrue(seen.phases.contains(.interacting))
    XCTAssertEqual(seen.phases.last, .idle)
  }

  /// The rules alone, on a plain scroll view.
  func testWhatStopsAndStartsFollowing() async throws {
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let w = UIWindow(windowScene: scene), s = UIScrollView(frame: CGRect(x: 0, y: 0, width: 300, height: 500))
    s.contentInsetAdjustmentBehavior = .never
    w.addSubview(s); w.isHidden = false; defer { w.isHidden = true }
    let f = ChatFollower()
    s.contentSize = CGSize(width: 300, height: 3000)
    f.view = s
    XCTAssertEqual(s.contentOffset.y, 2500, "öffnet am Ende")
    s.contentSize.height = 4000; XCTAssertEqual(s.contentOffset.y, 3500, "wächst")
    s.contentSize.height = 2000; XCTAssertEqual(s.contentOffset.y, 1500, "schrumpft")
    s.contentInset.bottom = 300; XCTAssertEqual(s.contentOffset.y, 1800, "Tastatur")
    s.contentInset.bottom = 0; s.frame.size.height = 400; XCTAssertEqual(s.contentOffset.y, 1600, "Fenster")
    s.contentOffset.y = 200; XCTAssertEqual(s.contentOffset.y, 1600, "das Layout schaltet nichts aus"); XCTAssertTrue(f.follows)

    // The status bar's tap.
    let id = UUID()
    f.mark("a", id, 300); f.mark("b", id, 700)
    f.phase(.animating)
    for y in stride(from: 1500, through: 0, by: -300) { s.contentOffset.y = CGFloat(y) }
    f.phase(.idle)
    XCTAssertFalse(f.follows); XCTAssertEqual(s.contentOffset.y, 0)
    s.contentSize.height = 2600; XCTAssertEqual(s.contentOffset.y, 0, "bleibt oben")
    // What is above his line grows: his line stays.
    f.mark("a", id, 450); XCTAssertEqual(s.contentOffset.y, 150)
    f.toEnd(); XCTAssertEqual(s.contentOffset.y, 2200)

    // He opens something in the text: he reads there. Closed again, he is back at the end.
    f.mark("b", id, 2300)
    f.reads(); s.contentSize.height = 3400
    XCTAssertEqual(s.contentOffset.y, 2200)
    s.contentSize.height = 2600
    try await ms(600)
    XCTAssertTrue(f.follows)
    s.contentSize.height = 2700; XCTAssertEqual(s.contentOffset.y, 2300)
  }

  // (a)
  func testStreamingStaysAtTheEnd() async throws {
    try await each { k in
      let p = try await Page(k, turns: Self.history(12) + [("Und jetzt?", "Ich fange an.")], running: true); defer { p.close() }
      let s = try await p.open(), t = ScrollTape(s)
      for i in 0..<60 { p.grow(i % 6 == 5 ? "\n\n" : " " + Self.para); try await ms(60) }
      try await ms(500)
      stays(t, "(a) \(k.rawValue) Streaming")
    }
  }
  // (b)
  func testTheFoldingStepsLeaveItAtTheEnd() async throws {
    try await each { k in
      let p = try await Page(k, turns: Self.history(12) + [("Bau das um", "Fertig. " + Self.para)], running: true, steps: 14); defer { p.close() }
      let s = try await p.open(), t = ScrollTape(s)
      p.finish()
      try await ms(1500)
      stays(t, "(b) \(k.rawValue) Laufende")
    }
  }
  // (c)
  func testReadAnewStaysAtTheEnd() async throws {
    try await each { k in
      let p = try await Page(k, turns: Self.history(30)); defer { p.close() }
      let s = try await p.open(), t = ScrollTape(s)
      p.reread()
      try await ms(3500)
      p.add("Noch eins", String(repeating: Self.para, count: 12))
      try await ms(1500)
      stays(t, "(c) \(k.rawValue) neu gelesen")
    }
  }
  // (d)
  func testWhoScrolledUpKeepsHisLine() async throws {
    try await each { k in
      let p = try await Page(k, turns: Self.history(24) + [("Und jetzt?", "Ich fange an.")], running: true, steps: 6); defer { p.close() }
      let s = try await p.open()
      try await p.drag(s, up: 1500)
      p.remember()
      XCTAssertEqual(p.shift(), 0)
      let t = ScrollTape(s)
      var worst = 0, lost = 0
      @MainActor func look() { if let d = p.shift() { worst = max(worst, abs(d)) } else { lost += 1 } }
      for i in 0..<30 { p.grow(" " + Self.para); try await ms(60); if i % 5 == 0 { look() } }
      p.add("Von anderswo", "Eine neue Zeile. " + Self.para)
      for _ in 0..<5 { try await ms(100); look() }
      p.finish()
      for _ in 0..<8 { try await ms(100); look() }
      p.reread()
      for _ in 0..<12 { try await ms(250); look() }
      t.stop(); t.say("(d) \(k.rawValue) hochgescrollt")
      print("MESSUNG (d) \(k.rawValue): Lesestelle höchstens \(worst) pt verschoben, \(lost)x nicht zu sehen")
      XCTAssertLessThanOrEqual(worst, 2, "\(k.rawValue): die Lesestelle ist gewandert")
      XCTAssertEqual(lost, 0, "\(k.rawValue): die Lesestelle ist weg")
    }
  }
  /// The text goes with his finger, also where rows are drawn for the first time.
  func testScrollingUpMovesTheTextByHisFingerOnly() async throws {
    try await each { k in
      let p = try await Page(k, turns: Self.history(40, tall: 12)); defer { p.close() }
      let s = try await p.open()
      var off: [Int] = []
      for _ in 0..<70 {
        p.remember()
        try await swipe(s, to: s.contentOffset.y - 120, steps: 1)
        try await ms(60)
        off.append((p.shift(0.3...0.5) ?? 999) - 120)
      }
      let bad = off.filter { abs($0) > 2 }
      print("MESSUNG \(k.rawValue) Hochscrollen: \(bad.count) von \(off.count) Schritten daneben \(bad.prefix(8)), Rest \(Int(ScrollTape.rest(s)))")
      XCTAssertEqual(bad, [])
    }
  }
  /// A tap on the status bar goes to the very beginning, also past what was not drawn yet.
  func testToTheVeryTop() async throws {
    try await each { k in
      let p = try await Page(k, turns: Self.history(40, tall: 12)); defer { p.close() }
      let s = try await p.open()
      s.setContentOffset(CGPoint(x: 0, y: -s.adjustedContentInset.top), animated: true)
      try await ms(2500)
      print("MESSUNG \(k.rawValue) ganz nach oben: \(Int(s.contentOffset.y + s.adjustedContentInset.top)) pt, Inhalt \(Int(s.contentSize.height))")
      XCTAssertEqual(s.contentOffset.y, -s.adjustedContentInset.top, accuracy: 2)
      XCTAssertNotNil(p.seen().first { $0.id == "u0" || $0.id.contains("#u-") })
      let high = s.contentSize.height
      try await ms(500)
      XCTAssertEqual(s.contentSize.height, high, "es war schon alles da")
    }
  }
  /// He reads the answer while its steps, above his line, fold away; and older turns leave the page.
  func testStepsFoldingAboveLeaveHisLine() async throws {
    try await each { k in
      let p = try await Page(k, turns: Self.history(2) + [("Bau das um", (0..<14).map { "Absatz \($0). " + Self.words($0, 40) }.joined(separator: "\n\n"))], running: true, steps: 14); defer { p.close() }
      let s = try await p.open()
      try await p.drag(s, up: 500)
      // In landscape the last steps still stand on the page: he reads the answer below them.
      p.remember(under: p.marks["a2/0"] ?? 0)
      XCTAssertEqual(p.shift(), 0)
      let line = try p.reading()
      let t = ScrollTape(s), high = s.contentSize.height
      p.finish()
      var worst = 0, lost = 0
      for _ in 0..<16 { try await ms(60); if let d = p.shift() { worst = max(worst, abs(d)) } else { lost += 1 } }
      t.stop(); t.say("(d) \(k.rawValue) Schritte klappen über ihm ein")
      print("MESSUNG (d) \(k.rawValue): Lesestelle höchstens \(worst) pt verschoben, \(lost)x nicht zu sehen")
      XCTAssertLessThan(s.contentSize.height, high - 300, "es ist etwas eingeklappt")
      XCTAssertLessThanOrEqual(worst, 2); XCTAssertEqual(lost, 0)
      XCTAssertEqual(try XCTUnwrap(p.marks[line.id]), line.y, accuracy: 2, "\(line.id)")
    }
  }
  /// Follows the paragraph he reads by its picture while `f` runs; at most 2 pt off, never away.
  private func keeps(_ p: Page, _ what: String, band: ClosedRange<Double> = 0.1...0.7, under: CGFloat = 0, _ f: @MainActor (@MainActor () async throws -> Void) async throws -> Void) async throws {
    p.remember(under: under)
    XCTAssertEqual(p.shift(band), 0, what)
    var worst = 0, lost = 0
    @MainActor func look() { if let d = p.shift(band) { worst = max(worst, abs(d)) } else { lost += 1 } }
    try await f { try await self.ms(70); look() }
    for _ in 0..<10 { try await ms(100); look() }
    print("MESSUNG \(UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone") \(p.kind.rawValue) \(what): Lesestelle höchstens \(worst) pt verschoben, \(lost)x nicht zu sehen")
    XCTAssertLessThanOrEqual(worst, 2, "\(p.kind.rawValue) \(what): die Lesestelle ist gewandert")
    XCTAssertEqual(lost, 0, "\(p.kind.rawValue) \(what): die Lesestelle ist weg")
  }
  /// The history is read again and begins later (Hermes summed up old turns): the same text stands under his eyes.
  func testAShorterHistoryLeavesHisLine() async throws {
    try await each { k in
      let p = try await Page(k, turns: Self.history(40)); defer { p.close() }
      let s = try await p.open()
      try await p.drag(s, up: 1200)
      try await keeps(p, "Kompression") { look in p.compact(20); for _ in 0..<12 { try await look() } }
    }
  }
  /// Close above the end the page gets shorter, then grows again: he does not go along.
  func testJustAboveTheEndHisLineStays() async throws {
    try await each { k in
      let p = try await Page(k, turns: Self.history(12) + [("Bau das um", (0..<5).map { "Absatz \($0). " + Self.words($0, 40) }.joined(separator: "\n\n"))], running: true, steps: 14); defer { p.close() }
      let s = try await p.open()
      try await p.drag(s, up: 120)
      try await keeps(p, "kurz über dem Ende", band: 0.1...0.8, under: p.marks["a12/0"] ?? 0) { look in
        p.finish()
        for _ in 0..<12 { try await look() }
        p.add("Weiter", "Ich fange an. " + Self.para)
        for _ in 0..<12 { p.grow(" " + Self.para); try await look() }
      }
    }
  }
  /// The steps he reads fold away: the next line in view, the answer's first, stays.
  func testTheStepsHeReadsFoldTheNextLineStays() async throws {
    for (k, steps) in [(Kind.hermes, 16), (.t3, 16), (.hermes, 3), (.t3, 3)] {
      let p = try await Page(k, turns: Self.history(6) + [("Bau das um", (0..<9).map { "Absatz \($0). " + Self.words($0, 40) }.joined(separator: "\n\n"))], running: true, steps: steps); defer { p.close() }
      let s = try await p.open()
      // The answer begins in the lower half of the page.
      for _ in 0..<24 { guard let y = p.marks["a6/0"], y < p.w.bounds.height * 0.5 else { break }; try await p.drag(s, up: 90) }
      let seen = p.seen()
      p.finish()
      // Often enough to see a single frame.
      var all: [[String: CGFloat]] = []
      for _ in 0..<250 { try await ms(4); all.append(p.marks) }
      let line = try XCTUnwrap(seen.first { all.last?[$0.id] != nil }, "nichts mehr da")
      let worst = all.map { abs(($0[line.id] ?? 9999) - line.y) }.max() ?? 9999
      print("MESSUNG \(UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone") \(k.rawValue) Lesezeile klappt ein (\(steps)): \(line.id.suffix(6)) höchstens \(Int(worst)) pt verschoben")
      XCTAssertLessThanOrEqual(worst, 2, k.rawValue)
    }
  }
  /// Two of his messages are on their way and the later one is stored first (or fails): nothing was sent, he stays.
  func testAStoredMessageOfHisDoesNotTakeHimAway() async throws {
    let p = try await Page(.t3, turns: Self.history(24)); defer { p.close() }
    let s = try await p.open(), v = p.store.sessions[0]
    p.store.sentNow(v, .pending("Erstens", []))
    let b = p.store.sentNow(v, .pending("Zweitens", []))
    try await ms(600)
    try await p.drag(s, up: 1500)
    try await keeps(p, "eine gesendete geht") { look in p.store.unsent("s1", b); for _ in 0..<8 { try await look() } }
  }
  /// The app goes to the background and comes back; meanwhile Jeff went on.
  func testBackFromTheBackground() async throws {
    try await each { k in
      let p = try await Page(k, turns: Self.history(24) + [("Und jetzt?", "Ich fange an.")], running: true, steps: 6); defer { p.close() }
      let s = try await p.open()
      try await p.drag(s, up: 1500)
      try await keeps(p, "Hintergrund") { look in
        let c = NotificationCenter.default
        c.post(name: UIApplication.willResignActiveNotification, object: UIApplication.shared); c.post(name: UIApplication.didEnterBackgroundNotification, object: UIApplication.shared)
        p.w.isHidden = true
        for _ in 0..<5 { p.grow(" " + Self.para); try await ms(60) }
        p.w.isHidden = false
        c.post(name: UIApplication.willEnterForegroundNotification, object: UIApplication.shared); c.post(name: UIApplication.didBecomeActiveNotification, object: UIApplication.shared)
        p.reread()
        for _ in 0..<12 { try await ms(70); try await look() }
      }
    }
  }
  // Buzz: its messages are all lazy.
  @MainActor @Observable final class Box { var m: [BuzzMessage] = [] }
  struct Host: View {
    let box: Box
    var body: some View {
      MessageList(messages: box.m, loaded: true, error: nil, community: "c", channel: "k", inThread: false)
        .safeAreaInset(edge: .bottom) { Color.clear.frame(height: 60) }
    }
  }
  func testBuzzKeepsTheSameRules() async throws {
    func message(_ i: Int, _ n: Int, mine: Bool = false) -> BuzzMessage {
      try! JSONDecoder().decode(BuzzMessage.self, from: JSONSerialization.data(withJSONObject: ["id": "m\(i)", "pubkey": "p\(i % 3)", "from": "Person \(i % 3)", "text": "Nachricht \(i). " + String(repeating: Self.para, count: n), "at": 1_790_000_000 + i * 400, "mine": mine]))
    }
    let fake = try await FakeJeff(); defer { fake.stop() }
    let p = try await Page(.hermes, turns: []); defer { p.close() }
    let box = Box(), w = p.w
    w.rootViewController = UIHostingController(rootView: NavigationStack { Host(box: box) }.environment(Store()).environment(AppNav()))
    try await ms(200)
    box.m = (0..<90).map { message($0, 1 + $0 * 7 % 9) }
    let s = try await p.open()
    XCTAssertLessThanOrEqual(abs(ScrollTape.rest(s)), 10, "öffnet am Ende")
    var t = ScrollTape(s)
    for i in 0..<8 { box.m[89] = message(89, 2 + i); try await ms(80); box.m.append(message(90 + i, 3)); try await ms(80) }
    stays(t, "Buzz wächst")
    try await p.drag(s, up: 1500)
    p.remember(); XCTAssertEqual(p.shift(), 0)
    t = ScrollTape(s)
    var worst = 0
    for i in 0..<8 { box.m.append(message(98 + i, 3)); try await ms(150); worst = max(worst, abs(p.shift() ?? 999)) }
    t.stop(); t.say("Buzz hochgescrollt"); print("MESSUNG Buzz: Lesestelle höchstens \(worst) pt verschoben")
    XCTAssertLessThanOrEqual(worst, 2)
    box.m.append(message(200, 1, mine: true)); try await ms(300)
    XCTAssertLessThanOrEqual(abs(ScrollTape.rest(s)), 10, "seine eigene Nachricht")
  }
  // (e)
  func testHisOwnMessageBringsHimToTheEnd() async throws {
    try await each { k in
      let p = try await Page(k, turns: Self.history(24)); defer { p.close() }
      let s = try await p.open()
      try await p.drag(s, up: 1500)
      XCTAssertGreaterThan(ScrollTape.rest(s), 1000)
      try await p.send("Mach das bitte")
      try await ms(900)
      let t = ScrollTape(s)
      for _ in 0..<20 { p.grow(" " + Self.para); try await ms(60) }
      try await ms(400)
      stays(t, "(e) \(k.rawValue) selbst gesendet")
    }
  }
  // (f)
  func testKeyboardUpAndDown() async throws {
    try await each { k in
      let p = try await Page(k, turns: Self.history(12)); defer { p.close() }
      let s = try await p.open(), f = try XCTUnwrap(p.all(UITextView.self, p.w).last { $0.isEditable }), high = s.bounds.height - s.adjustedContentInset.bottom
      let t = ScrollTape(s)
      f.becomeFirstResponder(); try await ms(1200)
      let low = s.bounds.height - s.adjustedContentInset.bottom
      let up = ScrollTape.rest(s)
      f.resignFirstResponder(); try await ms(1200)
      print("MESSUNG (f) \(k.rawValue): Raum \(Int(high)) → \(Int(low)), oben \(Int(up)) pt vom Ende")
      XCTAssertLessThanOrEqual(abs(up), 10)
      stays(t, "(f) \(k.rawValue) Tastatur", slack: 400)
      // scrolled up: the line stays
      try await p.drag(s, up: 900)
      p.remember()
      let line = try p.reading()
      for up in [true, false] {
        _ = up ? f.becomeFirstResponder() : f.resignFirstResponder()
        try await ms(1000)
        let d = p.shift(), y = p.marks[line.id]
        print("MESSUNG (f) \(k.rawValue): Tastatur \(up ? "auf" : "zu"), Bild \(d.map(String.init) ?? "nil") pt, \(line.id) \(line.y) → \(y ?? -1)")
        XCTAssertLessThanOrEqual(abs(try XCTUnwrap(d)), 1)
        XCTAssertEqual(try XCTUnwrap(y), line.y, accuracy: 1, line.id)
      }
    }
  }
  // (g)
  func testLongTallHistoryAtEveryTypeSize() async throws {
    try await each { k in
      for (type, name) in [(DynamicTypeSize.large, "normal"), (.accessibility2, "gross")] {
        let p = try await Page(k, turns: Self.history(40, tall: 23) + [("Und jetzt?", "Ich fange an.")], running: true, type: type); defer { p.close() }
        let s = try await p.open()
        XCTAssertLessThanOrEqual(abs(ScrollTape.rest(s)), 10, "\(k.rawValue) \(name): öffnet am Ende")
        let t = ScrollTape(s)
        for _ in 0..<25 { p.grow(" " + Self.para); try await ms(60) }
        p.finish(); try await ms(800)
        stays(t, "(g) \(k.rawValue) \(name)")
      }
    }
  }
  // (h)
  func testAnotherWidth() async throws {
    try XCTSkipIf(UIDevice.current.userInterfaceIdiom != .pad, "nur iPad")
    try await each { k in
      let p = try await Page(k, turns: Self.history(24) + [("Und jetzt?", "Ich fange an.")], running: true, size: CGSize(width: 1000, height: 800)); defer { p.close() }
      let s = try await p.open()
      for _ in 0..<20 { p.grow(" " + Self.para); try await ms(60) }
      try await ms(300)
      for size in [CGSize(width: 600, height: 800), CGSize(width: 800, height: 1100), CGSize(width: 1000, height: 800)] {
        let t = ScrollTape(s)
        p.w.frame.size = size; p.w.layoutIfNeeded()
        try await ms(1500)
        stays(t, "(h) \(k.rawValue) am Ende, Breite \(Int(size.width))", slack: 40)
      }
      try await p.drag(s, up: 1800)
      let spot = try XCTUnwrap(ChatKeep.shared.spots["s1"], "Stelle gemerkt")
      for size in [CGSize(width: 600, height: 800), CGSize(width: 1000, height: 800)] {
        let t = ScrollTape(s)
        p.w.frame.size = size; p.w.layoutIfNeeded()
        try await ms(1500)
        t.stop(); t.say("(h) \(k.rawValue) hochgescrollt, Breite \(Int(size.width))")
        print("MESSUNG (h) Offsets", t.shots.map { Int($0.offset) }.reduce(into: [Int]()) { if $0.last != $1 { $0.append($1) } }.prefix(12))
        let now = try XCTUnwrap(ChatKeep.shared.spots["s1"], "nicht ans Ende")
        print("MESSUNG (h) \(k.rawValue) hochgescrollt \(Int(size.width)): \(spot) → \(now)")
        XCTAssertEqual(now.row, spot.row); XCTAssertLessThanOrEqual(abs(now.step - spot.step), 2)
      }
    }
  }
}
