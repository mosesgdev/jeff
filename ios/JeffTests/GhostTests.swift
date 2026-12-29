// The Wegwerf-Chat on iPhone and iPad (Alex, 29 Dec; Views/Ghost.swift): how it starts, that no list or count has it,
// the way back to the open one, putting away, Behalten and the search. FakeJeff only.
import SwiftUI
import XCTest
@testable import Jeff

@MainActor final class GhostTests: XCTestCase {
  private var srv: FakeJeff!
  private var store: Store!
  override func setUp() async throws {
    srv = try await FakeJeff()
    store = Store()
    store.config = make(AppConfig.self, ["user": ["name": "Alex"], "agent": ["name": "Jeff"], "areas": [["id": "app", "label": "Muster App"]]])
  }
  override func tearDown() async throws { srv.stop(); GhostCarry.held = nil }

  private func make<T: Decodable>(_ t: T.Type, _ j: [String: Any]) -> T { try! JSONDecoder().decode(T.self, from: JSONSerialization.data(withJSONObject: j)) }
  private func raw(_ j: [String: Any]) -> [String: Any] { ["id": "s1", "title": "Was heißt Umlaufbeschluss", "harness": "hermes", "state": "replied", "updatedAt": 1, "createdAt": 1, "ghost": true, "archived": true].merging(j) { $1 } }
  private func ses(_ j: [String: Any] = [:]) -> Session { make(Session.self, raw(j)) }

  func testStartIsMarkedAndNeverSorted() async throws {
    srv.say("/sessions/start", raw(["state": "running"]))
    let chat = Chat(remember: false)
    await chat.send("Was heißt Umlaufbeschluss?", ghost: true, store: store)
    XCTAssertNil(chat.error)
    let b = try XCTUnwrap(srv.sent("/sessions/start").first)
    XCTAssertEqual(b["ghost"] as? Bool, true)
    XCTAssertNil(b["project"])
    XCTAssertTrue(b["area"] is NSNull)
    XCTAssertEqual(store.openGhost?.id, "s1")
  }

  func testNoListAndNoCountHasIt() {
    for state in ["running", "replied", "waiting", "failed"] {
      store.sessions = [ses(["state": state, "stateAt": Date().timeIntervalSince1970 * 1000])]
      XCTAssertEqual(store.count, 0, state)
      XCTAssertFalse(store.watchNeed, state)
      XCTAssertTrue(HomeStatus.groups(store.sessions, areas: store.config!.areas, now: store.clock).isEmpty, state)
      XCTAssertTrue(PadList.groups(area: nil, areas: ["app"], index: SessionIndex(store.sessions), sessions: store.sessions, projects: [], query: "", now: 100).flatMap(\.rows).isEmpty, state)
      XCTAssertEqual(store.openGhost?.waitsAsGhost, state == "waiting" || state == "failed", state)
    }
  }

  func testTheOpenOneEndsAndAnotherTakesItsPlace() async throws {
    let old = ses(["id": "alt", "ghostEnded": 5, "autoHidden": true]), now = ses(["createdAt": 9])
    store.sessions = [old, now]
    XCTAssertEqual(store.openGhost?.id, "s1")
    srv.say("/s1/end", raw(["state": "running", "ghostEnded": 9, "autoHidden": true]))
    try await store.endGhost(now)
    XCTAssertNil(store.openGhost)
    XCTAssertEqual(srv.sent("/s1/end").count, 1)
    XCTAssertFalse(srv.requests.contains { $0.contains("stop") }, "nichts wird abgebrochen")
    XCTAssertEqual(store.sessions.first { $0.id == "s1" }?.state, .running)
  }

  func testKeepMakesItOrdinary() async throws {
    let s = ses()
    store.sessions = [s]
    srv.say("/s1/keep", ["id": "s1", "title": "Was heißt Umlaufbeschluss", "harness": "hermes", "state": "replied", "updatedAt": 1, "archived": false, "areaPending": true])
    try await store.keepGhost(s)
    XCTAssertNil(store.openGhost)
    XCTAssertEqual(store.sessions.first?.archived, false)
  }

  func testTheIPadSearchFindsIt() {
    for j in [[:], ["ghostEnded": 5, "autoHidden": true]] as [[String: Any]] {
      let l = [ses(j)]
      XCTAssertEqual(PadList.groups(area: nil, areas: ["app"], index: SessionIndex(l), sessions: l, projects: [], query: "umlauf", now: 100).flatMap(\.rows).map(\.id), ["s1"])
    }
  }

  func testTheWordsGoAlongOnce() {
    GhostCarry.held = ("s1", "halb getippt", [])
    XCTAssertNil(GhostCarry.take("s2"))
    XCTAssertEqual(GhostCarry.take("s1")?.text, "halb getippt")
    XCTAssertNil(GhostCarry.take("s1"))
  }

  private var startPage: AnyView { UIDevice.current.userInterfaceIdiom == .pad ? AnyView(PadStart().environment(PadNav())) : AnyView(StartPage()) }

  /// The start page's field: a Wegwerf-Chat has no Bereich and is never sorted; the next one is ordinary again.
  func testTheStartFieldsGhost() async throws {
    srv.say("/sessions/start", raw(["state": "running"]))
    let d = StartDraft()
    d.place = .area("app", nil); d.ghost = true; d.text = "Was heißt Umlaufbeschluss?"
    XCTAssertEqual(d.target(store), NewTarget(area: nil, project: nil))
    let s = await d.send(store)
    XCTAssertEqual(s?.id, "s1")
    let b = try XCTUnwrap(srv.sent("/sessions/start").first)
    XCTAssertEqual(b["ghost"] as? Bool, true); XCTAssertNil(b["project"]); XCTAssertTrue(b["area"] is NSNull)
    XCTAssertFalse(d.ghost); XCTAssertTrue(d.isEmpty)
  }

  /// The real screens: the ghost on and off by its own button, the words stay in the same field.
  func testSwitchingKeepsTheWords() async throws {
    try tree(true); defer { try? tree(false) }
    for view in [AnyView(JeffChatView(fresh: true)), AnyView(NewSessionView(areaId: "app", focus: false) { _ in }), startPage] {
      for p in ["jeff:neu", "neu:app/", "s1", StartDraft.key] { ChatKeep.shared.draft(p, "", []) }
      let w = try window(view)
      defer { w.isHidden = true }
      try await Task.sleep(for: .milliseconds(700))
      let field = try XCTUnwrap(find(w))
      field.insertText("Was heißt Umlaufbeschluss?")
      for on in [true, false] {
        try await Task.sleep(for: .milliseconds(200))
        let b = try XCTUnwrap(element(w, "Wegwerf-Chat"), "Geist-Knopf")
        XCTAssertTrue(b.accessibilityActivate())
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(element(w, GhostLine.text) != nil, on)
        XCTAssertEqual(find(w)?.text, "Was heißt Umlaufbeschluss?")
      }
    }
  }

  /// The simulator builds the accessibility tree only for a client (as in WegeTests).
  private func tree(_ on: Bool) throws {
    typealias Set = @convention(c) (Int32) -> Void
    let lib = try XCTUnwrap(dlopen((ProcessInfo.processInfo.environment["IPHONE_SIMULATOR_ROOT"] ?? "") + "/usr/lib/libAccessibility.dylib", RTLD_NOW))
    unsafeBitCast(try XCTUnwrap(dlsym(lib, "_AXSSetAutomationEnabled")), to: Set.self)(on ? 1 : 0)
  }
  private func find(_ v: UIView) -> UITextView? { (v as? UITextView) ?? v.subviews.lazy.compactMap { self.find($0) }.first }
  private func element(_ o: NSObject, _ label: String, _ depth: Int = 0) -> NSObject? {
    if o.accessibilityLabel == label { return o }
    guard depth < 60 else { return nil }
    let kids = (o.accessibilityElements as? [NSObject] ?? []) + ((o as? UIView)?.subviews ?? [])
    return kids.lazy.compactMap { self.element($0, label, depth + 1) }.first
  }
  private func window(_ v: some View, dark: Bool = false) throws -> UIWindow {
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let w = UIWindow(windowScene: scene)
    w.overrideUserInterfaceStyle = dark ? .dark : .light
    let pad = UIDevice.current.userInterfaceIdiom == .pad
    w.rootViewController = UIHostingController(rootView: NavigationStack { v }.environment(\.pad, pad).environment(store).environment(AppNav()).environment(GPTLive()).environment(Chat(remember: false)))
    w.isHidden = false
    return w
  }

  /// Pictures with made-up data (only with TEST_RUNNER_SHOTS set).
  func testShots() async throws {
    guard let dir = ProcessInfo.processInfo.environment["SHOTS"] else { throw XCTSkip("no SHOTS") }
    try tree(true); defer { try? tree(false) }
    srv.store([user("Was heißt Umlaufbeschluss?"), jeff("Ein Beschluss, den alle schriftlich fassen, ohne sich zu versammeln.")])
    for name in ["aus", "an", "bereich-an", "offen", "wartet", "chat"] {
      for dark in [false, true] {
        store.sessions = name == "offen" || name == "chat" ? [ses()] : name == "wartet" ? [ses(["state": "waiting"])] : []
        for p in ["jeff:neu", "neu:app/", "s1"] { ChatKeep.shared.draft(p, "", []) }
        let v = name == "chat" ? AnyView(SessionView(id: "s1")) : name == "bereich-an" ? AnyView(NewSessionView(areaId: "app", focus: false) { _ in }) : AnyView(JeffChatView(fresh: true))
        let w = try window(v, dark: dark)
        try await Task.sleep(for: .milliseconds(1100))
        if name.hasSuffix("an") { find(w)?.insertText("Was heißt Umlaufbeschluss?"); _ = element(w, "Wegwerf-Chat")?.accessibilityActivate(); try await Task.sleep(for: .milliseconds(500)) }
        let img = UIGraphicsImageRenderer(bounds: w.bounds).image { _ in w.drawHierarchy(in: w.bounds, afterScreenUpdates: true) }
        try img.pngData()!.write(to: URL(fileURLWithPath: "\(dir)/ios-\(UIDevice.current.userInterfaceIdiom == .pad ? "pad" : "phone")-\(name)-\(dark ? "dunkel" : "hell").png"))
        w.isHidden = true
      }
    }
  }
}
