// A new session without a Bereich on iPhone and iPad (Alex, 29 Dec; Views/AreaAsk.swift): Jeff sorts it, asks when it is
// unclear, says where he put it, and a throwaway question that was put away is found and brought back. FakeJeff only.
import SwiftUI
import XCTest
@testable import Jeff

@MainActor final class AreaAskTests: XCTestCase {
  private var srv: FakeJeff!
  private var store: Store!
  override func setUp() async throws {
    srv = try await FakeJeff()
    store = Store()
    store.config = make(AppConfig.self, ["user": ["name": "Alex"], "agent": ["name": "Jeff"], "areas": [["id": "app", "label": "Muster App"], ["id": "firma", "label": "Musterfirma"], ["id": "privat", "label": "Privat"]]])
  }
  override func tearDown() async throws { srv.stop() }

  private func make<T: Decodable>(_ t: T.Type, _ j: [String: Any]) -> T { try! JSONDecoder().decode(T.self, from: JSONSerialization.data(withJSONObject: j)) }
  private func raw(_ j: [String: Any]) -> [String: Any] { ["id": "s1", "title": "Kannst du das buchen?", "harness": "hermes", "state": "replied", "updatedAt": 1, "seenAt": 5].merging(j) { $1 } }
  private func ses(_ j: [String: Any]) -> Session { make(Session.self, raw(j)) }
  private let ask: [[String: Any]] = [["area": "app", "project": "fein", "projectName": "Fehler & Feinschliff im ganzen Programm"], ["area": "firma"], ["area": "privat"]]

  func testAStartWithoutABereichIsSorted() async throws {
    srv.say("/sessions/start", raw(["state": "running", "areaPending": true]))
    let chat = Chat(remember: false)
    await chat.send("Rezept für Knödel", store: store)
    XCTAssertNil(chat.error)
    let b = try XCTUnwrap(srv.sent("/sessions/start").first)
    XCTAssertEqual(b["project"] as? String, "@auto")
    XCTAssertTrue(b["area"] is NSNull)
  }

  func testTheQuestionShowsOnlyWhileItIsOpen() {
    let areas = store.config!.areas
    XCTAssertEqual(AreaAskRow.options(ses(["areaAsk": ask]), areas: areas).map(\.area), ["app", "firma", "privat"])
    XCTAssertEqual(AreaAskRow.options(ses(["areaAsk": ask + [["area": "weg"]]]), areas: areas).count, 3, "unbekannter Bereich")
    XCTAssertTrue(AreaAskRow.options(ses(["areaAsk": ask, "area": "app"]), areas: areas).isEmpty)
    XCTAssertTrue(AreaAskRow.options(ses(["areaAsk": ask, "state": "done"]), areas: areas).isEmpty)
    XCTAssertTrue(AreaAskRow.options(ses([:]), areas: areas).isEmpty)
  }

  func testAnswersGoToTheServer() async throws {
    let s = ses(["areaAsk": ask])
    store.sessions = [s]
    srv.say("/s1/move", raw(["area": "app", "project": "fein"]))
    try await store.move(s, "app", "fein")
    XCTAssertEqual(store.sessions.first?.area, "app")
    XCTAssertNil(store.sessions.first?.areaAsk)
    try await store.move(s, nil)
    let sent = srv.sent("/s1/move")
    XCTAssertEqual(sent.first?["project"] as? String, "fein")
    XCTAssertTrue(sent.last?["area"] is NSNull)
    XCTAssertNil(sent.last?["project"])
    srv.say("/s1/archive", raw([:]))
    try await store.unarchive(s)
    XCTAssertEqual(srv.sent("/s1/archive").first?["archived"] as? Bool, false)
  }

  func testTheHeadSaysWhereJeffPutIt() {
    XCTAssertEqual(store.place(ses(["area": "app", "areaAuto": true])), "Muster App · automatisch")
    XCTAssertEqual(store.place(ses(["area": "app"])), "Muster App")
    XCTAssertNil(store.place(ses([:])))
  }

  func testTheIPadSearchFindsWhatWasPutAway() {
    let list = [ses(["id": "weg", "title": "Rezept für Knödel", "archived": true, "autoHidden": true]), ses(["id": "alt", "title": "Rezept alt", "archived": true])]
    let ids = { (q: String) in PadList.groups(area: nil, areas: ["app"], index: SessionIndex(list), sessions: list, projects: [], query: q, now: 100).flatMap(\.rows).map(\.id) }
    XCTAssertEqual(ids("rezept"), ["weg"])
    XCTAssertEqual(ids(""), [])
  }

  /// Jeff's answer to the question while Alex types: the same chat stays, with his words.
  func testABereichSetMeanwhileKeepsTheWords() async throws {
    srv.store([user("Kannst du das buchen?"), jeff("Gern.")])
    store.sessions = [ses(["areaAsk": ask])]
    let w = try window(SessionView(id: "s1"))
    defer { w.isHidden = true }
    try await Task.sleep(for: .milliseconds(900))
    let field = try XCTUnwrap(find(w, UITextView.self) ?? find(w, UITextField.self))
    (field as? UITextView)?.insertText("halb getippt"); (field as? UITextField)?.insertText("halb getippt")
    try await Task.sleep(for: .milliseconds(200))
    store.sessions = [ses(["area": "app", "areaAuto": true])]
    try await Task.sleep(for: .milliseconds(500))
    let now = find(w, UITextView.self) ?? find(w, UITextField.self)
    XCTAssertTrue(now === field, "derselbe Chat")
    XCTAssertEqual((now as? UITextView)?.text ?? (now as? UITextField)?.text, "halb getippt")
  }

  private func find<V: UIView>(_ v: UIView, _: V.Type) -> UIView? {
    if v is V { return v }
    return v.subviews.lazy.compactMap { self.find($0, V.self) }.first
  }
  private func window(_ v: some View, dark: Bool = false) throws -> UIWindow {
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let w = UIWindow(windowScene: scene)
    w.overrideUserInterfaceStyle = dark ? .dark : .light
    w.rootViewController = UIHostingController(rootView: NavigationStack { v }.environment(store).environment(AppNav()).environment(GPTLive()).environment(Chat(remember: false)))
    w.isHidden = false
    return w
  }

  /// Pictures with made-up data (only with TEST_RUNNER_SHOTS set).
  func testShots() async throws {
    guard let dir = ProcessInfo.processInfo.environment["SHOTS"] else { throw XCTSkip("no SHOTS") }
    srv.store([user("Kannst du das buchen?"), jeff("Gern. Ich habe drei Möglichkeiten gefunden, die in die Woche passen.")])
    for (name, j) in [("frage", ["areaAsk": ask]), ("klar", ["area": "app", "areaAuto": true]), ("weg", ["archived": true, "autoHidden": true])] as [(String, [String: Any])] {
      for dark in [false, true] {
        store.sessions = [ses(j)]
        let w = try window(SessionView(id: "s1"), dark: dark)
        try await Task.sleep(for: .milliseconds(1500))
        let img = UIGraphicsImageRenderer(bounds: w.bounds).image { _ in w.drawHierarchy(in: w.bounds, afterScreenUpdates: true) }
        try img.pngData()!.write(to: URL(fileURLWithPath: "\(dir)/ios-\(UIDevice.current.userInterfaceIdiom == .pad ? "pad" : "phone")-\(name)-\(dark ? "dunkel" : "hell").png"))
        w.isHidden = true
      }
    }
  }
}
