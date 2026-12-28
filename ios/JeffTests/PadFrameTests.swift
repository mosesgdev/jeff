// The iPad's frame in points (DESIGN.md §12 "iPad"): tabs and tools on one middle, both column heads on one middle, and
// shared edges, in every tab, on its side and upright, folded, with a document beside the chat, and without a server.
// Everything may be off by at most 1 pt.
import SwiftUI
import XCTest
@testable import Jeff

@MainActor final class PadFrameTests: XCTestCase {
  private var was = false
  private var fake: FakeJeff!
  override func setUp() async throws { was = ChatKeep.on; ChatKeep.on = true; fake = try await FakeJeff() }
  override func tearDown() async throws { ChatKeep.on = was; PushRouter.shared.pending = nil; fake.stop() }

  private func make<T: Decodable>(_ t: T.Type, _ j: [String: Any]) -> T { try! JSONDecoder().decode(T.self, from: JSONSerialization.data(withJSONObject: j)) }

  @MainActor private final class Frames { var at: [String: CGRect] = [:]; var low = 0 }
  @MainActor private struct Screen {
    let window: UIWindow, frames: Frames, pad: PadNav, store: Store, size: CGSize
    func rect(_ n: String, file: StaticString = #filePath, line: UInt = #line) throws -> CGRect { try XCTUnwrap(frames.at[n], "\(n) fehlt", file: file, line: line) }
  }

  private func filled() -> Store {
    let s = Store()
    s.config = make(AppConfig.self, ["user": ["name": "Du"], "agent": ["name": "Jeff"], "areas": [["id": "jeff", "label": "Jeff App"]]])
    s.sessions = [make(Session.self, ["id": "s1", "title": "Fehler im Formular beheben und Abstände angleichen", "harness": "hermes", "area": "jeff", "state": "replied", "updatedAt": 1, "seenAt": 5])]
    return s
  }
  private func show(_ size: CGSize, _ store: Store, _ set: (PadNav) -> Void, ein: (EinNav) -> Void = { _ in }) async throws -> Screen {
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let f = Frames(), pad = PadNav(), nav = AppNav(), w = UIWindow(windowScene: scene)
    nav.area = store.config == nil ? nil : "jeff"
    pad.beside = size.width > size.height
    set(pad); ein(nav.ein)
    let vc = UIHostingController(rootView: PadRoot().environment(pad).environment(nav).environment(store).environment(Chat()).environment(GPTLive())
      .environment(\.padProbe) { f.at[$0] = $1; if $0.hasSuffix(".head"), abs($1.midY - 174) < 1 { f.low += 1 } })
    vc.traitOverrides.horizontalSizeClass = .regular
    w.rootViewController = vc
    w.frame = CGRect(origin: .zero, size: size)
    w.isHidden = false
    addTeardownBlock { @MainActor in w.isHidden = true }
    try await Task.sleep(for: .milliseconds(1200))
    return Screen(window: w, frames: f, pad: pad, store: store, size: size)
  }
  private func same(_ a: CGFloat, _ b: CGFloat, _ what: String, line: UInt = #line) { XCTAssertEqual(a, b, accuracy: 1, what, line: line) }
  private func note(_ s: String) { print("PADMASS", s) }
  private func n(_ x: CGFloat) -> String { String(format: "%.1f", x) }

  /// The bar: tabs in the window's middle, the tools on the same line, the face on the margin.
  private func bar(_ s: Screen, _ name: String) throws -> CGFloat {
    let tabs = try s.rect("bar.tabs"), tools = try s.rect("bar.tools"), face = try s.rect("bar.profile")
    same(tabs.midX, s.size.width / 2, "\(name): Tabs in der Fenstermitte")
    same(tabs.midY, tools.midY, "\(name): Tabs und Werkzeuge auf einer Höhe"); same(tabs.midY, face.midY, "\(name): Profil auf derselben Höhe")
    same(face.maxX, s.size.width - T.pad, "\(name): Profil endet am Rand")
    XCTAssertLessThan(tabs.maxX, tools.minX, "\(name): Tabs und Werkzeuge überdecken sich nicht")
    note("\(name): Tabs Mitte x \(n(tabs.midX)) y \(n(tabs.midY)) (x \(n(tabs.minX))–\(n(tabs.maxX))), Werkzeuge y \(n(tools.midY)), Profil y \(n(face.midY)) Ende \(n(face.maxX))")
    return tabs.midY
  }
  private func list(_ s: Screen, _ name: String) throws -> CGRect {
    let head = try s.rect("list.head"), title = try s.rect("list.title"), button = try s.rect("list.button")
    same(title.midY, head.midY, "\(name): Titel der Liste mittig"); same(button.midY, head.midY, "\(name): Listenknopf mittig")
    same(title.minX, T.pad, "\(name): linke Kante der Liste"); same(button.maxX, PadLayout.list - T.pad, "\(name): rechte Kante der Liste")
    for part in ["list.search", "list.group", "list.row", "list.notice", "list.empty"] {
      guard let r = s.frames.at[part] else { continue }
      same(r.minX, title.minX, "\(name): \(part) links")
      if part != "list.empty" { same(r.maxX, button.maxX, "\(name): \(part) rechts") }
    }
    return head
  }
  /// The page: its head on the list's height, title, text and composer on one column, "…" on the face's edge.
  private func page(_ s: Screen, _ name: String, right: CGFloat? = nil, middle: CGFloat? = nil, from: CGFloat = 0, back: Bool = false) throws {
    let head = try s.rect("page.head"), title = try s.rect("page.title"), end = right ?? (s.size.width - T.pad)
    if let middle { same(head.midY, middle, "\(name): beide Spaltenköpfe auf einer Höhe") }
    same(title.midY, head.midY, "\(name): Titel mittig im Kopf")
    if let trail = s.frames.at["page.trail"], trail.width > 0 { same(trail.maxX, end, "\(name): … endet auf der Kante des Profils"); same(trail.midY, head.midY, "\(name): … mittig") }
    var said = "\(name): Spaltenkopf y \(n(head.midY)) (Liste \(middle.map(n) ?? "zu")), Titel x \(n(title.minX))"
    for part in ["page.text", "page.composer"] {
      guard let r = s.frames.at[part], r.width > 60 else { continue }
      // With the way back before it, the title may stand further right (a narrow column).
      if back { XCTAssertLessThanOrEqual(r.minX, title.minX + 1, "\(name): \(part)") } else { same(r.minX, title.minX, "\(name): \(part) unter dem Titel") }
      same(r.minX - from, end + T.pad - r.maxX, "\(name): \(part) gleicher Rand links und rechts")
      said += ", \(part == "page.text" ? "Nachrichten" : "Composer") \(n(r.minX))–\(n(r.maxX))"
    }
    note(said + ", … Ende \(s.frames.at["page.trail"].map { $0.width > 0 ? n($0.maxX) : "–" } ?? "–")")
  }

  private let quer = CGSize(width: 1210, height: 834), hoch = CGSize(width: 834, height: 1210)
  private func chat() { fake.store((0..<6).flatMap { i in [user("Frage \(i)"), jeff("Antwort \(i). " + String(repeating: "Die Abstände folgen jetzt einer Skala. ", count: 14))] }) }

  func testEveryTabStandsInTheSameFrame() async throws {
    chat()
    var bars: Set<Int> = [], heads: Set<Int> = []
    for (way, size) in [("quer", quer), ("hoch", hoch)] {
      for t in PadNav.Tab.allCases {
        let s = try await show(size, filled()) { pad in
          switch t {
          case .sessions: pad.show(.session("s1"))
          case .buzz: let c = BuzzView.Pick(community: "c", channel: self.make(BuzzCommunity.Channel.self, ["id": "k", "name": "allgemein", "dm": false])); pad.buzz.show(c, key: "k")
          case .mail: let m = self.make(MailThread.self, ["box": "b", "id": "m", "subject": "Termin", "last_at": 1, "last_from": "Lena Beispiel", "snippet": ""]); pad.mail.show(m, key: m.key)
          case .heute, .kalender, .eingang: break
          }
          pad.tab = t
        } ein: { if t == .eingang { $0.path.append("s1") } }
        let name = "\(way) \(t.name)"
        bars.insert(Int((try bar(s, name) * 2).rounded()))
        let left = t == .heute || t == .kalender ? nil : try list(s, name)
        let head = try s.rect("page.head")
        heads.insert(Int((head.midY * 2).rounded()))
        XCTAssertEqual(s.frames.low, 0, "\(name): nie um die Leiste des Systems (64 pt) nach unten gerückt, auch nicht beim Aufbau")
        if t != .kalender { try page(s, name, middle: left?.midY, from: left == nil ? 0 : PadLayout.list + 1, back: t == .eingang) }
        else { same(try s.rect("page.title").minX, T.pad, "\(name): linke Kante"); same(try s.rect("page.trail").maxX, size.width - T.pad, "\(name): rechte Kante") }
        s.window.isHidden = true
      }
    }
    XCTAssertEqual(bars.count, 1, "beim Tabwechsel springt die Leiste nicht"); XCTAssertEqual(heads.count, 1, "beim Tabwechsel springt kein Kopf")
  }

  /// The Eingang without an original: the card starts at the heads' height, on the reading column, centred.
  func testCardOnTheReadingColumn() async throws {
    for (way, size) in [("quer", quer), ("hoch", hoch)] {
      let s = try await show(size, filled()) { $0.tab = .eingang }
      let head = try list(s, "\(way) Karte"), card = try s.rect("page.card"), from = PadLayout.list + 1
      XCTAssertNotNil(s.frames.at["list.row"])
      same(card.minY, head.minY + T.pad, "\(way): die Karte beginnt mit dem Seitenrand unter der Leiste")
      same(card.minX - from, size.width - card.maxX, "\(way): gleicher Rand links und rechts")
      same(card.width, min(T.readWidth, size.width - from) - 2 * T.pad, "\(way): Lesebreite")
      s.window.isHidden = true
    }
  }

  func testFoldedListAndNewChat() async throws {
    for (way, size) in [("quer", quer), ("hoch", hoch)] {
      let s = try await show(size, filled()) { $0.newSession() }
      let left = try list(s, "\(way) neu").midY
      try page(s, "\(way) neue Session", middle: left, from: PadLayout.list + 1)
      s.pad.toggleList()
      try await Task.sleep(for: .milliseconds(700))
      let y = try bar(s, "\(way) Liste zu")
      same(try s.rect("bar.list").midY, y, "\(way): der Listenknopf steht in der Leiste"); same(try s.rect("bar.list").minX, T.pad, "\(way): am Rand")
      try page(s, "\(way) Liste zu")
      s.window.isHidden = true
    }
  }

  func testDocumentBesideTheChat() async throws {
    chat()
    let u = FileManager.default.temporaryDirectory.appendingPathComponent("rahmen.png")
    try UIGraphicsImageRenderer(size: CGSize(width: 40, height: 20)).pngData { $0.fill(CGRect(x: 0, y: 0, width: 40, height: 20)) }.write(to: u)
    for (way, size) in [("quer", quer), ("hoch", hoch)] {
      let s = try await show(size, filled()) { $0.show(.session("s1")) }
      XCTAssertTrue(try XCTUnwrap(s.pad.docs[.sessions]).show(u))
      try await Task.sleep(for: .milliseconds(900))
      _ = try bar(s, "\(way) Split")
      let doc = try s.rect("doc.head")
      let head = try s.rect("page.head")
      if way == "quer" { same(doc.midY, head.midY, "Split quer: beide Köpfe auf einer Höhe") }
      same(try s.rect("doc.trail").maxX, size.width - T.pad, "\(way) Split: × endet auf der Kante des Profils")
      note("\(way) Split: Kopf Chat y \(n(head.midY)), Kopf Dokument y \(n(doc.midY)), × Ende \(n(try s.rect("doc.trail").maxX))")
      try page(s, "\(way) Split", right: way == "quer" ? doc.minX - PadSplit.bar - T.pad : nil)
      s.window.isHidden = true
    }
  }

  /// Whatever the Eingang's count is, every tab stands where it stands without one.
  func testTheCountMovesNoTab() async throws {
    for (way, size) in [("quer", quer), ("hoch", hoch)] {
      var first: [String: CGRect] = [:]
      for count in [0, 13, 120] {
        let store = filled()
        store.sessions = (0..<count).map { i in make(Session.self, ["id": "w\(i)", "title": "Frage \(i)", "harness": "hermes", "area": "jeff", "state": "waiting", "updatedAt": 1]) }
        XCTAssertEqual(store.count, count)
        let s = try await show(size, store) { _ in }
        var at = s.frames.at.filter { $0.key.hasPrefix("tab.") }
        XCTAssertEqual(at.count, 6)
        at["Kapsel"] = try s.rect("bar.tabs")
        note("\(way) Zähler \(count): " + at.sorted { $0.value.minX < $1.value.minX }.map { "\($0.key) \(n($0.value.minX))–\(n($0.value.maxX))" }.joined(separator: ", "))
        if count == 0 { first = at; XCTAssertNil(s.frames.at["bar.count"]) }
        else {
          for (k, r) in at { XCTAssertEqual(r.minX, first[k]!.minX, accuracy: 0.5, "\(way) \(count): \(k) links"); XCTAssertEqual(r.maxX, first[k]!.maxX, accuracy: 0.5, "\(way) \(count): \(k) rechts") }
          let word = try s.rect("tab.Eingang"), badge = try s.rect("bar.count")
          note("\(way) Zähler \(count): Wort Ende \(n(word.maxX)), Zähler \(n(badge.minX))–\(n(badge.maxX)), y \(n(badge.minY))–\(n(badge.maxY)), Wort y ab \(n(word.minY))")
          XCTAssertGreaterThanOrEqual(badge.minX, word.maxX - T.s15 - 0.5, "\(way) \(count): der Zähler lässt das Wort frei")
          if count > 99 { XCTAssertGreaterThan(badge.width, 22, "99+ steht ganz auf der roten Fläche") }
          XCTAssertLessThanOrEqual(badge.maxX, word.maxX + T.s6, "\(way) \(count): der Zähler bleibt im eigenen Tab")
          XCTAssertLessThan(try s.rect("bar.count").maxX, try s.rect("tab.Kalender").minX, "\(way) \(count): der Zähler berührt den nächsten Tab nicht")
        }
        s.window.isHidden = true
      }
    }
  }

  /// The Bereich's name and the chat's title: one size (and one font, PadHead.font).
  func testHeadsShareOneSize() async throws {
    let s = try await show(quer, filled()) { $0.newSession() }
    let left = try s.rect("list.name"), right = try s.rect("page.name")
    XCTAssertEqual(left.height, right.height, accuracy: 0.5)
    note("Kopfschrift: Bereich \(n(left.height)) hoch, Titel \(n(right.height)) hoch")
  }

  /// A narrow picture over Alex' own words ends on the bubble's edge; on the iPhone it keeps its place.
  func testOwnPictureEndsOnTheBubble() async throws {
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let png = UIGraphicsImageRenderer(size: CGSize(width: 180, height: 400)).pngData { $0.fill(CGRect(x: 0, y: 0, width: 180, height: 400)) }
    var line = ChatLine.pending("Schau es dir bitte an.", [])
    line.local = [png]
    for pad in [true, false] {
      let f = Frames(), w = UIWindow(windowScene: scene)
      w.rootViewController = UIHostingController(rootView: MyBubble(line: line).environment(\.pad, pad).environment(\.padProbe) { f.at[$0] = $1 })
      w.frame = CGRect(x: 0, y: 0, width: 508, height: 800)
      w.isHidden = false
      defer { w.isHidden = true }
      try await Task.sleep(for: .milliseconds(500))
      let image = try XCTUnwrap(f.at["me.image"]), text = try XCTUnwrap(f.at["me.text"])
      note("\(pad ? "iPad" : "iPhone") Bild Ende \(n(image.maxX)), Blase Ende \(n(text.maxX))")
      if pad { XCTAssertEqual(image.maxX, text.maxX, accuracy: 0.5) }
      else { XCTAssertEqual(image.maxX, text.maxX - (220 - image.width) / 2, accuracy: 0.5, "iPhone unverändert") }
    }
  }

  /// Not paired: the server refuses everything. The request asks for the device's name off the main thread.
  func testNotPaired() async throws {
    let kind = await Task.detached { Device.kind }.value
    XCTAssertEqual(kind, UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone")
    fake.shut(true)
    let store = Store()
    await store.refresh()
    XCTAssertEqual(store.door, .unpaired)
    XCTAssertEqual(PadNav().notice(store), .unpaired)
    fake.shut(false)
  }

  /// Alex' picture: nothing from the server, "Ohne Bereich", the empty chat with Jeff.
  func testWithoutAServer() async throws {
    UserDefaults.standard.set("http://127.0.0.1:9", forKey: "serverURL")
    for (way, size) in [("quer", quer), ("hoch", hoch)] {
      let store = Store()
      await store.refresh()
      XCTAssertEqual(store.door, .down)
      let s = try await show(size, store) { _ in }
      _ = try bar(s, "\(way) ohne Verbindung")
      XCTAssertNotNil(s.frames.at["list.notice"], "der Hinweis steht statt „Lädt …“")
      try page(s, "\(way) ohne Verbindung", middle: try list(s, "\(way) ohne Verbindung").midY, from: PadLayout.list + 1)
      s.window.isHidden = true
    }
  }
}
