// The start page, its field, the Seitenleiste and the day's rules (Alex, 29 Dec; DESIGN.md §12 "Startseite"). The rules
// alone, then the real app in a window of its own against FakeJeff. With TEST_RUNNER_SHOTS set it leaves pictures.
import SwiftUI
import XCTest
@testable import Jeff

@MainActor final class StartTests: XCTestCase {
  private var srv: FakeJeff!
  private var store: Store!
  private var was = false
  private var pad: Bool { UIDevice.current.userInterfaceIdiom == .pad }
  override func setUp() async throws {
    was = ChatKeep.on; PushRouter.shared.pending = nil
    srv = try await FakeJeff()
    store = Store()
    store.config = make(AppConfig.self, ["user": ["name": "Alex Muster"], "agent": ["name": "Jeff"], "areas": [["id": "app", "label": "Muster App"], ["id": "berg", "label": "Bergprojekt", "focus": true]]])
    store.projects = ["app": list("app", [("uhr", "Uhr", true), ("fein", "Feinschliff", false)]), "berg": list("berg", [])]
    store.sessionsLoaded = true
    store.tag.zusagen = make(ZusagenView.self, ["list": [[String: Any]]()]); store.tag.events = []
    store.tag.skipEvening(store.clock)
    ChatKeep.shared.draft(StartDraft.key, "", [])
  }
  override func tearDown() async throws { srv.stop(); ChatKeep.on = was; GhostCarry.held = nil; UserDefaults.standard.removeObject(forKey: SideMenu.foldKey); UserDefaults.standard.removeObject(forKey: TagModel.eveningKey) }

  private func make<T: Decodable>(_ t: T.Type, _ j: [String: Any]) -> T { try! JSONDecoder().decode(T.self, from: JSONSerialization.data(withJSONObject: j)) }
  private func list(_ a: String, _ ps: [(String, String, Bool)]) -> ProjectList {
    let j: [String: Any] = ["projects": ps.map { ["id": $0.0, "area": a, "name": $0.1, "path": "\(a)/\($0.0)", "updated": 1, "coordinator": $0.2] as [String: Any] }, "vault": a]
    srv.get("/api/projects?area=\(a)", j)
    return make(ProjectList.self, j)
  }
  private var t0: Double { store.clock }
  private func raw(_ id: String, _ title: String, _ state: String, _ j: [String: Any] = [:]) -> [String: Any] {
    ["id": id, "title": title, "harness": "hermes", "state": state, "updatedAt": t0 - 60_000, "stateAt": t0 - 60_000].merging(j) { $1 }
  }
  private func ses(_ id: String, _ title: String, _ state: String, _ j: [String: Any] = [:]) -> Session { make(Session.self, raw(id, title, state, j)) }
  private func zus(_ id: String, _ text: String, due: Double? = nil, over: Bool = false, effort: Double = 45, to: [String] = ["Lena Beispiel"], status: String = "offen", log: [[String: Any]] = []) -> [String: Any] {
    var j: [String: Any] = ["id": id, "text": text, "to": to, "source": ["title": "Weekly", "at": 1], "status": status, "effort": effort, "log": log, "updatedAt": t0, "overdue": over]
    if let due { j["due"] = due }
    return j
  }
  /// A day on which something waits, runs, is new, seen, old and hidden.
  private func full() {
    store.sessions = [
      ses("w1", "Welche Farbe?", "waiting", ["preview": "Blau oder Grün?", "stateAt": t0 - 9e6, "ask": ["question": "Blau oder Grün?", "options": [["label": "Blau", "reply": "Nimm Blau"], ["label": "Grün"]]]]),
      ses("w2", "Merge freigeben", "waiting", ["preview": "Freigabe: Merge", "area": "app"]),
      ses("r1", "Läuft gerade", "running", ["area": "app"]), ses("k1", "Kind davon", "running", ["area": "app", "parent": "r1"]),
      ses("g1", "Schon gesehen", "replied", ["area": "berg", "seenAt": t0, "readStateAt": t0 - 60_000]),
      ses("d1", "Fertig und zu", "done", ["closedAt": 1, "stateAt": 1, "updatedAt": 1]),
      ses("h1", "Wegwerffrage", "done", ["archived": true, "autoHidden": true]),
    ] + (1...6).map { ses("n\($0)", "Neu \($0)", "replied", ["area": "app", "updatedAt": t0 - Double($0) * 1000, "stateAt": t0 - Double($0) * 1000, "readStateAt": t0 - Double($0) * 1000]) }
    store.tag.zusagen = make(ZusagenView.self, ["list": [zus("z1", "Den Bericht schicken", due: t0 - 5 * 86_400_000, over: true), zus("z2", "Die Liste prüfen")]])
    store.tag.events = [TagEvent(id: "e1", title: "Standup", s: t0 - 600_000, e: t0 + 600_000)]
  }

  // MARK: The one block

  func testNeedBeforeEventBeforeZusage() {
    let now = 1_800_000_000_000.0, h = Tag.hour
    let live = TagEvent(id: "a", title: "Standup", s: now - h / 4, e: now + h / 4), soon = TagEvent(id: "b", title: "Call", s: now + h / 2, e: now + h), later = TagEvent(id: "c", title: "Spät", s: now + 4 * h, e: now + 5 * h)
    let late = make(Zusage.self, zus("z", "Bericht", due: now - 86_400_000, over: true)), open = make(Zusage.self, zus("y", "Liste"))
    func b(_ need: String?, _ ev: [TagEvent], _ z: [Zusage], _ evening: Bool = false) -> Tag.Block? { Tag.block(need: need, more: 2, events: ev, open: z, now: now, evening: evening) }
    XCTAssertEqual(b("s", [live], [late], true), .need(session: "s", more: 2))
    XCTAssertEqual(b(nil, [later, soon, live], [late], true), .event(live, live: true))
    XCTAssertEqual(b(nil, [later, soon], [late], true), .event(soon, live: false))
    XCTAssertEqual(b(nil, [later], [late], true), .evening)
    XCTAssertEqual(b(nil, [later], [late]), .zusage("z"), "ein später Termin steht nicht vor Überfälligem")
    XCTAssertEqual(b(nil, [later], [open]), .event(later, live: false))
    XCTAssertNil(b(nil, [], [open]), "eine Zusage ohne Frist steht nur in der Zeile Heute")
  }

  func testRowsSayOverdueAtOnce() {
    let late = make(Zusage.self, zus("z", "Bericht", over: true)), open = make(Zusage.self, zus("y", "Liste"))
    XCTAssertEqual(Tag.row(open: [late, open], events: [], now: 0).text, "1 Zusage überfällig"); XCTAssertTrue(Tag.row(open: [late], events: [], now: 0).late)
    XCTAssertEqual(Tag.row(open: [open, open], events: [], now: 0).text, "2 Zusagen"); XCTAssertFalse(Tag.row(open: [open], events: [], now: 0).late)
    XCTAssertEqual(Tag.row(open: [], events: [TagEvent(id: "a", title: "x", s: 1, e: 2)], now: 0).text, "1 Termin")
    XCTAssertEqual(Tag.row(open: [], events: [], now: 0).text, "Nichts mehr")
  }

  func testCapacityAndFocus() {
    let day = Berlin.day(Date(timeIntervalSince1970: 1_798_534_800)), at = { (h: Double) in Berlin.at(day, minutes: h * 60).timeIntervalSince1970 * 1000 }
    let c = Tag.capacity(now: at(15), work: [8, 19], busy: [(at(16), at(17))], items: [("a", 90), ("b", 45), ("c", 15)])
    XCTAssertEqual(c.left, 2 * Tag.hour, "vier Stunden, eine belegt, eine Puffer"); XCTAssertEqual(c.fits, ["a", "c"])
    XCTAssertEqual(Tag.minutes(c.left), "2 h")
    let slot = Tag.focusSlot(now: at(15) + 1, busy: [(at(16), at(17))], end: at(19))
    XCTAssertNil(slot.map { $0.e > at(18) ? $0 : nil } ?? nil, "nie in den Puffer")
    XCTAssertNil(Tag.focusSlot(now: at(18), busy: [], end: at(19)))
    XCTAssertTrue(Tag.evening(at(17.5), [8, 19])); XCTAssertFalse(Tag.evening(at(17), [8, 19])); XCTAssertFalse(Tag.evening(at(23), [8, 19]))
    XCTAssertEqual(Tag.greeting(at(9), "Alex Muster"), "Guten Morgen, Alex"); XCTAssertEqual(Tag.greeting(at(13), "Alex"), "Guten Tag, Alex"); XCTAssertEqual(Tag.greeting(at(18), "Alex"), "Guten Abend, Alex")
  }

  func testANewDateIsOnlyADraft() {
    let z = make(Zusage.self, zus("z", "Den Bericht schicken", over: true, to: ["Lena Beispiel", "Tom Beispiel"]))
    let t = Tag.renegotiation(z, now: 1_800_000_000_000)
    XCTAssertTrue(t.hasPrefix("Hi Lena und Tom, „Bericht schicken“")); XCTAssertTrue(t.hasSuffix("Passt das für euch?"))
    XCTAssertFalse(t.contains("Samstag") || t.contains("Sonntag"))
    XCTAssertFalse(srv.requests.contains { $0.hasPrefix("POST /api/buzz") || $0.hasPrefix("POST /api/mail") })
  }

  func testTickingAndTakingBack() async {
    store.tag.zusagen = make(ZusagenView.self, ["list": [zus("z1", "Bericht")]])
    let z = store.tag.open[0]
    srv.get("/api/zusagen", ["list": [zus("z1", "Bericht", status: "erledigt")]])
    await store.tag.set(z, "erledigt")
    XCTAssertTrue(store.tag.open.isEmpty); XCTAssertEqual(srv.sent("/zusagen/z1").last?["status"] as? String, "erledigt")
    srv.refuse(true)
    store.tag.zusagen = make(ZusagenView.self, ["list": [zus("z1", "Bericht")]])
    await store.tag.set(store.tag.open[0], "erledigt")
    XCTAssertEqual(store.tag.open.count, 1, "nicht angekommen: sie bleibt offen"); XCTAssertNotNil(store.tag.error)
  }

  // MARK: Seitenleiste

  func testTheListHasEverySessionOnce() {
    full()
    let l = SideList(store.sessions, areas: store.config!.areas, now: t0)
    XCTAssertEqual(Set(l.need.map(\.id)), ["w1", "w2"]); XCTAssertEqual(l.run.map(\.id), ["r1"]); XCTAssertEqual(l.run[0].kids.map(\.id), ["k1"])
    XCTAssertEqual(l.neu.map(\.id), (1...6).map { "n\($0)" }); XCTAssertEqual(l.seen.map(\.id), ["g1"]); XCTAssertEqual(l.old.map(\.id), ["d1"]); XCTAssertEqual(l.hidden.map(\.id), ["h1"])
    XCTAssertEqual(l.running, 2, "die Unter-Session läuft auch"); XCTAssertEqual(l.line, "2 laufen · 6 neu")
    XCTAssertEqual(l.count["app"], 8); XCTAssertEqual(l.count[""], 1)
    XCTAssertEqual(SideList.find("wegwerf", in: store.sessions).map(\.id), ["h1"], "die Suche findet auch Ausgeblendetes")
    XCTAssertEqual(SideList.find("neu 3", in: store.sessions).map(\.id), ["n3"]); XCTAssertTrue(SideList.find("  ", in: store.sessions).isEmpty)
  }

  func testTheCardTakesWhatWaitsLongest() {
    full()
    XCTAssertEqual(StartNeed.first(store)?.session.id, "w1"); XCTAssertEqual(StartNeed.first(store)?.more, 1)
    XCTAssertEqual(StartNeed.answers(store.index["w1"]!).map(\.label), ["Blau", "Grün"])
    XCTAssertTrue(StartNeed.answers(store.index["w2"]!).isEmpty, "eine Freigabe wird nie blind erteilt")
    store.sessions = [ses("n", "Antwort", "replied")]
    XCTAssertNil(StartNeed.first(store), "eine Antwort ist neu, nicht „Braucht dich“")
  }

  // MARK: Where the field's session goes

  func testStartBody() {
    func b(_ p: StartDraft.Place, ghost: Bool = false, projects: Bool = false) -> [String: any Sendable] { StartDraft.body("Hallo", [], place: p, ghost: ghost, projects: projects) }
    XCTAssertEqual(b(.auto)["project"] as? String, "@auto"); XCTAssertTrue(b(.auto)["area"] is NSNull)
    XCTAssertNil(b(.loose)["project"]); XCTAssertTrue(b(.loose)["area"] is NSNull)
    XCTAssertEqual(b(.area("app", "uhr"))["project"] as? String, "uhr"); XCTAssertEqual(b(.area("app", nil))["area"] as? String, "app")
    XCTAssertNil(b(.area("app", nil))["project"]); XCTAssertEqual(b(.area("app", nil), projects: true)["project"] as? String, "@auto")
    XCTAssertEqual(b(.area("app", "uhr"), ghost: true)["ghost"] as? Bool, true); XCTAssertNil(b(.auto, ghost: true)["project"])
  }

  func testAFailedStartGivesTheWordsBack() async {
    srv.refuse(true)
    let d = StartDraft(); d.text = "Bitte prüfen"
    let s = await d.send(store)
    XCTAssertNil(s); XCTAssertEqual(d.text, "Bitte prüfen"); XCTAssertNotNil(d.error); XCTAssertNil(d.pending)
  }

  func testPlaceSheetSearch() {
    let f = { (q: String) in PlaceSheet.find(q, areas: self.store.config!.areas) { self.store.projects[$0]?.projects ?? [] } }
    XCTAssertEqual(f("").map(\.area.id), ["app", "berg"])
    XCTAssertEqual(f("uhr").map(\.area.id), ["app"]); XCTAssertEqual(f("uhr")[0].projects.map(\.id), ["uhr"])
    XCTAssertEqual(f("muster")[0].projects.count, 2); XCTAssertTrue(f("xyz").isEmpty)
  }

  // MARK: iPad sizes

  func testAResizeKeepsWordsAndPlace() {
    let p = PadNav(), nav = AppNav(), router = PushRouter.shared
    defer { router.pending = nil; ChatKeep.shared.draft("neu:app/", "", []) }
    nav.follows = false; nav.area = "app"
    p.tab = .jeff; nav.start.text = "halb fertig"; nav.start.place = .area("berg", nil)
    p.toPhone(nav, router, store, openSession: nil)
    XCTAssertEqual(nav.start.text, "halb fertig"); XCTAssertEqual(nav.start.place, .area("berg", nil), "seine eigene Wahl bleibt"); XCTAssertNil(nav.area); XCTAssertEqual(nav.tab, 0)
    p.toPad(nav, store, openSession: nil, front: StartDraft.key)
    XCTAssertEqual(p.tab, .jeff, "die Worte stehen im Feld der Startseite"); XCTAssertEqual(nav.start.text, "halb fertig")
    nav.start.text = ""
    // The words of the iPad's page "Neue Session" go on in the field.
    nav.area = "app"; p.newSession(); ChatKeep.shared.draft("neu:app/", "vom iPad", [])
    p.toPhone(nav, router, store, openSession: nil)
    XCTAssertEqual(nav.start.text, "vom iPad"); XCTAssertEqual(nav.go, .newSession); XCTAssertEqual(nav.start.place, .area("app", nil))
    // A session that is open stays open both ways.
    nav.start.text = ""
    p.toPad(nav, store, openSession: "s9", front: "s9"); XCTAssertEqual(p.shown, "s9"); XCTAssertEqual(p.tab, .sessions)
    p.toPhone(nav, router, store, openSession: "s9"); XCTAssertEqual(router.pending, .session("s9"))
  }

  // MARK: On screen

  private func open(_ size: CGSize? = nil, wide: Bool = false, dark: Bool = false) async throws -> UIWindow {
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let w = UIWindow(windowScene: scene)
    let vc = UIHostingController(rootView: RootView().environment(store).environment(Chat(remember: false)).environment(GPTLive()))
    vc.traitOverrides.horizontalSizeClass = wide ? .regular : .compact
    w.overrideUserInterfaceStyle = dark ? .dark : .light
    w.rootViewController = vc
    if let size { w.frame = CGRect(origin: .zero, size: size) }
    w.makeKeyAndVisible()
    addTeardownBlock { @MainActor in w.isHidden = true }
    try await Task.sleep(for: .milliseconds(900))
    return w
  }
  private func tree(_ on: Bool) throws {
    typealias Set = @convention(c) (Int32) -> Void
    let lib = try XCTUnwrap(dlopen((ProcessInfo.processInfo.environment["IPHONE_SIMULATOR_ROOT"] ?? "") + "/usr/lib/libAccessibility.dylib", RTLD_NOW))
    unsafeBitCast(try XCTUnwrap(dlsym(lib, "_AXSSetAutomationEnabled")), to: Set.self)(on ? 1 : 0)
  }
  /// As VoiceOver finds it: only what is really on offer.
  private func find(_ o: NSObject, _ label: String, _ depth: Int = 0) -> NSObject? {
    if depth > 70 || o.accessibilityElementsHidden { return nil }
    // A hidden tab's page is named among the elements too; only the view around it is transparent.
    if let v = o as? UIView, sequence(first: v, next: \.superview).contains(where: { $0.isHidden || $0.alpha < 0.01 }) { return nil }
    if o.isAccessibilityElement, o.accessibilityLabel?.hasPrefix(label) == true { return o }
    // As VoiceOver walks: what a view names as its elements stands for its subviews, a hidden tab is not among them.
    let named = o.accessibilityElements as? [NSObject] ?? []
    let kids = named.isEmpty ? (o as? UIView)?.subviews.reversed() ?? [] : named
    return kids.lazy.compactMap { self.find($0, label, depth + 1) }.first
  }
  private func see(_ label: String, _ w: UIWindow, line: UInt = #line) async throws -> NSObject {
    for _ in 0..<40 { if let e = find(w, label) { return e }; try await Task.sleep(for: .milliseconds(100)) }
    return try XCTUnwrap(find(w, label), "„\(label)“ nicht gefunden", line: line)
  }
  private func tap(_ label: String, _ w: UIWindow, line: UInt = #line) async throws {
    let e = try await see(label, w, line: line)
    XCTAssertTrue(e.accessibilityActivate(), "„\(label)“ reagiert nicht", line: line)
    try await Task.sleep(for: .milliseconds(700))
  }
  private func field(_ v: UIView) -> UITextView? { (v as? UITextView).flatMap { $0.isEditable ? $0 : nil } ?? v.subviews.lazy.compactMap { self.field($0) }.first }
  private func snap(_ w: UIWindow, _ name: String) throws {
    guard let dir = ProcessInfo.processInfo.environment["SHOTS"] else { return }
    let img = UIGraphicsImageRenderer(bounds: w.bounds).image { _ in w.drawHierarchy(in: w.bounds, afterScreenUpdates: true) }
    try img.pngData()!.write(to: URL(fileURLWithPath: "\(dir)/start-\(pad ? "pad" : "phone")-\(name).png"))
  }

  /// What never came is not "nothing open": the sheet says that it could not load it.
  func testADayThatDoesNotLoadIsNotAnEmptyOne() async throws {
    srv.refuse(true); defer { srv.refuse(false) }
    let t = TagModel(); XCTAssertEqual(t.missing, "Lädt …")
    await t.load()
    XCTAssertNil(t.zusagen); XCTAssertNil(t.events); XCTAssertEqual(t.missing, "Gerade nicht zu laden.")
  }

  func testAnEmptyDayIsOnlyTheGreeting() async throws {
    try XCTSkipIf(pad, "iPhone"); try tree(true); defer { try? tree(false) }
    let w = try await open()
    _ = try await see("Heute steht nichts an", w); _ = try await see("Guten", w)
    XCTAssertNil(find(w, "Heute steht nichts an").flatMap { _ in find(w, "Sessions") }, "keine Zeilen am leeren Tag")
    for n in ["Menü", "Wegwerf-Chat", "Hinzufügen", "Diktieren", "Jeff", "Eingang", "Buzz", "Mail"] { _ = try await see(n, w) }
    try snap(w, "leer")
  }

  func testAFullDayAndItsWays() async throws {
    try XCTSkipIf(pad, "iPhone"); try tree(true); defer { try? tree(false) }
    full()
    let w = try await open()
    _ = try await see("Braucht dich, Welche Farbe?", w)
    let heute = try await see("Heute", w); XCTAssertEqual(heute.accessibilityValue, "1 Zusage überfällig")
    XCTAssertNil(find(w, "Jetzt, Standup"), "höchstens ein Block")
    _ = try await see("Eingang, etwas wartet", w)
    try snap(w, "voll")
    try await tap("Blau", w)
    XCTAssertEqual(srv.sent("/w1/answer").last?["text"] as? String, "Nimm Blau", "die Antwort der Option geht an die Session")
    try await tap("Sessions", w)
    for n in ["Kalender", "Jeffs Chat", "Läuft gerade", "Kind davon", "2 weitere neue", "Ohne Bereich", "Projekte in Muster App aufklappen", "Profil und Einstellungen", "Neue Session"] { _ = try await see(n, w) }
    try snap(w, "leiste")
    try await tap("2 weitere neue", w); _ = try await see("Neu 6", w)
    try await tap("Menü schließen", w)
    XCTAssertNil(find(w, "Jeffs Chat"), "die Leiste ist zu")
  }

  /// The face opens the settings the way Alex does it, through RootView: the sheet needs everything RootView hands on (builds
  /// 120 to 123 crashed here, a missing AppNav). Twice, then on to the Mac's screen and back; nothing connects.
  func testTheFaceOpensTheSettings() async throws {
    try tree(true); defer { try? tree(false) }
    ChatKeep.on = pad
    let sizes: [(CGSize?, Bool)] = pad ? [(CGSize(width: 1210, height: 834), true), (CGSize(width: 834, height: 1210), true), (CGSize(width: 390, height: 834), false)] : [(nil, false)]
    for (size, wide) in sizes {
      let w = try await open(size, wide: wide)
      let face = { if wide { try await self.tap("Einstellungen", w) } else { try await self.tap("Menü", w); try await self.tap("Profil und Einstellungen", w) } }
      try await face(); _ = try await see("MacBook-Bildschirm", w)
      try snap(w, "einstellungen-\(Int(w.bounds.width))")
      try await tap("Fertig", w); try await gone(w)
      try await face(); try await tap("MacBook-Bildschirm", w)
      _ = try await see("Schließen", w)
      XCTAssertNil(find(w, "Fertig"), "die Einstellungen sind zu")
      try await tap("Schließen", w); try await gone(w)
      w.isHidden = true
    }
  }
  /// No server: the notice's own button leads to the settings.
  func testTheNoticeOpensTheSettings() async throws {
    try XCTSkipIf(!pad, "iPad"); try tree(true); defer { try? tree(false) }
    ChatKeep.on = true; srv.shut(true); store = Store(); store.start()
    let w = try await open(CGSize(width: 1210, height: 834), wide: true)
    try await tap("Einstellungen öffnen", w); _ = try await see("MacBook-Bildschirm", w)
  }
  private func gone(_ w: UIWindow, line: UInt = #line) async throws {
    for _ in 0..<40 where w.rootViewController?.presentedViewController != nil { try await Task.sleep(for: .milliseconds(100)) }
    XCTAssertNil(w.rootViewController?.presentedViewController, "geschlossen", line: line)
  }

  /// What the second plus and its long press did: all of it without them.
  func testTheWaysWithoutTheSecondPlus() async throws {
    try XCTSkipIf(pad, "iPhone"); try tree(true); defer { try? tree(false) }
    let w = try await open()
    try await tap("Menü", w); try await tap("Neue Session", w)
    for _ in 0..<30 where field(w)?.isFirstResponder != true { try await Task.sleep(for: .milliseconds(100)) }
    XCTAssertEqual(field(w)?.isFirstResponder, true, "„Neue Session“ setzt den Cursor ins Feld")
    XCTAssertNil(find(w, "Jeffs Chat"))
    try await tap("Menü", w); try await tap("Jeffs Chat", w)
    _ = try await see("Was kann ich für dich tun?", w)
    try await tap("Zurück", w)
    try await tap("Menü", w); try await tap("Muster App", w)
    XCTAssertEqual(field(w)?.accessibilityLabel, "Neue Session in Muster App", "im Bereich schreibt das Feld dorthin")
    try await tap("Jeff", w); XCTAssertEqual(field(w)?.accessibilityLabel, "Frag Jeff", "Jeff führt zur Startseite")
  }

  /// From the Seitenleiste to a Bereich, a project's coordinator, a project without one, and Mail.
  func testTheWaysToBereichProjectAndMail() async throws {
    try XCTSkipIf(pad, "iPhone"); try tree(true); defer { try? tree(false) }
    full()
    let w = try await open()
    try await tap("Menü", w)
    let area = try await see("Muster App", w), mail = try await see("Kalender", w), run = try await see("Braucht dich", w)
    XCTAssertGreaterThan(area.accessibilityFrame.minY, mail.accessibilityFrame.minY); XCTAssertLessThan(area.accessibilityFrame.maxY, run.accessibilityFrame.minY, "Bereiche stehen vor den Sessions")
    XCTAssertLessThan(area.accessibilityFrame.maxY, w.bounds.height * 0.6, "ohne Scrollen sichtbar")
    XCTAssertEqual(area.accessibilityValue, "Etwas wartet auf dich")
    XCTAssertNil(find(w, "Koordinator Uhr"), "zugeklappt")
    let arrow = try await see("Projekte in Muster App aufklappen", w)
    XCTAssertGreaterThanOrEqual(arrow.accessibilityFrame.width, 44); XCTAssertGreaterThanOrEqual(arrow.accessibilityFrame.height, 44)
    try await tap("Projekte in Muster App aufklappen", w)
    XCTAssertEqual(try sideIsOut(w), true, "der Pfeil öffnet nichts")
    _ = try await see("Koordinator Uhr, Muster App", w); _ = try await see("Projekt Feinschliff, Muster App", w)
    try snap(w, "projekte")
    try await tap("Koordinator Uhr", w)
    XCTAssertFalse(try sideIsOut(w)); _ = try await see("Uhr", w); XCTAssertNil(find(w, "Buzz"), "der Chat des Koordinators, ohne Navigation"); try snap(w, "koordinator")
    try await tap("Zurück", w)
    XCTAssertEqual(field(w)?.accessibilityLabel, "Neue Session in Muster App", "zurück steht der Bereich")
    try await tap("Menü", w); try await tap("Projekt Fein", w)
    _ = try await see("Feinschliff", w)
    try snap(w, "projekt")
    try await tap("Zurück", w); try await tap("Menü", w); try await tap("Muster App", w)
    XCTAssertEqual(field(w)?.accessibilityLabel, "Neue Session in Muster App", "der Name öffnet den Bereich")
    try await tap("Menü", w)
    let side = try await see("Kalender", w).accessibilityFrame.maxX
    XCTAssertFalse(find(w, "Mail").map { $0.accessibilityFrame.midX < side } ?? false, "Mail steht unten, nicht in der Leiste")
    try await tap("Menü schließen", w); try await tap("Mail", w)
    let m = try await see("Mail", w); XCTAssertTrue(m.accessibilityTraits.contains(.selected) || find(w, "Für dich") != nil, "Mail ist offen")
    XCTAssertNil(find(w, "Hinzufügen")); try snap(w, "mail")
  }
  private func sideIsOut(_ w: UIWindow) throws -> Bool { find(w, "Menü schließen") != nil }

  /// Jeff is the same full figure chosen or not, light and dark; the others change.
  func testJeffIsAlwaysTheWholeFigure() throws {
    func px(_ tab: Int, _ on: Bool, _ s: ColorScheme) throws -> Data {
      let r = ImageRenderer(content: NavIcon(tab: tab, on: on).frame(width: 40, height: 40).background(Color.gray).environment(\.colorScheme, s)); r.scale = 3
      return try XCTUnwrap(r.uiImage?.pngData())
    }
    for s in [ColorScheme.light, .dark] {
      XCTAssertEqual(try px(0, true, s), try px(0, false, s)); XCTAssertNotEqual(try px(1, true, s), try px(1, false, s)); XCTAssertNotEqual(try px(2, true, s), try px(2, false, s)); XCTAssertNotEqual(try px(3, true, s), try px(3, false, s))
    }
    XCTAssertNotEqual(try px(0, false, .light), try px(0, false, .dark), "im Dunkeln seine dunkle Fassung")
  }

  /// Jeff, Eingang, Buzz, Mail in this order and evenly, also on the narrowest phone; three would stand as well.
  func testTheNavigationHoldsThreeOrFour() async throws {
    try tree(true); defer { try? tree(false) }
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    XCTAssertEqual(NavBar.shown.map { NavBar.names[$0] }, ["Jeff", "Eingang", "Buzz", "Mail"])
    for (tabs, width) in [([0, 1, 2], 320.0), ([0, 1, 2, 3], 320), ([0, 1, 2, 3], 402)] {
      let w = UIWindow(windowScene: scene); w.frame = CGRect(x: 0, y: 0, width: width, height: 200)
      w.rootViewController = UIHostingController(rootView: NavBar(tabs: tabs).environment(store).environment(AppNav())); w.makeKeyAndVisible(); defer { w.isHidden = true }
      var last: CGFloat = 0, mids: [CGFloat] = []
      for t in tabs {
        let f = try await see(NavBar.names[t], w).accessibilityFrame
        XCTAssertGreaterThanOrEqual(f.width, 44); XCTAssertGreaterThanOrEqual(f.height, 44); XCTAssertGreaterThanOrEqual(f.minX, last - 0.5, "nichts liegt übereinander"); last = f.maxX; mids.append(f.midX)
      }
      let steps = zip(mids, mids.dropFirst()).map { $1 - $0 }; XCTAssertEqual(steps.max()!, steps.min()!, accuracy: 1, "gleichmäßig verteilt")
      XCTAssertLessThanOrEqual(last, width + 0.5); try snap(w, "nav-\(tabs.count)-\(Int(width))")
    }
  }

  func testNoFieldInTheOtherTabs() async throws {
    try XCTSkipIf(pad, "iPhone"); try tree(true); defer { try? tree(false) }
    let w = try await open()
    for n in ["Eingang", "Buzz", "Mail"] { try await tap(n, w); XCTAssertNil(find(w, "Hinzufügen"), n); XCTAssertNil(find(w, "Diktieren"), n) }
  }

  /// At rest one line; with the cursor it opens, grows with the words and stands right over the keyboard, without the
  /// navigation. Sending shows the words at once and then the session.
  func testTheFieldOpensGrowsAndSends() async throws {
    try XCTSkipIf(pad, "iPhone"); try tree(true); defer { try? tree(false); Keyboard.shared.set(false) }
    let w = try await open()
    let f = try XCTUnwrap(field(w)), rest = f.convert(f.bounds, to: w)
    XCTAssertLessThan(rest.height, 30, "eine Zeile")
    XCTAssertTrue(f.becomeFirstResponder()); Keyboard.shared.set(true)
    try await Task.sleep(for: .milliseconds(700))
    XCTAssertTrue(field(w) === f, "dasselbe Feld, der Cursor bleibt"); XCTAssertTrue(f.isFirstResponder)
    XCTAssertNil(find(w, "Buzz"), "über der Tastatur keine Navigation")
    f.insertText(String(repeating: "Schau dir die Liste noch einmal an. ", count: 5))
    try await Task.sleep(for: .milliseconds(600))
    XCTAssertGreaterThan(f.bounds.height, rest.height * 2, "wächst mit den Worten")
    try snap(w, "tippen")
    srv.say("/sessions/start", raw("neu", "Liste ansehen", "running"))
    try await tap("Senden", w)
    XCTAssertEqual(srv.sent("/sessions/start").first?["project"] as? String, "@auto")
    for _ in 0..<40 where PushRouter.shared.openSession != "neu" { try await Task.sleep(for: .milliseconds(100)) }
    XCTAssertEqual(PushRouter.shared.openSession, "neu", "die neue Session öffnet sich")
  }

  func testTheQuestionWhereItBelongs() async throws {
    try XCTSkipIf(pad, "iPhone"); try tree(true); defer { try? tree(false) }
    store.sessions = [ses("q", "Artefakt suchen", "running", ["areaAsk": [["area": "app"], ["area": "weg"]]])]
    srv.say("/q/move", raw("q", "Artefakt suchen", "running", ["area": "app"]))
    let w = try await open()
    _ = try await see("Wohin gehört „Artefakt suchen“?", w); XCTAssertNotNil(find(w, "Ohne Bereich"))
    try snap(w, "frage")
    try await tap("Muster App", w)
    XCTAssertEqual(srv.sent("/q/move").last?["area"] as? String, "app")
    XCTAssertNil(find(w, "Wohin gehört"), "beantwortet")
  }

  /// The iPad: the start page in the tab "Jeff", its words and an open session through every size.
  func testIPadStartPageAndResize() async throws {
    try XCTSkipIf(!pad, "iPad"); try tree(true); defer { try? tree(false) }
    ChatKeep.on = true
    full()
    let w = try await open(CGSize(width: 1210, height: 834), wide: true)
    for t in PadNav.Tab.allCases { _ = try await see(t.name, w) }
    XCTAssertNil(find(w, "Heute"), "der Tab heißt Jeff")
    try await tap("Jeff", w)
    _ = try await see("Braucht dich, Welche Farbe?", w); try snap(w, "quer")
    let f = try XCTUnwrap(field(w)); f.insertText("bleibt stehen")
    try await Task.sleep(for: .milliseconds(300))
    func size(_ s: CGSize, _ wide: Bool) async throws {
      w.rootViewController?.traitOverrides.horizontalSizeClass = wide ? .regular : .compact
      w.frame = CGRect(origin: .zero, size: s); w.layoutIfNeeded()
      try await Task.sleep(for: .milliseconds(1200))
    }
    for (name, s, wide) in [("hoch", CGSize(width: 834, height: 1210), true), ("schmal", CGSize(width: 390, height: 834), false), ("breit", CGSize(width: 1210, height: 834), true)] {
      try await size(s, wide)
      XCTAssertEqual(field(w)?.text, "bleibt stehen", name)
      _ = try await see("Braucht dich, Welche Farbe?", w)
      XCTAssertEqual(find(w, "Menü") != nil, !wide, "\(name): schmal ist das iPhone-Layout")
      try snap(w, name)
    }
    field(w)?.text = ""
    try await tap("Sessions", w)
  }

  func testIPadAllSessionsStayReachable() async throws {
    try XCTSkipIf(!pad, "iPad"); try tree(true); defer { try? tree(false) }
    ChatKeep.on = true
    full()
    let p = PadNav(), nav = AppNav()
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let w = UIWindow(windowScene: scene)
    w.rootViewController = UIHostingController(rootView: PadStart().environment(\.pad, true).environment(p).environment(nav).environment(store).environment(Chat(remember: false)).environment(GPTLive()))
    w.isHidden = false; defer { w.isHidden = true }
    try await tap("Sessions", w)
    _ = try await see("Alle Sessions", w); try snap(w, "alle")
    try await tap("Läuft gerade", w)
    XCTAssertEqual(p.open, .session("r1")); XCTAssertEqual(p.tab, .sessions)
  }
}
