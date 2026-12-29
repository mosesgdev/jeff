// The iPad's browser (DESIGN.md §12 "iPad", "Browser"): every way a link can be tapped leads into the pane and not to the
// system, calls and mail still go out, the iPhone is untouched; tabs, questions, files, failures, memory, and nothing of
// Jeff's in the pages. The servers are FakeJeff and FakeWeb inside the test; what leaves the app lands in `out`.
import SwiftUI
import WebKit
import XCTest
@testable import Jeff

@MainActor final class PadWebTests: XCTestCase {
  private var was = false
  private var fake: FakeJeff!, web: FakeWeb!
  private var out: [String] = []
  override func setUp() async throws {
    was = ChatKeep.on; ChatKeep.on = true
    fake = try await FakeJeff(); web = try await FakeWeb()
    web.page("/a", "<h1>Seite A</h1><p style='height:4000px'>lang</p>", title: "Seite A")
    web.page("/b", "<h1>Seite B</h1>", title: "Seite B")
    try tree(true)
  }
  override func tearDown() async throws {
    ChatKeep.on = was; PushRouter.shared.pending = nil
    for t in WebTab.loaded { t.shut() }
    fake.stop(); web.stop()
    try tree(false)
  }

  private func make<T: Decodable>(_ t: T.Type, _ j: [String: Any]) -> T { try! JSONDecoder().decode(T.self, from: JSONSerialization.data(withJSONObject: j)) }
  private func until(_ what: String, _ s: Double = 10, line: UInt = #line, _ ok: () -> Bool) async throws {
    for _ in 0..<Int(s * 20) { if ok() { return }; try await Task.sleep(for: .milliseconds(50)) }
    XCTFail(what, line: line)
  }
  /// The simulator builds the accessibility tree only for a client.
  private func tree(_ on: Bool) throws {
    typealias Set = @convention(c) (Int32) -> Void
    let lib = try XCTUnwrap(dlopen((ProcessInfo.processInfo.environment["IPHONE_SIMULATOR_ROOT"] ?? "") + "/usr/lib/libAccessibility.dylib", RTLD_NOW))
    unsafeBitCast(try XCTUnwrap(dlsym(lib, "_AXSSetAutomationEnabled")), to: Set.self)(on ? 1 : 0)
  }
  private func walk(_ o: NSObject, _ depth: Int = 0, _ see: (NSObject) -> Bool) -> NSObject? {
    if depth > 80 || o is WKWebView { return nil }
    if let v = o as? UIView, v.isHidden { return nil }
    if o.isAccessibilityElement, see(o) { return o }
    for c in (o.accessibilityElements as? [NSObject] ?? []) + ((o as? UIView)?.subviews.reversed() ?? []) { if let f = walk(c, depth + 1, see) { return f } }
    return nil
  }
  private func find(_ label: String, _ w: UIView) -> NSObject? { walk(w) { $0.accessibilityLabel?.contains(label) == true } }
  private func tap(_ label: String, in w: UIView, line: UInt = #line) async throws {
    try await until("„\(label)“ nicht gefunden", line: line) { self.find(label, w) != nil }
    XCTAssertTrue(try XCTUnwrap(find(label, w), line: line).accessibilityActivate(), "„\(label)“ reagiert nicht", line: line)
  }
  /// Everything VoiceOver could say on screen.
  private func words(_ w: UIView) -> String {
    var s: [String] = []
    _ = walk(w) { s += [$0.accessibilityLabel, $0.accessibilityValue, $0.accessibilityHint].compactMap { $0 }; return false }
    return s.joined(separator: "\n")
  }

  @MainActor private struct App { let window: UIWindow, vc: UIViewController, pad: PadNav, nav: AppNav, store: Store }
  private let quer = CGSize(width: 1210, height: 834), hoch = CGSize(width: 834, height: 1210), schmal = CGSize(width: 390, height: 834)

  /// The iPad's wide layout in a window of this size.
  private func app(_ size: CGSize, _ set: (PadNav, AppNav) -> Void = { _, _ in }) async throws -> App {
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let store = Store(), pad = PadNav(), nav = AppNav(), w = UIWindow(windowScene: scene)
    store.config = make(AppConfig.self, ["user": ["name": "Du"], "agent": ["name": "Jeff"], "areas": [["id": "jeff", "label": "Jeff App"]]])
    store.sessions = [make(Session.self, ["id": "s1", "title": "Abstände angleichen", "harness": "hermes", "area": "jeff", "state": "replied", "updatedAt": 1, "seenAt": 5])]
    nav.area = "jeff"
    pad.beside = size.width > size.height
    for d in pad.docs.values { d.outside = { [weak self] in self?.out.append($0.absoluteString) } }
    set(pad, nav)
    let vc = UIHostingController(rootView: PadRoot().environment(pad).environment(nav).environment(store).environment(Chat()).environment(GPTLive()))
    vc.traitOverrides.horizontalSizeClass = .regular
    w.rootViewController = vc
    w.frame = CGRect(origin: .zero, size: size)
    w.isHidden = false
    addTeardownBlock { @MainActor in w.isHidden = true }
    try await Task.sleep(for: .milliseconds(900))
    return App(window: w, vc: vc, pad: pad, nav: nav, store: store)
  }
  private func docs(_ page: String = "/a") async throws -> (PadDocs, WebTab) {
    let d = PadDocs()
    d.outside = { [weak self] in self?.out.append($0.absoluteString) }
    d.open(web.url(page))
    return (d, try XCTUnwrap(d.page))
  }
  /// A pane alone in a window.
  private func pane(_ d: PadDocs, _ size: CGSize = CGSize(width: 660, height: 760)) throws -> UIWindow {
    let w = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first))
    w.rootViewController = UIHostingController(rootView: PadPane(docs: d))
    w.frame = CGRect(origin: .zero, size: size)
    w.isHidden = false
    addTeardownBlock { @MainActor in w.isHidden = true }
    return w
  }
  @discardableResult private func js(_ t: WebTab, _ s: String) async throws -> Any? { try await XCTUnwrap(t.web).evaluateJavaScript(s) }

  // MARK: Rules

  func testWhereALinkGoes() throws {
    func way(_ s: String) -> Links.Way { Links.way(URL(string: s)!) }
    for s in ["https://claude.ai/artifact/abcdef12", "http://example.com", "https://meet.google.com/", "https://zoom.us/pricing", "https://calendar.google.com/event?eid=1"] { XCTAssertEqual(way(s), .inside, s) }
    for s in ["https://meet.google.com/abc-defg-hij", "https://us02web.zoom.us/j/123?pwd=x", "https://zoom.us/my/lena", "https://teams.microsoft.com/l/meetup-join/19", "mailto:a@example.com", "tel:+43123", "zoommtg://zoom.us/join", UIApplication.openSettingsURLString, "nostr:nevent1"] { XCTAssertEqual(way(s), .outside, s) }
    for s in ["javascript:alert(1)", "JavaScript:alert(1)", "file:///etc/hosts", "data:text/html,x", "about:blank", "blob:https://a/b", "docs/plan.md", "https:///x"] { XCTAssertEqual(way(s), .never, s) }
    XCTAssertEqual(way("https://zoom.us.example.com/j/1"), .inside, "nur der echte Host zählt")
  }

  func testTokenNeverShows() {
    let link = "https://claude.ai/artifact/Xy7Qm2Pd9LkT?sk=GEHEIM123"
    XCTAssertEqual(Links.shown(link), "https://claude.ai/artifact/Xy7Qm2Pd9LkT")
    XCTAssertEqual(Links.shown("https://a.at/x?a=1&sk=GEHEIM&b=2#c"), "https://a.at/x?a=1&b=2#c")
    XCTAssertEqual(Links.shown("https://a.at/x?sk=GEHEIM&b=2"), "https://a.at/x?b=2")
    XCTAssertFalse(Links.shown("https://claude.ai/login?returnTo=%2Fartifact%2Fab%3Fsk%3DGEHEIM").contains("GEHEIM"))
    XCTAssertEqual(Links.shown("https://a.at/x?task=1"), "https://a.at/x?task=1")
    XCTAssertEqual(String(linkified("Siehe \(link) bitte").characters), "Siehe https://claude.ai/artifact/Xy7Qm2Pd9LkT bitte")
    XCTAssertEqual(linkified(link).runs.first?.link?.absoluteString, link, "der Link selbst behält ihn")
  }

  func testTypedAddress() {
    XCTAssertEqual(Links.typed("example.com")?.absoluteString, "https://example.com")
    XCTAssertEqual(Links.typed("localhost:3000/x")?.absoluteString, "http://localhost:3000/x")
    XCTAssertEqual(Links.typed("http://a.at")?.absoluteString, "http://a.at")
    XCTAssertEqual(Links.typed("wetter wien")?.absoluteString, "https://www.google.com/search?q=wetter%20wien")
    XCTAssertNil(Links.typed("javascript:alert(1)")); XCTAssertNil(Links.typed("file:///etc/hosts")); XCTAssertNil(Links.typed("  "))
  }

  // MARK: Every way in

  /// The links VoiceOver finds in texts on screen. They cannot be activated from inside the process; the taps on them are
  /// checked by hand in the Simulator (ios/README.md).
  private func textLinks(_ w: UIView) -> [String] {
    var s: [String] = []
    _ = walk(w) { e in
      for r in e.accessibilityCustomRotors ?? [] where r.systemRotorType == .link {
        let p = UIAccessibilityCustomRotorSearchPredicate(); p.searchDirection = .next
        while s.count < 50, let x = r.itemSearchBlock(p) { s.append((x.targetElement as? NSObject)?.accessibilityLabel ?? "?"); p.currentItem = x }
      }
      return false
    }
    return s
  }

  /// Chat: an artifact's card; a link in the text, a `::browser` line and Alex's own words are links too. Nothing goes to
  /// the system.
  func testLinksInAChat() async throws {
    let art = "https://claude.ai/artifact/Xy7Qm2Pd9LkT4vWn8RbZ3c?sk=GEHEIM"
    fake.store([user("Schau \(art) an"), jeff("""
    ::artifact{url="\(art)" title="Fragen fürs Gespräch" kind="document"}
    ::browser{url="\(web.url("/a").absoluteString)" title="Zur Übersicht"}
    Es steht in der [Anleitung](\(web.url("/b").absoluteString)).
    """)])
    let s = try await app(quer) { p, _ in p.show(.session("s1")) }
    let d = s.pad.docs[.sessions]!
    try await tap("Fragen fürs Gespräch", in: s.window)
    XCTAssertEqual(d.page?.url?.absoluteString, art, "der Link lädt mit seinem Schlüssel"); XCTAssertEqual(out, [])
    let links = textLinks(s.window)
    for l in ["Zur Übersicht", "Anleitung", "https://claude.ai/artifact/Xy7Qm2Pd9LkT4vWn8RbZ3c"] { XCTAssertTrue(links.contains(l), "\(l) fehlt in \(links)") }
    XCTAssertFalse(words(s.window).contains("GEHEIM")); XCTAssertFalse(words(s.window).contains("sk="))
    // The one way all of them take.
    for (u, inside) in [(web.url("/a").absoluteString, true), ("https://meet.google.com/abc-defg-hij", false), ("mailto:a@example.com", false), ("tel:+431", false), ("javascript:alert(1)", false), ("file:///etc/hosts", false)] {
      let n = d.items.count
      d.action(URL(string: u)!)
      XCTAssertEqual(d.items.count, inside ? n + 1 : n, u)
    }
    XCTAssertEqual(out, ["https://meet.google.com/abc-defg-hij", "mailto:a@example.com", "tel:+431"])
  }

  func testBuzzLink() async throws {
    fake.get("/api/buzz/c/channel/k", ["messages": [["id": "m1", "pubkey": "p", "at": 1, "from": "Lena Beispiel", "text": "Der Entwurf:\n[Entwurf Küche](https://claude.ai/artifact/Xy7Qm2Pd9LkT4vWn8RbZ3c)"]]])
    let s = try await app(quer) { p, _ in
      p.buzz.show(BuzzView.Pick(community: "c", channel: self.make(BuzzCommunity.Channel.self, ["id": "k", "name": "allgemein", "dm": false])), key: "k"); p.tab = .buzz
    }
    try await tap("Entwurf Küche", in: s.window)
    XCTAssertEqual(s.pad.docs[.buzz]?.page?.host, "claude.ai"); XCTAssertEqual(out, [])
  }

  /// Mail: a link in the text and an attachment, which Jeff fetches himself (the browser is not paired).
  func testMailLinkAndAttachment() async throws {
    let t: [String: Any] = ["box": "b", "id": "m", "subject": "Termin", "last_at": 1, "last_from": "Lena Beispiel", "snippet": ""]
    fake.get("/api/mail/b/thread/m", ["thread": t, "messages": [["id": "m1", "at": 1, "from_name": "Lena Beispiel", "body_text": "Hier: \(web.url("/a").absoluteString)", "attachments": [["part": "2", "name": "plan.txt"]]]]])
    let s = try await app(quer) { p, _ in let m = self.make(MailThread.self, t); p.mail.show(m, key: m.key); p.tab = .mail }
    try await until("der Link im Text") { self.textLinks(s.window).contains(self.web.url("/a").absoluteString) }
    try await tap("plan.txt", in: s.window)
    try await until("Jeff holt den Anhang") { self.fake.requests.contains { $0.contains("/api/mail/b/att/m1/2") } }
    XCTAssertEqual(out, [])
  }

  /// A mail as its sender made it: a click by a script does nothing, a tapped link leaves, and the mail itself stays.
  func testHTMLMail() async throws {
    web.page("/mail", "<base target=_blank><a id=x href='\(web.url("/a").absoluteString)'>Ansehen</a>", head: ["Content-Security-Policy: sandbox allow-same-origin allow-popups"])
    let w = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first))
    var went: [URL] = []
    w.rootViewController = UIHostingController(rootView: MailHTML(url: web.url("/mail")).environment(\.padBrowser, PadDocs()).environment(\.openURL, OpenURLAction { went.append($0); return .handled }))
    w.isHidden = false
    defer { w.isHidden = true }
    func view(_ v: UIView) -> WKWebView? { v as? WKWebView ?? v.subviews.lazy.compactMap { view($0) }.first }
    try await until("Mail geladen") { view(w)?.url == self.web.url("/mail") && view(w)?.isLoading == false }
    let m = try XCTUnwrap(view(w)), gate = try XCTUnwrap(m.navigationDelegate as? MailHTML.Gate)
    // The mail's sandbox runs no script of its own; the click comes from the test's.
    func click() async throws { _ = try await m.callAsyncJavaScript("document.getElementById('x').click();return 1", contentWorld: .defaultClient) }
    try await click()
    try await Task.sleep(for: .milliseconds(500))
    XCTAssertEqual(went, [], "ohne Finger geht nichts auf")
    gate.tapped()
    try await click()
    try await until("der Link geht den gemeinsamen Weg") { went == [self.web.url("/a")] }
    XCTAssertEqual(m.url, web.url("/mail")); XCTAssertEqual(web.hits("/a"), 0, "nichts lädt in der Mail")
  }

  /// Kalender: "In Google öffnen" closes the sheet and opens beside; "Beitreten" goes out.
  func testCalendarLinks() async throws {
    let now = Date().timeIntervalSince1970 * 1000
    func event(_ id: String, _ more: [String: Any]) -> [String: Any] {
      ["key": id, "id": id, "calendarId": "c", "title": "Termin \(id)", "start": now, "end": now + 3_600_000, "allDay": false, "attendees": [], "recurring": false, "etag": "1", "status": "confirmed", "canEdit": false].merging(more) { $1 }
    }
    fake.get("/api/calendar/events", ["calendars": [["id": "c", "name": "Arbeit", "primary": true, "role": "owner"]], "events": [event("eins", ["htmlLink": web.url("/a").absoluteString]), event("zwei", ["meetLink": "https://gespraech.example.com/raum"])]])
    let view = UserDefaults.standard.string(forKey: "jeff.cal.view")
    UserDefaults.standard.set("list", forKey: "jeff.cal.view"); defer { UserDefaults.standard.set(view, forKey: "jeff.cal.view") }
    let s = try await app(quer) { p, _ in p.tab = .kalender }
    try await tap("Termin eins", in: s.window)
    try await until("Blatt offen") { s.vc.presentedViewController != nil }
    try await tap("In Google öffnen", in: try XCTUnwrap(s.vc.presentedViewController?.view))
    XCTAssertEqual(s.pad.docs[.kalender]?.page?.url, web.url("/a")); XCTAssertEqual(out, [])
    try await until("das Blatt geht") { s.vc.presentedViewController == nil }
    try await tap("Termin zwei", in: s.window)
    try await until("Blatt offen") { s.vc.presentedViewController != nil }
    try await tap("Beitreten", in: try XCTUnwrap(s.vc.presentedViewController?.view))
    XCTAssertEqual(out, ["https://gespraech.example.com/raum"]); XCTAssertEqual(s.pad.docs[.kalender]?.items.count, 1)
  }

  /// On the iPhone a link still goes to the system.
  func testIPhoneUnchanged() async throws {
    ChatKeep.on = false
    var went: [URL] = []
    let w = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)), pad = PadNav(), nav = AppNav()
    let art = "https://claude.ai/artifact/Xy7Qm2Pd9LkT4vWn8RbZ3c?sk=x"
    w.rootViewController = UIHostingController(rootView: ArtifactCard(url: art, title: "Fragen", meta: "Dokument").modifier(PadNarrow(pad: pad, nav: nav)).environment(\.openURL, OpenURLAction { went.append($0); return .handled }))
    w.isHidden = false
    defer { w.isHidden = true }
    try await tap("Fragen", in: w)
    XCTAssertEqual(went.map(\.absoluteString), [art]); XCTAssertTrue(pad.docs.values.allSatisfy { !$0.isOpen })
    XCTAssertTrue(String(linkified(art).characters).contains("sk="), "der Text auf dem iPhone bleibt, wie er war")
  }

  // MARK: Tabs

  func testTabs() async throws {
    let (d, a) = try await docs()
    try await until("A da") { a.painted && !a.loading }
    XCTAssertEqual(a.name, "Seite A"); XCTAssertEqual(a.host, "127.0.0.1")
    d.open(web.url("/b")); let b = try XCTUnwrap(d.page)
    XCTAssertEqual(d.items.count, 2)
    d.open(web.url("/a"))
    XCTAssertEqual(d.items.count, 2, "derselbe Link wählt den offenen Tab"); XCTAssertTrue(d.page === a); XCTAssertEqual(web.hits("/a"), 1, "ohne neu zu laden")
    // A link and window.open, both into tabs.
    try await js(a, "var l=document.createElement('a');l.href='/b?x';l.target='_blank';document.body.append(l);l.click()")
    try await until("_blank") { d.items.count == 3 }
    XCTAssertEqual(d.page?.url, web.url("/b?x"))
    let (e, p) = try await docs("/b")
    try await until("B da") { p.painted && !p.loading }
    p.web?.configuration.preferences.javaScriptCanOpenWindowsAutomatically = true
    try await js(p, "window.kind=window.open('/a');1")
    try await until("window.open") { e.items.count == 2 && e.page?.painted == true }
    XCTAssertEqual(e.page?.url, web.url("/a"))
    try await js(p, "window.kind.close();1")
    try await until("window.close") { e.items.count == 1 }
    XCTAssertTrue(e.page === p)
    // A picture is one more tab; closing goes to the neighbour, × takes all.
    let u = FileManager.default.temporaryDirectory.appendingPathComponent("tab.png")
    try UIGraphicsImageRenderer(size: CGSize(width: 40, height: 20)).pngData { $0.fill(CGRect(x: 0, y: 0, width: 40, height: 20)) }.write(to: u)
    XCTAssertTrue(e.show(u)); XCTAssertEqual(e.items.count, 2); XCTAssertEqual(e.file, u); XCTAssertNil(e.page)
    XCTAssertTrue(e.show(u)); XCTAssertEqual(e.items.count, 2, "ein Bild ersetzt das andere")
    e.close("file"); XCTAssertTrue(e.page === p)
    e.close(); XCTAssertFalse(e.isOpen); XCTAssertNil(p.web)
    d.close(b.id); d.close(); XCTAssertTrue(d.items.isEmpty)
  }

  /// Pages behind the front ones are let go beyond a few, and come back where they were.
  func testMemory() async throws {
    let (d, a) = try await docs()
    let w = try pane(d); _ = w
    try await until("A da") { a.painted && !a.loading }
    try await js(a, "scrollTo(0,900);1")
    try await Task.sleep(for: .milliseconds(400))
    for i in 0..<WebTab.spare + 1 { d.open(web.url("/b?\(i)")); let t = try XCTUnwrap(d.page); try await until("B\(i)") { t.painted } }
    XCTAssertNil(a.web, "der älteste schläft"); XCTAssertEqual(WebTab.loaded.count, WebTab.spare + 1); XCTAssertEqual(a.name, "Seite A")
    d.choose(a.id)
    try await until("wieder da") { a.painted && !a.loading && a.url == self.web.url("/a") }
    try await until("an derselben Stelle") { (a.web?.scrollView.contentOffset.y ?? 0) > 600 }
  }

  // MARK: The window changes

  /// Beside, upright, narrow and back: one web view, its place and its state, the words not sent.
  func testResizeKeepsThePage() async throws {
    fake.store([user("Hallo"), jeff("Hallo.")])
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let store = Store(), w = UIWindow(windowScene: scene)
    store.config = make(AppConfig.self, ["user": ["name": "Du"], "agent": ["name": "Jeff"], "areas": [["id": "jeff", "label": "Jeff App"]]])
    store.sessions = [make(Session.self, ["id": "s1", "title": "Abstände", "harness": "hermes", "area": "jeff", "state": "replied", "updatedAt": 1, "seenAt": 5])]
    fake.store([user("Hallo"), jeff("::artifact{url=\"https://claude.ai/artifact/Xy7Qm2Pd9LkT4vWn8RbZ3c\" title=\"Anleitung\"}")])
    let vc = UIHostingController(rootView: RootView().environment(store).environment(Chat()).environment(GPTLive()))
    w.rootViewController = vc
    func size(_ s: CGSize, _ c: UIUserInterfaceSizeClass) { vc.traitOverrides.horizontalSizeClass = c; w.frame = CGRect(origin: .zero, size: s); w.layoutIfNeeded() }
    size(quer, .regular); w.isHidden = false
    defer { w.isHidden = true; ChatKeep.shared.draft("s1", "", []) }
    try await Task.sleep(for: .seconds(1))
    PushRouter.shared.pending = .session("s1")
    try await tap("Anleitung", in: w)
    try XCTUnwrap(WebTab.loaded.last).load(web.url("/a"))
    func view(_ v: UIView) -> WKWebView? { if let x = v as? WKWebView, x.url == web.url("/a") { return x }; return v.subviews.lazy.compactMap { view($0) }.first }
    try await until("die Seite steht daneben") { view(w)?.isLoading == false }
    let page = try XCTUnwrap(view(w))
    func field(_ v: UIView) -> UITextView? { if let t = v as? UITextView, t.isEditable { return t }; return v.subviews.lazy.compactMap { field($0) }.first }
    try XCTUnwrap(field(w)).insertText("Noch nicht gesendet")
    _ = try await page.evaluateJavaScript("window.merk=7;scrollTo(0,1200);1")
    try await Task.sleep(for: .milliseconds(400))
    for (s, c, name) in [(hoch, UIUserInterfaceSizeClass.regular, "hoch"), (schmal, .compact, "schmal"), (quer, .regular, "quer")] {
      size(s, c)
      try await Task.sleep(for: .milliseconds(2000))
      let now = try XCTUnwrap(view(w), "\(name): die Seite ist da")
      XCTAssertTrue(now === page, "\(name): dieselbe Seite")
      let kept = try await page.evaluateJavaScript("window.merk") as? Int
      XCTAssertEqual(kept, 7, "\(name): nicht neu geladen"); XCTAssertGreaterThan(page.scrollView.contentOffset.y, 900, "\(name): dieselbe Stelle")
      let r = page.convert(page.bounds, to: w)
      XCTAssertGreaterThan(r.width, 300); XCTAssertLessThanOrEqual(r.maxX, s.width + 1); XCTAssertGreaterThanOrEqual(r.minX, -1)
      if name == "schmal" { XCTAssertEqual(r.width, s.width, accuracy: 1, "schmal: über das ganze Fenster"); XCTAssertGreaterThan(r.height, 650) }
      XCTAssertEqual(ChatKeep.shared.drafts["s1"]?.text, "Noch nicht gesendet", name)
    }
    XCTAssertEqual(web.hits("/a"), 1)
  }

  /// Another tab of the app and back: the same page.
  func testTabChangeKeepsThePage() async throws {
    let s = try await app(quer) { p, _ in p.show(.session("s1")) }
    let d = s.pad.docs[.sessions]!
    d.open(web.url("/a")); let t = try XCTUnwrap(d.page), v = try XCTUnwrap(t.web)
    try await until("da") { t.painted && !t.loading && v.window != nil }
    try await js(t, "window.merk=1;scrollTo(0,700);1")
    s.pad.tab = .mail; try await Task.sleep(for: .milliseconds(700))
    XCTAssertFalse(s.pad.docs[.mail]!.isOpen, "jeder Tab hat seinen eigenen Bereich")
    s.pad.tab = .sessions; try await Task.sleep(for: .milliseconds(700))
    XCTAssertTrue(t.web === v); XCTAssertNotNil(v.window)
    let kept = try await js(t, "window.merk") as? Int
    XCTAssertEqual(kept, 1); XCTAssertGreaterThan(v.scrollView.contentOffset.y, 500)
    d.escape(); XCTAssertFalse(d.isOpen)
    try await until("weg") { v.window == nil }
  }

  // MARK: What a page does

  func testQuestions() async throws {
    let (d, t) = try await docs("/b")
    let w = try pane(d)
    final class Box { var ask = CGRect.zero }
    let box = Box()
    w.rootViewController = UIHostingController(rootView: PadPane(docs: d).environment(\.padProbe) { if $0 == "doc.ask" { box.ask = $1 } })
    try await until("da") { t.painted && !t.loading }
    func ask(_ s: String) async throws { _ = try await js(t, "setTimeout(()=>{window.r='offen';window.r=\(s)},0);1"); try await until("Frage") { t.ask != nil } }
    func result() async throws -> String { try await Task.sleep(for: .milliseconds(300)); return try await js(t, "String(window.r)") as? String ?? "" }
    try await ask("confirm('Wirklich?')")
    XCTAssertEqual(t.ask?.text, "Wirklich?"); try await until("Karte so hoch wie ihr Text") { box.ask.height > 100 && box.ask.height < 190 }; XCTAssertNil(w.rootViewController?.presentedViewController, "sie sperrt nur die Seite")
    try await tap("OK", in: w); var r = try await result(); XCTAssertEqual(r, "true")
    try await ask("confirm('Wirklich?')"); d.escape(); r = try await result(); XCTAssertEqual(r, "false"); XCTAssertTrue(d.isOpen, "Esc nimmt zuerst die Frage")
    try await ask("prompt('Name?','Lena')"); XCTAssertEqual(t.ask?.field, "Lena"); t.ask?.answer("Max"); r = try await result(); XCTAssertEqual(r, "Max")
    try await ask("alert('Fertig')"); t.ask?.answer(""); r = try await result(); XCTAssertEqual(r, "undefined")
    // An app link without a finger asks first.
    try await js(t, "location.href='mailto:a@example.com';1")
    try await until("fragt") { t.ask?.kind == .app }
    XCTAssertEqual(out, []); t.ask?.answer("")
    try await until("nach außen") { self.out == ["mailto:a@example.com"] }
    for bad in ["javascript:document.title='weg'", "file:///etc/hosts", "data:text/html,weg"] { try? await js(t, "var a=document.createElement('a');a.href=\"\(bad)\";a.target='_blank';document.body.append(a);a.click();1") }
    try await Task.sleep(for: .milliseconds(400))
    XCTAssertEqual(t.url, web.url("/b")); XCTAssertEqual(d.items.count, 1); XCTAssertEqual(out.count, 1)
    // Closing answers what is still open.
    try await ask("confirm('Offen')"); d.close(); XCTAssertNil(t.ask)
  }

  func testDownload() async throws {
    web.file("/liste.csv", "a;b", type: "text/csv", head: ["Content-Disposition: attachment; filename=\"liste.csv\""])
    let (d, t) = try await docs("/b")
    let w = try pane(d)
    try await until("da") { t.painted && !t.loading }
    try await js(t, "location.href='/liste.csv';1")
    try await until("geladen") { t.file?.file != nil }
    XCTAssertEqual(t.file?.name, "liste.csv"); XCTAssertNil(t.failure); XCTAssertEqual(t.url?.path(), "/b")
    let f = try XCTUnwrap(t.file?.file)
    XCTAssertEqual(try String(contentsOf: f, encoding: .utf8), "a;b")
    try await until("Hinweis") { self.find("liste.csv", w) != nil && self.find("Öffnen", w) != nil }
    d.close(); XCTAssertFalse(FileManager.default.fileExists(atPath: f.path), "mit dem Tab geht die Datei")
  }

  // MARK: Failures

  func testFailuresAndRetry() async throws {
    let (d, t) = try await docs("/b")
    let w = try pane(d)
    try await until("da") { t.painted && !t.loading }
    // Nobody there: a notice with both ways on, then it works.
    let port = web.port; web.stop(); try await Task.sleep(for: .milliseconds(200))
    d.open(URL(string: "http://127.0.0.1:\(port)/neu?sk=GEHEIM")!); let n = try XCTUnwrap(d.page)
    try await until("antwortet nicht") { n.failure == .silent }
    try await until("Hinweis") { self.find("Erneut versuchen", w) != nil && self.find("In Safari öffnen", w) != nil }
    XCTAssertFalse(words(w).contains("GEHEIM"))
    try await tap("In Safari öffnen", in: w)
    XCTAssertEqual(out, ["x-safari-http://127.0.0.1:\(port)/neu?sk=GEHEIM"])
    // Over a page that has a title: the notice carries the address that failed, not the title of the page under it.
    d.choose(t.id); XCTAssertNotEqual(t.name, "127.0.0.1")
    t.load(URL(string: "http://127.0.0.1:\(port)/neu")!)
    try await until("Titel der gescheiterten Seite") { t.failure == .silent && t.name == "127.0.0.1" }
    // The next try waits on the ground, not on white.
    t.load(URL(string: "http://127.0.0.1:\(port)/noch")!); XCTAssertFalse(t.painted)
    try await until("wieder nicht") { t.failure == .silent }
    d.choose(n.id)
    web = try await FakeWeb()
    web.page("/neu", "<p>Da</p>", title: "Neu")
    n.load(web.url("/weg"))
    try await until("leerer Fehler bekommt einen Hinweis") { n.failure == .http(404) }
    web.page("/weg", "<p>Jetzt da</p>", title: "Da")
    try await tap("Erneut versuchen", in: w)
    try await until("wieder da") { n.failure == nil && n.painted && n.name == "Da" && n.code == nil }
    // An error page with words of its own stays readable, the notice stands at its foot.
    web.page("/kaputt", "<h1>Wartung</h1>", code: 503)
    n.load(web.url("/kaputt"))
    try await until("Fehlerseite bleibt") { n.code == 503 && n.painted && !n.loading }
    XCTAssertNil(n.failure)
    try await until("Hinweis am Fuß") { self.find("Der Server hat einen Fehler (503)", w) != nil }
    // A dead page.
    n.webViewWebContentProcessDidTerminate(try XCTUnwrap(n.web))
    if UIApplication.shared.applicationState == .active { XCTAssertEqual(n.failure, .crashed); n.retry(); try await until("neu geladen") { n.failure == nil && n.painted } }
    XCTAssertEqual(WebFail(URLError(.notConnectedToInternet)), .offline); XCTAssertEqual(WebFail(URLError(.serverCertificateUntrusted)), .unsafe)
  }

  // MARK: Nothing of Jeff's in it

  func testNoTokenNoBridge() async throws {
    let c = try XCTUnwrap(HTTPCookie(properties: [.name: "jeff_device", .value: "GEHEIM", .domain: "127.0.0.1", .path: "/", .expires: Date().addingTimeInterval(600)]))
    HTTPCookieStorage.shared.setCookie(c); defer { HTTPCookieStorage.shared.deleteCookie(c) }
    let (_, t) = try await docs("/b")
    try await until("da") { t.painted && !t.loading }
    XCTAssertFalse(web.heads.contains("GEHEIM"), "der Geräte-Schlüssel geht nie mit"); XCTAssertFalse(web.heads.lowercased().contains("jeff"))
    let page = try await js(t, "document.cookie+'|'+Object.keys((window.webkit||{}).messageHandlers||{}).join()") as? String
    XCTAssertEqual(page, "|")
    let v = try XCTUnwrap(t.web)
    XCTAssertTrue(v.configuration.websiteDataStore.isPersistent); XCTAssertFalse(v.configuration.websiteDataStore === WKWebsiteDataStore.default())
    XCTAssertTrue(v.configuration.userContentController.userScripts.isEmpty); XCTAssertTrue(v.customUserAgent?.isEmpty ?? true)
    // A cookie of the page lasts into the next tab (a login stays), and the app does not see it.
    try await js(t, "document.cookie='an=1;max-age=600';1")
    let (_, n) = try await docs("/a")
    try await until("da") { n.painted && !n.loading }
    let kept = try await js(n, "document.cookie") as? String
    XCTAssertEqual(kept, "an=1"); XCTAssertFalse(HTTPCookieStorage.shared.cookies?.contains { $0.name == "an" } ?? false)
    try await js(n, "document.cookie='an=;max-age=0';1")
  }

  /// A part of the page as a picture, as the Pencil's marks will need it.
  func testSnapshotOfAPart() async throws {
    let (d, t) = try await docs()
    let w = try pane(d); _ = w
    try await until("da") { t.painted && !t.loading }
    let c = WKSnapshotConfiguration(); c.rect = CGRect(x: 0, y: 0, width: 200, height: 100)
    let img = try await XCTUnwrap(t.web).takeSnapshot(configuration: c)
    XCTAssertEqual(img.size.width, 200, accuracy: 1); XCTAssertEqual(img.size.height, 100, accuracy: 1)
  }

  // MARK: Measures

  /// The pane's head at every width: nothing overlaps, everything stays 44 pt to touch, × ends on the margin.
  func testHeadFits() async throws {
    final class At { var r: [String: CGRect] = [:] }
    for width in [PadSplit.least, 390, 519, 521, 685] {
      let d = PadDocs(), f = At()
      d.open(web.url("/a")); d.open(web.url("/b"))
      let w = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first))
      w.rootViewController = UIHostingController(rootView: PadPane(docs: d).environment(\.padProbe) { f.r[$0] = $1 })
      w.frame = CGRect(x: 0, y: 0, width: width, height: 760); w.isHidden = false
      try await until("Seite") { d.page?.name == "Seite B" }
      try await Task.sleep(for: .milliseconds(300))
      let head = try XCTUnwrap(f.r["doc.head"]), title = try XCTUnwrap(f.r["doc.title"]), trail = try XCTUnwrap(f.r["doc.trail"]), tabs = try XCTUnwrap(f.r["doc.tabs"]), stage = try XCTUnwrap(f.r["doc.stage"])
      XCTAssertEqual(trail.maxX, width - T.pad, accuracy: 1); XCTAssertEqual(title.midY, head.midY, accuracy: 1); XCTAssertEqual(trail.midY, head.midY, accuracy: 1)
      XCTAssertGreaterThan(title.width, 60, "\(Int(width)): der Titel hat Platz"); XCTAssertLessThanOrEqual(title.maxX, trail.minX, "\(Int(width))"); XCTAssertEqual(tabs.minY, head.maxY, accuracy: 1); XCTAssertEqual(stage.minY, tabs.maxY, accuracy: 1)
      XCTAssertEqual(trail.height, 44, accuracy: 1)
      print("PADMASS Browser \(Int(width)): Titel \(title.minX)–\(title.maxX), Knöpfe \(trail.minX)–\(trail.maxX), Kopf \(head.height), Tabs \(tabs.height)")
      w.isHidden = true; d.close()
    }
  }

  /// The tabs share the row: whole titles while there is room, the long ones shorter only when it is short.
  func testTabsUseTheRoom() async throws {
    XCTAssertEqual(PadTabRoom.cap([150, 330], room: 670, gap: 4), .infinity)
    XCTAssertEqual(PadTabRoom.cap([150, 600], room: 670, gap: 4), 516, "das kurze bleibt ganz, das lange bekommt den Rest")
    XCTAssertEqual(PadTabRoom.cap([400, 400, 400], room: 670, gap: 4), PadTabRoom.least, "zu eng: die Reihe scrollt")
    final class At { var r: [String: CGRect] = [:] }
    let name = "Eine Seite mit einem recht langen Titel"
    web.page("/lang", "<h1>x</h1>", title: name)
    for (width, whole) in [(CGFloat(685), true), (390, false)] {
      let d = PadDocs(), f = At()
      d.open(web.url("/a")); d.open(web.url("/lang"))
      let w = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first))
      w.rootViewController = UIHostingController(rootView: PadPane(docs: d).environment(\.padProbe) { f.r[$0] = $1 })
      w.frame = CGRect(x: 0, y: 0, width: width, height: 760); w.isHidden = false
      try await until("Seite") { d.page?.name == name && f.r["doc.tab.\(name)"] != nil }
      try await Task.sleep(for: .milliseconds(400))
      let t = try XCTUnwrap(f.r["doc.tab.\(name)"]), need = (name as NSString).size(withAttributes: [.font: UIFont.preferredFont(forTextStyle: .subheadline)]).width
      if whole { XCTAssertGreaterThan(t.width, need + 40, "der ganze Titel") } else { XCTAssertLessThan(t.width, need + 60); XCTAssertEqual(t.maxX, width - 12, accuracy: 1, "bis an den Rand, nicht weiter") }
      XCTAssertLessThanOrEqual(t.maxX, width, "vorne, also ganz zu sehen"); XCTAssertGreaterThanOrEqual(t.minX, 0)
      print("PADMASS Browser Tab \(Int(width)): \(t.minX)–\(t.maxX)")
      w.isHidden = true; d.close()
    }
  }

  /// The notice of a failed page stands in the middle of the pane, at every width.
  func testFailureIsCentred() async throws {
    final class At { var r: [String: CGRect] = [:] }
    let dead = web.url("/x"); web.stop(); try await Task.sleep(for: .milliseconds(200))
    for width in [PadSplit.least, 390, 685, 834] {
      let d = PadDocs(), f = At()
      d.open(dead)
      let w = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first))
      w.rootViewController = UIHostingController(rootView: PadPane(docs: d).environment(\.padProbe) { f.r[$0] = $1 })
      w.frame = CGRect(x: 0, y: 0, width: width, height: 760); w.isHidden = false
      try await until("Hinweis") { d.page?.failure != nil && f.r["doc.fail"] != nil }
      try await Task.sleep(for: .milliseconds(400))
      let r = try XCTUnwrap(f.r["doc.fail"])
      XCTAssertEqual(r.midX, width / 2, accuracy: 1, "\(Int(width))")
      XCTAssertGreaterThanOrEqual(r.minX, 24); XCTAssertLessThanOrEqual(r.maxX, width - 24)
      print("PADMASS Browser Fehler \(Int(width)): \(r.minX)–\(r.maxX), oben \(r.minY), unten \(r.maxY)")
      w.isHidden = true; d.close()
    }
  }

  /// A page exactly as tall as the window: its fixed bar stays above the home indicator, its colour runs to the edge. A
  /// longer page keeps its own ground.
  func testColourRunsToTheEdge() async throws {
    web.page("/voll", "<style>html,body{margin:0;height:100%}footer{position:fixed;bottom:0;left:0;right:0;height:60px;background:#204080}</style><footer></footer>", title: "Voll")
    web.page("/dunkel", "<style>html,body{margin:0;height:100%;background:#fff}@media(prefers-color-scheme:dark){html,body{background:#101418}}</style>", title: "Dunkel")
    let a = try await app(quer) { p, _ in p.show(.session("s1")) }, w = a.window, d = a.pad.docs[.sessions]!
    a.vc.additionalSafeAreaInsets.bottom = max(0, 20 - w.safeAreaInsets.bottom)
    d.open(web.url("/voll")); let t = try XCTUnwrap(d.page)
    func rgb() -> [Int] { var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0; t.web?.underPageBackgroundColor.getRed(&r, green: &g, blue: &b, alpha: nil); return [r, g, b].map { Int(($0 * 255).rounded()) } }
    try await until("die Farbe der Fußleiste bis zur Kante") { zip(rgb(), [32, 64, 128]).allSatisfy { abs($0 - $1) < 6 } }
    let v = try XCTUnwrap(t.web), low = v.safeAreaInsets.bottom, r = v.convert(v.bounds, to: w)
    XCTAssertGreaterThanOrEqual(low, 20); XCTAssertEqual(r.maxY, w.bounds.height, accuracy: 1, "die Ansicht reicht bis zur Kante")
    let foot = try await js(t, "document.querySelector('footer').getBoundingClientRect().bottom") as? Double
    XCTAssertEqual(try XCTUnwrap(foot), v.bounds.height - low, accuracy: 1, "die Leiste bleibt frei zu tippen")
    t.load(web.url("/a"))
    try await until("eine lange Seite behält ihren Grund") { t.name == "Seite A" && rgb() == [255, 255, 255] }
    t.load(web.url("/dunkel"))
    try await until("ganz") { t.name == "Dunkel" && !t.loading }
    w.overrideUserInterfaceStyle = .dark
    try await until("dunkel geht die Farbe mit") { zip(rgb(), [16, 20, 24]).allSatisfy { abs($0 - $1) < 6 } }
  }
}
