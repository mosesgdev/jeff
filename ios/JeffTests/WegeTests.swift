// The ways between session, coordinator and project page, and a session's own artifacts (Alex, 29 Dec; Views/Wege.swift).
// Real views in a window of their own against FakeJeff. With TEST_RUNNER_SHOTS set they also leave pictures there.
import SwiftUI
import XCTest
@testable import Jeff

@MainActor final class WegeTests: XCTestCase {
  private var was = false
  private var fake: FakeJeff!
  override func setUp() async throws { was = ChatKeep.on; fake = try await FakeJeff() }
  override func tearDown() async throws { ChatKeep.on = was; fake.stop() }

  private func make<T: Decodable>(_ t: T.Type, _ j: [String: Any]) -> T { try! JSONDecoder().decode(T.self, from: JSONSerialization.data(withJSONObject: j)) }
  private func ses(_ id: String, _ title: String, _ j: [String: Any] = [:]) -> Session {
    make(Session.self, ["id": id, "title": title, "harness": "hermes", "area": "jeff", "state": "replied", "updatedAt": 1, "stateAt": 1, "seenAt": 5].merging(j) { $1 })
  }
  private func art(_ id: String, _ title: String, _ kind: String, _ at: Double) -> [String: Any] {
    ["id": id, "url": "https://example.com/\(id)", "title": title, "kind": kind, "updated": "", "session": "s1", "sessionTitle": "x", "at": at]
  }
  private func projects(_ area: String, _ ps: [(String, String, Bool)]) -> [String: Any] {
    ["projects": ps.map { ["id": $0.0, "area": area, "name": $0.1, "path": "p/\($0.0)", "updated": 1, "goal": "Ein Ziel in einem Satz.", "coordinator": $0.2] as [String: Any] }, "vault": "p"]
  }
  /// Two Bereiche: one project with a coordinator, one without; the other Bereich has a coordinator, too.
  private func filled() -> Store {
    let s = Store()
    s.config = make(AppConfig.self, ["user": ["name": "Du"], "agent": ["name": "Jeff"], "areas": [["id": "jeff", "label": "Jeff App"], ["id": "shop", "label": "Shop"], ["id": "leer", "label": "Privat"]]])
    let all = ["jeff": projects("jeff", [("uhr", "Uhr und Mitteilungen", true), ("fein", "Feinschliff", false)]), "shop": projects("shop", [("kasse", "Kasse", true)]), "leer": projects("leer", [])]
    for (a, j) in all { s.projects[a] = make(ProjectList.self, j); fake.get("/api/projects?area=\(a)", j) }
    s.sessions = [
      ses("s1", "Abstände im Kopf angleichen", ["project": "uhr", "projectAuto": true, "updatedAt": 9]),
      ses("kid", "Farben prüfen", ["project": "uhr", "parent": "s1", "updatedAt": 3]),
      ses("s2", "Leere Zustände", ["project": "fein", "updatedAt": 8]),
      ses("lose", "Ohne Projekt gestartet", ["updatedAt": 7]),
      ses("ko", "Koordinator Uhr", ["project": "uhr", "coordinator": "uhr", "updatedAt": 6]),
    ]
    fake.get("/api/projects/artifacts/session?id=s1", ["artifacts": [art("neu", "Entwurf Kopfzeile", "site", 1_800_000_000_000), art("alt", "Plan", "document", 1_700_000_000_000)]])
    fake.store([user("Bitte die Abstände angleichen."), jeff("Fertig. Der Entwurf liegt als Artefakt bereit.")])
    return s
  }

  // MARK: Rules

  func testThePillLeadsToTheCoordinatorElseToTheProject() {
    let st = filled(), at = { (id: String) in ProjectPlace.of(st.sessions.first { $0.id == id }!, st) }
    XCTAssertEqual(at("s1"), ProjectPlace(area: "jeff", id: "uhr")); XCTAssertEqual(at("s1")?.label(st), "Zum Koordinator")
    XCTAssertEqual(at("kid"), ProjectPlace(area: "jeff", id: "uhr"), "eine Unter-Session genauso")
    XCTAssertEqual(at("s2"), ProjectPlace(area: "jeff", id: "fein", page: true)); XCTAssertEqual(at("s2")?.label(st), "Zum Projekt")
    XCTAssertEqual(at("ko"), ProjectPlace(area: "jeff", id: "uhr", page: true), "der Koordinator führt weiter zur Projektseite")
    XCTAssertNil(at("lose"))
    st.projects = [:]
    XCTAssertNil(at("s1"), "ohne geladene Projekte führt nichts ins Leere")
  }

  func testTheListAndTheMenuOpenTheCoordinator() {
    let st = filled(), pad = PadNav(), nav = AppNav()
    pad.show(.session("s2")); pad.path.append("kid")
    pad.project(st.project("jeff", "uhr")!)
    XCTAssertEqual(pad.open, .coordinator("jeff", "uhr")); XCTAssertTrue(pad.path.isEmpty)
    pad.project(st.project("jeff", "fein")!)
    XCTAssertEqual(pad.open, .project("jeff", "fein"))
    // The window gets narrow: the same place on the phone's stack.
    pad.toPhone(nav, PushRouter.shared, st, openSession: nil)
    XCTAssertEqual(nav.go, .project(ProjectPlace(area: "jeff", id: "fein", page: true)))
    nav.menu = true; nav.tab = 2
    nav.pick(ProjectPlace(area: "shop", id: "kasse"))
    XCTAssertEqual(nav.area, "shop"); XCTAssertEqual(nav.tab, 0); XCTAssertFalse(nav.menu)
    XCTAssertEqual(nav.go, .project(ProjectPlace(area: "shop", id: "kasse")))
    XCTAssertEqual(["jeff", "shop", "leer"].map { st.coordinated($0).map(\.id) }, [["uhr"], ["kasse"], []], "Bereich ohne Projekte: keine Zeile")
  }

  func testASessionsArtifactsAreItsOwn() async {
    let st = filled()
    await st.loadSessionArtifacts("s1")
    XCTAssertEqual(st.sessionArtifacts["s1"]?.map(\.id), ["neu", "alt"])
    fake.get("/api/projects/artifacts/session?id=lose", ["artifacts": []])
    await st.loadSessionArtifacts("lose"); await st.loadSessionArtifacts("kid")
    XCTAssertEqual(st.sessionArtifacts["lose"], []); XCTAssertNil(st.sessionArtifacts["kid"], "eine fehlgeschlagene Antwort ist kein leeres Ergebnis")
  }

  // MARK: On screen

  private func show<V: View>(_ v: V, _ name: String, _ size: CGSize? = nil, dark: Bool = false) async throws -> UIWindow {
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let w = UIWindow(windowScene: scene)
    if let size { w.frame = CGRect(origin: .zero, size: size) }
    w.overrideUserInterfaceStyle = dark ? .dark : .light
    let vc = UIHostingController(rootView: v)
    if size != nil { vc.traitOverrides.horizontalSizeClass = .regular }
    w.rootViewController = vc
    w.isHidden = false
    addTeardownBlock { @MainActor in w.isHidden = true }
    try await Task.sleep(for: .milliseconds(1800))
    try snap(w, name)
    return w
  }
  private func snap(_ w: UIWindow, _ name: String) throws {
    guard let dir = ProcessInfo.processInfo.environment["SHOTS"] else { return }
    let img = UIGraphicsImageRenderer(bounds: w.bounds).image { _ in w.drawHierarchy(in: w.bounds, afterScreenUpdates: true) }
    try img.pngData()!.write(to: URL(fileURLWithPath: "\(dir)/wege-\(name).png"))
  }

  /// The simulator builds the accessibility tree only for a client (as KIF does it).
  private func tree(_ on: Bool) throws {
    typealias Set = @convention(c) (Int32) -> Void
    let lib = try XCTUnwrap(dlopen((ProcessInfo.processInfo.environment["IPHONE_SIMULATOR_ROOT"] ?? "") + "/usr/lib/libAccessibility.dylib", RTLD_NOW))
    unsafeBitCast(try XCTUnwrap(dlsym(lib, "_AXSSetAutomationEnabled")), to: Set.self)(on ? 1 : 0)
  }
  /// The part Alex taps, found as VoiceOver finds it.
  private func tap(_ label: String, in w: UIWindow, line: UInt = #line) async throws {
    func find(_ o: NSObject, _ depth: Int = 0) -> NSObject? {
      if depth > 60 { return nil }
      if o.isAccessibilityElement, o.accessibilityLabel?.hasPrefix(label) == true { return o }
      if let v = o as? UIView, v.isHidden { return nil }
      for c in (o.accessibilityElements as? [NSObject] ?? []) + ((o as? UIView)?.subviews.reversed() ?? []) { if let f = find(c, depth + 1) { return f } }
      return nil
    }
    let e = try XCTUnwrap(find(w), "„\(label)“ nicht gefunden", line: line)
    XCTAssertTrue(e.accessibilityActivate(), "„\(label)“ reagiert nicht", line: line)
    try await Task.sleep(for: .milliseconds(1200))
  }

  /// Session → coordinator → back → session, by the head's pill; from the coordinator on to the project's page.
  func testPillThereAndBack() async throws {
    try XCTSkipIf(UIDevice.current.userInterfaceIdiom == .pad, "iPhone")
    try tree(true); defer { try? tree(false) }
    ChatKeep.on = false
    let st = filled(), nav = AppNav()
    st.sessionsLoaded = true
    let w = try await show(NavigationStack { SessionView(id: "s1") }.environment(st).environment(nav).environment(Chat()).environment(GPTLive()), "tap-0")
    func stack(_ vc: UIViewController?) -> UINavigationController? { (vc as? UINavigationController) ?? vc?.children.lazy.compactMap { stack($0) }.first }
    let n = try XCTUnwrap(stack(w.rootViewController))
    try await tap("Abstände im Kopf angleichen", in: w)
    XCTAssertEqual(n.viewControllers.count, 2, "ein Tipp zum Koordinator"); try snap(w, "tap-1")
    try await tap("Koordinator Uhr", in: w)
    XCTAssertEqual(n.viewControllers.count, 3, "und weiter zur Projektseite"); try snap(w, "tap-2")
    try await tap("Zurück", in: w)
    XCTAssertEqual(n.viewControllers.count, 2)
    try await tap("Zurück", in: w)
    XCTAssertEqual(n.viewControllers.count, 1, "ein Tipp zurück in die Session"); try snap(w, "tap-3")
  }

  /// iPad: the project's name opens its coordinator over a session of another project, the arrow only folds.
  func testPadListNameOpensAndArrowFolds() async throws {
    try XCTSkipIf(UIDevice.current.userInterfaceIdiom != .pad, "iPad")
    ChatKeep.on = true
    try tree(true); defer { try? tree(false) }
    let st = filled(), nav = AppNav(), pad = PadNav()
    st.sessionsLoaded = true
    nav.area = "jeff"; pad.show(.session("s2"))
    let w = try await show(PadRoot().environment(pad).environment(nav).environment(st).environment(Chat()).environment(GPTLive()), "tap-pad", CGSize(width: 1210, height: 834))
    try await tap("Uhr und Mitteilungen zuklappen", in: w)
    XCTAssertEqual(pad.open, .session("s2"), "der Pfeil öffnet nichts")
    try await tap("Uhr und Mitteilungen aufklappen", in: w)
    XCTAssertEqual(pad.open, .session("s2"))
    try await tap("Uhr und Mitteilungen", in: w)
    XCTAssertEqual(pad.open, .coordinator("jeff", "uhr"))
    try await tap("Feinschliff", in: w)
    XCTAssertEqual(pad.open, .project("jeff", "fein"), "ohne Koordinator: die Projektseite")
    let was = pad.open
    try await tap("Ohne Projekt", in: w)
    XCTAssertEqual(pad.open, was, "ohne Projekt klappt nur")
  }

  func testPhoneScreens() async throws {
    try XCTSkipIf(UIDevice.current.userInterfaceIdiom == .pad, "iPhone")
    ChatKeep.on = false
    let st = filled(), nav = AppNav()
    st.sessionsLoaded = true
    nav.area = "jeff"
    func on<V: View>(_ v: V) -> some View { v.environment(st).environment(nav).environment(Chat()).environment(GPTLive()) }
    for dark in [false, true] {
      let t = dark ? "dunkel" : "hell"
      let a = try await show(on(NavigationStack { SessionView(id: "s1") }), "iphone-session-\(t)", dark: dark)
      XCTAssertEqual(st.sessionArtifacts["s1"]?.count, 2, "die Session fragt nach ihren Artefakten")
      a.isHidden = true
      for (name, v) in [("koordinator", ProjectPlace(area: "jeff", id: "uhr")), ("koordinator-leer", ProjectPlace(area: "shop", id: "kasse")), ("projekt", ProjectPlace(area: "jeff", id: "fein", page: true)), ("projekt-koord", ProjectPlace(area: "jeff", id: "uhr", page: true))] {
        try await show(on(NavigationStack { ProjectPlaceView(place: v) }), "iphone-\(name)-\(t)", dark: dark).isHidden = true
      }
      try await show(on(UnterSheet(parentId: "s1", open: { _ in })), "iphone-blatt-\(t)", dark: dark).isHidden = true
      try await show(on(UnterSheet(parentId: "s1", open: { _ in }, onlyArtifacts: true)), "iphone-artefakte-\(t)", dark: dark).isHidden = true
      try await show(on(ZStack(alignment: .bottomLeading) { T.ground.ignoresSafeArea(); AreaMenu().padding() }), "iphone-menue-\(t)", dark: dark).isHidden = true
    }
  }

  func testPadScreens() async throws {
    try XCTSkipIf(UIDevice.current.userInterfaceIdiom != .pad, "iPad")
    ChatKeep.on = true
    let st = filled()
    st.sessionsLoaded = true
    for (way, size) in [("quer", CGSize(width: 1210, height: 834)), ("hoch", CGSize(width: 834, height: 1210))] {
      for (name, o) in [("session", PadNav.Open.session("s1")), ("koordinator", .coordinator("jeff", "uhr")), ("projekt", .project("jeff", "fein"))] {
        let nav = AppNav(), pad = PadNav()
        nav.area = "jeff"; pad.show(o)
        try await show(PadRoot().environment(pad).environment(nav).environment(st).environment(Chat()).environment(GPTLive()), "ipad-\(name)-\(way)", size, dark: way == "hoch").isHidden = true
      }
    }
  }
}
