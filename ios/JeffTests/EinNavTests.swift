// The Eingang beside its list on the iPad (Core/EinNav.swift, Views/PadEingang.swift): which item is chosen, what comes
// after it, and that an open original stays. Runs on an iPad and an iPhone simulator. The server is FakeJeff.
import SwiftUI
import XCTest
@testable import Jeff

@MainActor final class EinNavTests: XCTestCase {
  private var was = false
  override func setUp() async throws { was = ChatKeep.on }
  override func tearDown() async throws { ChatKeep.on = was; PushRouter.shared.pending = nil }

  private func item(_ id: String, _ open: EinOpen = .none) -> EinItem { EinItem(id: id, title: id, preview: "", logo: "jeff", area: nil, since: 0, open: open) }
  private func items(_ ids: String) -> [EinItem] { ids.map { item(String($0)) } }

  // MARK: Rules

  func testFirstIsChosenAndStays() {
    let e = EinNav()
    e.sync([]); XCTAssertNil(e.pick)
    e.sync(items("abc")); XCTAssertEqual(e.pick, "a", "beim Öffnen steht der erste Eintrag rechts")
    let page = e.page
    e.sync(items("xcab")); XCTAssertEqual(e.pick, "a", "Neues und Umsortieren lassen die Auswahl stehen")
    XCTAssertEqual(e.page, page, "die Karte wird nicht neu gebaut")
  }

  func testLateLoading() {
    let e = EinNav()
    e.sync([], settled: false)
    e.sync(items("b"), settled: false); XCTAssertEqual(e.pick, "b")
    e.sync(items("ab"), settled: false); XCTAssertEqual(e.pick, "a", "solange geladen wird, steht der erste da")
    e.sync(items("ab"), settled: true); e.sync(items("xab"), settled: true)
    XCTAssertEqual(e.pick, "a")
    e.sync(items("yxab"), settled: false); XCTAssertEqual(e.pick, "a", "ein späterer Ausfall ändert nichts mehr")
    let f = EinNav()
    f.sync(items("ab"), settled: false); f.choose(item("b"), in: items("ab")); f.sync(items("xab"), settled: false)
    XCTAssertEqual(f.pick, "b", "was Alex wählt, bleibt auch während des Ladens")
  }

  func testNextThenPrevious() {
    let e = EinNav()
    e.sync(items("abcd")); e.choose(item("b"), in: items("abcd"))
    e.sync(items("acd")); XCTAssertEqual(e.pick, "c")
    e.sync(items("ad")); XCTAssertEqual(e.pick, "d")
    e.sync(items("a")); XCTAssertEqual(e.pick, "a", "unten ist nichts mehr: der vorherige")
    e.sync([]); XCTAssertNil(e.pick); XCTAssertNil(e.last)
    e.sync(items("z")); XCTAssertEqual(e.pick, "z", "nach dem leeren Eingang wieder der erste")
    e.sync(items("abz")); e.choose(item("a"), in: items("abz"))
    e.sync(items("z")); XCTAssertEqual(e.pick, "z", "zwei zugleich weg")
    e.sync(items("pq")); XCTAssertEqual(e.pick, "p", "alles neu")
  }

  func testUndoChoosesAgain() {
    let e = EinNav()
    e.sync(items("abc")); e.sync(items("bc")); XCTAssertEqual(e.pick, "b")
    e.undo("a"); XCTAssertEqual(e.pick, "b")
    e.sync(items("abc")); XCTAssertEqual(e.pick, "a")
    e.choose(item("c"), in: items("abc")); e.sync(items("cab")); XCTAssertEqual(e.pick, "c", "nur einmal")
    e.undo("a"); e.choose(item("b"), in: items("bc")); e.sync(items("abc")); XCTAssertEqual(e.pick, "b", "Alex hat inzwischen selbst gewählt")
  }

  func testOriginalStaysWhenItsItemGoes() {
    let e = EinNav()
    e.sync(items("abc")); e.show("s1", of: "a"); XCTAssertEqual(e.path.count, 1)
    e.sync(items("bc")); XCTAssertEqual(e.path.count, 1); XCTAssertEqual(e.pick, "a"); XCTAssertEqual(e.last?.id, "a")
    e.sync(items("c")); XCTAssertEqual(e.path.count, 1)
    e.path = NavigationPath(); e.sync(items("c")); XCTAssertEqual(e.pick, "c", "erst auf dem Rückweg geht es weiter")
    e.show("s2", of: "a"); XCTAssertTrue(e.path.isEmpty, "eine späte Antwort öffnet nichts über einer anderen Karte")
    e.show("s2", of: "c"); e.choose(item("c"), in: items("c")); XCTAssertTrue(e.path.isEmpty, "die Zeile führt zurück zur Karte")
  }

  func testFollowsItsConversation() {
    let dm = EinOpen.buzz(community: "c", channel: "d", root: nil)
    let e = EinNav()
    e.sync([item("buzz:d:1", dm), item("b")])
    let page = e.page, moved = e.sync([item("b"), item("buzz:d:2", dm)])
    XCTAssertEqual(moved?.from, "buzz:d:1"); XCTAssertEqual(moved?.to, "buzz:d:2")
    XCTAssertEqual(e.pick, "buzz:d:2", "eine neue Nachricht im selben Gespräch"); XCTAssertEqual(e.page, page)
    XCTAssertEqual(item("wa:49@s.whatsapp.net:12").source, "wa:49@s.whatsapp.net")
    XCTAssertNotEqual(item("x", .buzz(community: "c", channel: "d", root: "r")).source, item("y", dm).source, "ein Thread ist ein eigenes Gespräch")
  }

  func testMailFolder() {
    let e = EinNav()
    e.sync(items("ab")); e.chooseFolder(); XCTAssertTrue(e.folder)
    e.sync(items("b")); XCTAssertTrue(e.folder, "Mail bleibt stehen")
    e.choose(item("b"), in: items("b")); XCTAssertFalse(e.folder); XCTAssertEqual(e.pick, "b")
  }

  func testWideAndNarrow() {
    let pad = PadNav(), nav = AppNav(), store = Store(), router = PushRouter.shared
    pad.tab = .eingang
    nav.ein.sync(items("ab")); nav.ein.show("s1", of: "a")
    pad.toPhone(nav, router, store, openSession: "s1")
    XCTAssertEqual(nav.tab, 1); XCTAssertNil(router.pending); XCTAssertEqual(nav.ein.path.count, 1, "die Session bleibt im Eingang offen")
    pad.toPad(nav, store, openSession: "s1", front: nil)
    XCTAssertEqual(pad.tab, .eingang); XCTAssertEqual(nav.ein.path.count, 1); XCTAssertEqual(nav.ein.pick, "a")
    nav.ein.chooseFolder(); pad.toPhone(nav, router, store, openSession: nil)
    XCTAssertEqual(nav.ein.path.count, 1, "Mail liegt schmal über der Liste")
    pad.tab = .mail; pad.toPhone(nav, router, store, openSession: nil)
    XCTAssertTrue(nav.ein.path.isEmpty, "nichts öffnet sich ungesehen")
  }

  // MARK: The whole app

  private func make<T: Decodable>(_ t: T.Type, _ j: [String: Any]) -> T { try! JSONDecoder().decode(T.self, from: JSONSerialization.data(withJSONObject: j)) }
  private func until(_ what: String, _ ok: () -> Bool) async throws {
    for _ in 0..<80 { if ok() { return }; try await Task.sleep(for: .milliseconds(100)) }
    XCTFail(what)
  }

  func testCardsOriginalUndoAndNotice() async throws {
    ChatKeep.on = true
    let fake = try await FakeJeff()
    defer { fake.stop() }
    let store = Store(), nav = AppNav()
    store.config = make(AppConfig.self, ["user": ["name": "Du"], "agent": ["name": "Jeff"], "areas": [["id": "jeff", "label": "Jeff App"]]])
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let w = UIWindow(windowScene: scene)
    w.rootViewController = UIHostingController(rootView: EingangView().environment(store).environment(nav).environment(PadNav()).environment(Chat()).environment(GPTLive()).environment(\.pad, true))
    w.frame = CGRect(x: 0, y: 0, width: 1210, height: 834)
    w.isHidden = false
    defer { w.isHidden = true }
    try await Task.sleep(for: .milliseconds(300))
    XCTAssertNil(nav.ein.pick)
    // The sessions come after the tab is open.
    store.sessions = [("s1", 30.0), ("s2", 20), ("s3", 10)].map { make(Session.self, ["id": $0.0, "title": $0.0, "harness": "hermes", "area": "jeff", "state": "replied", "answer": "Fertig.", "updatedAt": $0.1, "stateAt": $0.1]) }
    store.wa = [make(WaChat.self, ["id": "49@s", "name": "Nina", "group": false, "unread": 1, "at": 5])]
    let ids = store.eingang.map(\.id)
    XCTAssertEqual(ids.count, 4)
    try await until("der erste ist gewählt") { nav.ein.pick == ids[0] }

    await store.mark(store.eingang[0], later: false)
    try await until("Erledigt: der nächste") { nav.ein.pick == ids[1] }
    nav.ein.undo(store.held?.id); await store.undoHeld()
    try await until("Rückgängig wählt ihn wieder") { nav.ein.pick == ids[0] }

    PushRouter.shared.pending = .item(ids[2])
    try await until("die Mitteilung öffnet ihr Original") { nav.ein.pick == ids[2] && nav.ein.path.count == 1 && PushRouter.shared.pending == nil }
    store.sessions.removeAll { $0.id == "s3" }
    try await Task.sleep(for: .milliseconds(400))
    XCTAssertEqual(nav.ein.path.count, 1, "das Original bleibt offen")
    nav.ein.path = NavigationPath()
    try await until("zurück: weiter mit dem nächsten") { nav.ein.pick == ids[3] }

    PushRouter.shared.pending = .item(ids[3])
    try await until("ohne Ziel: nur die Karte") { PushRouter.shared.pending == nil }
    XCTAssertTrue(nav.ein.path.isEmpty)
    XCTAssertNil(store.eingang.last?.mainLabel)
    XCTAssertFalse(fake.requests.contains { $0.hasSuffix("/send") || $0.hasSuffix("/decide") }, "nichts gesendet")
  }
}
