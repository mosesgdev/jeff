// The iPad (DESIGN.md §12 "iPad"): which layout a window gets, what its list holds, how chat and document share the
// room, and that a window changing its size keeps the open session, the words not sent yet and the place in the
// transcript. Runs on an iPad and on an iPhone simulator (`ChatKeep.on` is set by hand). The server is FakeJeff.
import PDFKit
import SwiftUI
import XCTest
@testable import Jeff

@MainActor final class PadTests: XCTestCase {
  private var was = false
  override func setUp() async throws { was = ChatKeep.on }
  override func tearDown() async throws { ChatKeep.on = was; PushRouter.shared.pending = nil }

  private func make<T: Decodable>(_ t: T.Type, _ j: [String: Any]) -> T { try! JSONDecoder().decode(T.self, from: JSONSerialization.data(withJSONObject: j)) }
  private func ses(_ id: String, _ j: [String: Any] = [:]) -> Session {
    make(Session.self, ["id": id, "title": id, "harness": "hermes", "area": "jeff", "state": "replied", "updatedAt": 1, "seenAt": 5].merging(j) { $1 })
  }

  // MARK: Layout

  func testLayoutChoice() {
    XCTAssertTrue(PadLayout.wide(pad: true, regular: true, width: 1210))
    XCTAssertTrue(PadLayout.wide(pad: true, regular: true, width: 834))
    XCTAssertTrue(PadLayout.wide(pad: true, regular: true, width: 0), "nicht gemessen: die Grössenklasse zählt")
    XCTAssertFalse(PadLayout.wide(pad: true, regular: false, width: 1210), "compact zeigt das iPhone-Layout")
    XCTAssertFalse(PadLayout.wide(pad: true, regular: true, width: 600))
    XCTAssertFalse(PadLayout.wide(pad: false, regular: true, width: 956), "ein iPhone nie, auch quer")
  }

  func testSplitSharesTheRoom() {
    let all = CGSize(width: 1210, height: 700)
    XCTAssertEqual(PadSplit.of(all, beside: true, open: false, chat: 0.4, doc: 0.5).chat.size, all)
    let s = PadSplit.of(all, beside: true, open: true, chat: 0.4, doc: 0.5)
    XCTAssertEqual(s.chat.maxX, s.grip.minX); XCTAssertEqual(s.grip.maxX, s.doc.minX); XCTAssertEqual(s.doc.maxX, all.width, accuracy: 0.01)
    let up = PadSplit.of(CGSize(width: 834, height: 1100), beside: false, open: true, chat: 0.4, doc: 0.5)
    XCTAssertEqual(up.doc.minY, 0, "hochkant steht das Dokument oben"); XCTAssertEqual(up.chat.minY, up.grip.maxY)
    for share in [-1.0, 0, 0.05, 0.99, 3] {
      let c = PadSplit.of(all, beside: true, open: true, chat: share, doc: 0.5)
      XCTAssertGreaterThanOrEqual(c.chat.width, PadSplit.least); XCTAssertGreaterThanOrEqual(c.doc.width, PadSplit.least - 0.01)
    }
    let tight = PadSplit.of(CGSize(width: 834, height: 400), beside: false, open: true, chat: 0.4, doc: 0.9)
    XCTAssertGreaterThan(tight.chat.height, 100, "mit offener Tastatur bleibt vom Chat etwas übrig")
  }

  // MARK: List

  func testListGroupsByProject() {
    let p = { (id: String, more: [String: Any]) in self.make(Project.self, ["id": id, "area": "jeff", "name": id, "path": id, "updated": 1].merging(more) { $1 }) }
    let list = [ses("a", ["project": "uhr", "updatedAt": 10]), ses("wartet", ["project": "uhr", "state": "waiting", "updatedAt": 2]),
                ses("kind", ["parent": "a", "state": "running", "updatedAt": 11]), ses("lose", ["updatedAt": 50]),
                ses("fremd", ["area": "privat"]), ses("weg", ["archived": true]), ses("Übergabe", ["project": "alt", "updatedAt": 90])]
    let groups = { (q: String, area: String?) in
      PadList.groups(area: area, areas: ["jeff", "privat"], index: SessionIndex(list), sessions: list, projects: [p("uhr", [:]), p("leer", [:]), p("alt", ["closed": 5])], query: q, now: 100)
    }
    let g = groups("", "jeff")
    XCTAssertEqual(g.map(\.id), ["", "uhr", "leer", "alt"], "zuletzt Bewegtes oben, leere danach, abgeschlossene am Ende")
    XCTAssertEqual(g[1].rows.map(\.id), ["wartet", "a"], "was wartet zuerst, die Unter-Session steht bei ihrer Session")
    XCTAssertEqual(groups("uberg", "jeff").flatMap(\.rows).map(\.id), ["Übergabe"])
    XCTAssertEqual(groups("kind", "jeff").flatMap(\.rows).map(\.id), ["kind"], "die Suche findet auch Unter-Sessions")
    XCTAssertEqual(groups("", "privat").flatMap(\.rows).map(\.id), ["fremd"])
  }

  /// A call's Unter-Sessions: indented under it, also from another project or Bereich; where the call is not listed they
  /// stand alone (HomeStatus.nested, the web's nestedIn).
  func testCallKeepsItsChildren() {
    let p = self.make(Project.self, ["id": "uhr", "area": "jeff", "name": "uhr", "path": "uhr", "updated": 1])
    let list = [ses("ruf", ["call": true, "state": "running", "updatedAt": 5]), ses("k1", ["parent": "ruf", "project": "uhr", "state": "running", "updatedAt": 4]),
                ses("k2", ["parent": "ruf", "area": "privat", "state": "running", "updatedAt": 3]), ses("k3", ["parent": "ruf", "updatedAt": 2])]
    let rows = { (area: String) in PadList.groups(area: area, areas: ["jeff", "privat"], index: SessionIndex(list), sessions: list, projects: [p], now: 100).flatMap(\.rows) }
    XCTAssertEqual(rows("jeff").map(\.id), ["ruf"]); XCTAssertEqual(rows("jeff")[0].kids.map(\.id), ["k1", "k2"])
    XCTAssertEqual(rows("privat").map(\.id), ["k2"], "nicht verschwunden, wo der Anruf nicht steht")
    XCTAssertEqual(rows("jeff")[0].session.call, true)
    let call = list[0], kid = list[1]
    XCTAssertTrue(HomeStatus.nested(kid, under: call)); XCTAssertFalse(HomeStatus.nested(kid, under: call) { $0.project == "uhr" })
    XCTAssertFalse(HomeStatus.nested(kid, under: nil))
    XCTAssertTrue(HomeStatus.nested(ses("s", ["parent": "ruf", "side": true]), under: call) { _ in false }, "eine Nebenfrage gehört immer zu ihrer Session")
  }

  // MARK: Way between the layouts

  func testNavGoesOver() {
    let pad = PadNav(), nav = AppNav(), store = Store(), router = PushRouter.shared
    pad.show(.session("s1"))
    pad.toPhone(nav, router, store, openSession: nil)
    XCTAssertEqual(router.pending, .session("s1")); XCTAssertEqual(nav.tab, 0)
    pad.show(.new(0)); nav.go = nil
    pad.toPad(nav, store, openSession: "s2", front: nil)
    XCTAssertEqual(pad.open, .session("s2")); XCTAssertEqual(pad.tab, .sessions)
    pad.tab = .kalender; pad.toPhone(nav, router, store, openSession: nil)
    XCTAssertTrue(nav.calendar)
    pad.tab = .jeff; pad.toPad(nav, store, openSession: nil, front: nil)
    XCTAssertEqual(pad.tab, .kalender); XCTAssertFalse(nav.calendar)
    pad.tab = .mail; pad.toPhone(nav, router, store, openSession: nil)
    XCTAssertEqual(nav.tab, 3)
  }

  func testNewSessionIsAlwaysAFreshPage() {
    let pad = PadNav(), first = pad.open
    pad.newSession(); let second = pad.open
    pad.newSession()
    XCTAssertNotEqual(first, second); XCTAssertNotEqual(second, pad.open)
  }

  // MARK: The whole app in a window that changes its size

  private func all<T: UIView>(_ t: T.Type, _ v: UIView) -> [T] { (v as? T).map { [$0] } ?? [] + v.subviews.flatMap { all(t, $0) } }
  private func until(_ what: String, _ ok: () -> Bool) async throws {
    for _ in 0..<80 { if ok() { return }; try await Task.sleep(for: .milliseconds(100)) }
    XCTFail(what)
  }
  private func root(_ store: Store) throws -> (UIWindow, UIViewController) {
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let w = UIWindow(windowScene: scene)
    let vc = UIHostingController(rootView: RootView().environment(store).environment(Chat()).environment(GPTLive()))
    w.rootViewController = vc
    return (w, vc)
  }
  private func size(_ w: UIWindow, _ vc: UIViewController, _ s: CGSize, _ c: UIUserInterfaceSizeClass) {
    vc.traitOverrides.horizontalSizeClass = c
    w.frame = CGRect(origin: .zero, size: s)
    w.layoutIfNeeded()
  }

  func testSessionDraftAndPlaceSurviveAResize() async throws {
    ChatKeep.on = true
    let fake = try await FakeJeff()
    defer { fake.stop() }
    fake.store((0..<14).flatMap { i in [user("Frage \(i)"), jeff("Antwort \(i). " + String(repeating: "Die Abstände folgen jetzt einer Skala. ", count: 14))] })
    let store = Store()
    store.config = make(AppConfig.self, ["user": ["name": "Du"], "agent": ["name": "Jeff"], "areas": [["id": "jeff", "label": "Jeff App"]]])
    store.sessions = [ses("s1", ["title": "Abstände"])]
    let (w, vc) = try root(store)
    defer { w.isHidden = true; ChatKeep.shared.draft("s1", "", []) }
    size(w, vc, CGSize(width: 1210, height: 834), .regular)
    w.isHidden = false
    try await until("breit: die Liste steht in ihrer Spalte") { self.all(UIScrollView.self, w).contains { abs($0.bounds.width - PadLayout.list) < 1 } }
    PushRouter.shared.pending = .session("s1")
    try await until("Session offen") { PushRouter.shared.openSession == "s1" && self.scroller(w) != nil }
    try await Task.sleep(for: .seconds(1))
    let field = try XCTUnwrap(all(UITextView.self, w).last { $0.isEditable && $0.window != nil })
    field.insertText("Noch nicht gesendet")
    let s = try XCTUnwrap(scroller(w))
    try await swipe(s, to: s.contentOffset.y - 1800)
    try await Task.sleep(for: .milliseconds(600))
    let spot = try XCTUnwrap(ChatKeep.shared.spots["s1"], "hochgescrollt: die Stelle ist gemerkt")

    for (to, c) in [(CGSize(width: 390, height: 834), UIUserInterfaceSizeClass.compact), (CGSize(width: 834, height: 1210), .regular)] {
      size(w, vc, to, c)
      try await Task.sleep(for: .milliseconds(2500))
      XCTAssertEqual(PushRouter.shared.openSession, "s1", "\(Int(to.width)): dieselbe Session")
      XCTAssertTrue(all(UITextView.self, w).contains { $0.text == "Noch nicht gesendet" }, "\(Int(to.width)): der Entwurf steht im Feld")
      let now = try XCTUnwrap(ChatKeep.shared.spots["s1"], "\(Int(to.width)): nicht ans Ende gesprungen")
      XCTAssertEqual(now.row, spot.row, "\(Int(to.width)): dieselbe Nachricht oben")
      XCTAssertLessThanOrEqual(abs(now.step - spot.step), 3)
    }
    XCTAssertFalse(fake.requests.contains { $0.hasPrefix("POST") && $0.hasSuffix("/messages") }, "nichts gesendet")
  }

  /// The same in the app: a chat that waits for its message to be stored reads again and again, but only while it is open.
  func testALeftChatReadsNoMore() async throws {
    ChatKeep.on = true
    let fake = try await FakeJeff()
    defer { fake.stop() }
    fake.store([user("Hallo"), jeff("Gut.")])
    let store = Store(), pad = PadNav(), nav = AppNav()
    store.config = make(AppConfig.self, ["user": ["name": "Du"], "agent": ["name": "Jeff"], "areas": [["id": "jeff", "label": "Jeff App"]]])
    store.sessions = [ses("offen"), ses("andere")]
    try await store.send(store.sessions[0], "Setz um")
    let w = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first))
    let vc = UIHostingController(rootView: PadRoot().environment(pad).environment(nav).environment(store).environment(Chat(remember: false)).environment(GPTLive()))
    vc.traitOverrides.horizontalSizeClass = .regular
    w.rootViewController = vc; w.frame = CGRect(x: 0, y: 0, width: 1210, height: 834); w.isHidden = false
    defer { w.isHidden = true }
    pad.show(.session("offen"))
    try await until("offen: sie liest weiter") { fake.reads("offen") >= 3 }
    pad.show(.session("andere"))
    try await until("die andere steht da") { PushRouter.shared.openSession == "andere" && fake.reads("andere") > 0 }
    let n = fake.reads("offen")
    // Also when the list comes new, which makes an open page read again.
    store.upsert(ses("offen", ["updatedAt": 9, "stateAt": 9]))
    try await Task.sleep(for: .seconds(2 * SentNow.pause(0) + 0.5))
    XCTAssertEqual(fake.reads("offen"), n, "verlassen: kein Lesen mehr")
  }
  private func scroller(_ v: UIView) -> UIScrollView? {
    if let s = v as? UIScrollView, !(s is UICollectionView), !(s is UITextView), s.contentSize.height > s.bounds.height + 400, s.bounds.width > 300 { return s }
    return v.subviews.lazy.compactMap { self.scroller($0) }.first
  }

  // MARK: Pictures and PDFs beside the chat

  private func file(_ name: String, _ d: Data) throws -> URL {
    let u = FileManager.default.temporaryDirectory.appendingPathComponent(name)
    try d.write(to: u)
    addTeardownBlock { try? FileManager.default.removeItem(at: u) }
    return u
  }
  private var png: Data { UIGraphicsImageRenderer(size: CGSize(width: 400, height: 200)).pngData { $0.fill(CGRect(x: 0, y: 0, width: 400, height: 200)) } }
  private var pdf: Data { UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 300, height: 400)).pdfData { c in c.beginPage(); c.beginPage() } }

  func testOnlyPicturesAndPDFsOpenBeside() throws {
    let docs = PadDocs()
    XCTAssertFalse(docs.show(try file("notiz.txt", Data("Text".utf8)))); XCTAssertNil(docs.file)
    XCTAssertTrue(docs.show(try file("bild.png", png))); XCTAssertEqual(docs.kind, .image)
    XCTAssertTrue(docs.show(try file("ohne-endung", pdf))); XCTAssertEqual(docs.kind, .pdf, "der Inhalt zählt, nicht der Name")
    docs.close(); XCTAssertNil(docs.file)
  }

  /// A link's file goes into the pane, not into Quick Look, and the pane draws it.
  func testPaneShowsPictureAndPDF() async throws {
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    for (u, kind) in [(try file("ansicht.png", png), PadDocs.Kind.image), (try file("ablauf.pdf", pdf), .pdf)] {
      let docs = PadDocs(), pad = PadNav(), w = UIWindow(windowScene: scene)
      w.rootViewController = UIHostingController(rootView: Opened(file: u).padPage().padSplit().environment(\.pad, true).environment(\.padDocs, docs).environment(pad).environment(Store()).environment(AppNav()).environment(GPTLive()))
      w.frame = CGRect(x: 0, y: 0, width: 1210, height: 834)
      w.isHidden = false
      defer { w.isHidden = true }
      try await until("Datei im Nebenbereich") { docs.file == u && docs.kind == kind }
      if kind == .pdf {
        try await until("PDF gezeichnet") { self.all(PDFView.self, w).first?.document?.pageCount == 2 }
      } else {
        try await until("Bild passt in den Bereich") {
          guard let z = self.all(ZoomView.self, w).first, z.bounds.width > 0, z.contentSize.width > 0 else { return false }
          return z.contentSize.width <= z.bounds.width + 1 && z.maximumZoomScale > z.minimumZoomScale
        }
      }
      XCTAssertNil(w.rootViewController?.presentedViewController, "kein Quick Look darüber")
      docs.close()
      try await until("geschlossen") { self.all(PDFView.self, w).isEmpty && self.all(ZoomView.self, w).isEmpty }
    }
  }
}

private struct Opened: View {
  let file: URL
  @State private var open: URL?
  var body: some View { Color.clear.docPreview($open).task { open = file } }
}
