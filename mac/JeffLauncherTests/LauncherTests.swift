// The launcher's rules without a window: match ranking, the Escape ladder and keys, the clipboard store (pins,
// secrets never recorded), and which sessions count as "Braucht dich".
import AppKit
import XCTest
@testable import Jeff_Launcher

private func session(_ id: String, state: String, ago: Double = 1, preview: String? = nil, ask: String? = nil, area: String? = nil,
                     parent: String? = nil, archived: Bool = false, closed: Bool = false, seen: Bool = false, title: String? = nil) -> Session {
  let now = HomeStatus.now()
  let t = now - ago * 60_000
  let json = """
    {"id":"\(id)","harness":"hermes","area":\(area.map { "\"\($0)\"" } ?? "null"),"title":"\(title ?? id)","state":"\(state)",
     "preview":\(preview.map { "\"\($0)\"" } ?? "null"),"archived":\(archived),"parent":\(parent.map { "\"\($0)\"" } ?? "null"),
     "answer":null,"closedAt":\(closed ? "\(t)" : "null"),"ask":\(ask ?? "null"),"stateAt":\(t),"updatedAt":\(t),"activeAt":\(t)\(seen ? ",\"seenAt\":\(t + 1)" : "")}
    """
  return try! JSONDecoder().decode(Session.self, from: Data(json.utf8))
}

final class RankingTests: XCTestCase {
  func testScoreTiers() {
    XCTAssertEqual(Match.score("Safari", "saf"), 3)
    XCTAssertEqual(Match.score("Visual Studio Code", "stu"), 2)
    XCTAssertEqual(Match.score("Visual Studio Code", "vsc"), 2, "initials")
    XCTAssertEqual(Match.score("Terminal", "min"), 1)
    XCTAssertEqual(Match.score("Terminal", "xyz"), 0)
    XCTAssertEqual(Match.score("Systemeinstellungen", "sys ein"), 1, "every word must match, the weakest decides")
    XCTAssertEqual(Match.score("Übersicht", "uber"), 3, "accents ignored")
  }

  func testBestMatchFirstThenKind() {
    var d = Ranking.Data()
    d.apps = [AppEntry(name: "Terminal", path: "/T.app", bundleID: nil), AppEntry(name: "Kontakte", path: "/K.app", bundleID: nil)]
    d.sessions = [session("Termin Steuerberater", state: "idle")]
    d.areas = [try! JSONDecoder().decode(Area.self, from: Data(#"{"id":"t","label":"Termine"}"#.utf8))]
    let hits = Ranking.hits("ter", d)
    XCTAssertEqual(hits.map(\.title), ["Terminal", "Termin Steuerberater", "Termine"], "start matches by kind: app, session, area")
    XCTAssertFalse(hits.contains { $0.title == "Kontakte" })
  }

  func testUsageBreaksTiesAndRunningIsMarked() {
    var d = Ranking.Data()
    d.apps = [AppEntry(name: "Mail", path: "/Mail.app", bundleID: nil), AppEntry(name: "Maps", path: "/Maps.app", bundleID: nil)]
    d.running = ["/Maps.app"]
    XCTAssertEqual(Ranking.hits("ma", d).first?.title, "Mail", "shorter title first without usage")
    d.usage = ["app:/Maps.app": 3]
    let hits = Ranking.hits("ma", d)
    XCTAssertEqual(hits.first?.title, "Maps")
    XCTAssertEqual(hits.first?.target, .app(AppEntry(name: "Maps", path: "/Maps.app", bundleID: nil), running: true))
  }

  func testCommandsAndCaps() {
    var d = Ranking.Data()
    d.apps = (0..<20).map { AppEntry(name: "Zeta \($0)", path: "/z\($0).app", bundleID: nil) }
    XCTAssertEqual(Ranking.hits("zeta", d).count, Ranking.caps[.app])
    XCTAssertEqual(Ranking.hits("clipboard", Ranking.Data()).first?.target, .command(.clipboard), "found by keyword")
    XCTAssertTrue(Ranking.hits("   ", d).isEmpty)
  }

  func testAskChatsOnlyByTyping() throws {
    let json = #"{"chats":[{"id":"hermes~c1","harness":"hermes","area":null,"title":"Rhea: Ist der Export fertig?","state":"replied","updatedAt":5,"seenAt":5,"text":"Rhea\nIst der Export fertig?\nSeit wann?"}]}"#
    var d = Ranking.Data()
    d.asks = try JSONDecoder().decode(AskList.self, from: Data(json.utf8)).chats
    XCTAssertEqual(Ranking.hits("rhea", d).map(\.sub), ["Jeff fragen"])
    XCTAssertEqual(Ranking.hits("seit wann", d).map(\.id), ["ses:hermes~c1"], "by a follow-up question")
    XCTAssertTrue(Ranking.hits("kuchen", d).isEmpty)
    d.sessions = [d.asks[0].session]
    XCTAssertEqual(Ranking.hits("rhea", d).count, 1, "opened: once, as the session")
  }

  func testArchivedAndSideSessions() {
    var d = Ranking.Data()
    d.sessions = [session("Plan alt", state: "done", ago: 1, archived: true), session("Plan neu", state: "idle", ago: 100)]
    XCTAssertEqual(Ranking.hits("plan", d).map(\.title), ["Plan neu", "Plan alt"], "archived after live ones")
  }
}

final class PanelStateTests: XCTestCase {
  func testEscapeLadder() {
    var st = PanelState(stack: [.launcher, .clipboard], query: "abc")
    XCTAssertEqual(PanelLogic.escape(st), .clearQuery)
    st = PanelLogic.step(st, .escape, rows: 3)!.state
    XCTAssertEqual(st.query, "")
    XCTAssertEqual(PanelLogic.escape(st), .back)
    st = PanelLogic.step(st, .escape, rows: 3)!.state
    XCTAssertEqual(st.stack, [.launcher])
    XCTAssertEqual(PanelLogic.step(st, .escape, rows: 3)!.effect, .close)
  }

  func testOwnShortcutScreenClosesOnEscape() {
    let st = PanelState.root(.clipboard)
    XCTAssertEqual(PanelLogic.step(st, .escape, rows: 2)!.effect, .close)
  }

  func testTabAsksOnlyWithText() {
    let empty = PanelState()
    XCTAssertFalse(PanelLogic.tabAsks(empty))
    XCTAssertEqual(PanelLogic.step(empty, .tab, rows: 4)!.effect, .none)
    let typed = PanelLogic.typed(empty, "  Wie wird das Wetter? ")
    let s = PanelLogic.step(typed, .tab, rows: 4)!
    XCTAssertEqual(s.effect, .ask("Wie wird das Wetter?"))
    XCTAssertEqual(s.state.screen, .answer)
    XCTAssertEqual(s.state.query, "")
    // Esc from the answer goes back to the list, then closes.
    let back = PanelLogic.step(s.state, .escape, rows: 0)!.state
    XCTAssertEqual(back.screen, .launcher)
    XCTAssertNil(back.session)
  }

  func testFollowUpsInAnswer() {
    var st = PanelState(stack: [.launcher, .answer], query: "und morgen?", session: "s1")
    XCTAssertEqual(PanelLogic.step(st, .enter, rows: 0)!.effect, .follow(session: "s1", text: "und morgen?"))
    XCTAssertEqual(PanelLogic.step(st, .tab, rows: 0)!.effect, .follow(session: "s1", text: "und morgen?"))
    st.query = ""
    XCTAssertEqual(PanelLogic.step(st, .cmdJ, rows: 0)!.effect, .handoff(session: "s1", index: nil))
  }

  func testEnterWithoutMatchesAsks() {
    let st = PanelLogic.typed(PanelState(), "Frage an Jeff")
    XCTAssertEqual(PanelLogic.step(st, .enter, rows: 0)!.effect, .ask("Frage an Jeff"))
    XCTAssertEqual(PanelLogic.step(st, .enter, rows: 2)!.effect, .activate(index: 0))
  }

  func testSelectionStaysInRange() {
    var st = PanelState()
    st = PanelLogic.step(st, .up, rows: 3)!.state
    XCTAssertEqual(st.sel, 0)
    for _ in 0..<5 { st = PanelLogic.step(st, .down, rows: 3)!.state }
    XCTAssertEqual(st.sel, 2)
    // The switcher's ⇥ wraps.
    var sw = PanelState.root(.switcher)
    sw.sel = 2
    XCTAssertEqual(PanelLogic.step(sw, .tab, rows: 3)!.state.sel, 0)
  }

  func testQuickAnswerKeysOnlyInEmptyLauncher() {
    let st = PanelState()
    XCTAssertEqual(PanelLogic.step(st, .cmdNumber(2), rows: 3)!.effect, .quick(index: 0, option: 1))
    XCTAssertNil(PanelLogic.step(PanelLogic.typed(st, "x"), .cmdNumber(1), rows: 3), "typed: the key is not ours")
    XCTAssertEqual(PanelLogic.step(st, .cmdR, rows: 3)!.effect, .startReply(index: 0))
    let reply = PanelLogic.typed(PanelLogic.push(st, .reply("s9")), "Ja, bitte")
    XCTAssertEqual(PanelLogic.step(reply, .enter, rows: 0)!.effect, .reply(session: "s9", text: "Ja, bitte"))
  }

  func testReopenedKeepsAMinute() {
    let st = PanelLogic.typed(PanelState(), "abc")
    let now = Date()
    XCTAssertEqual(st.reopened(hiddenAt: now.addingTimeInterval(-30), now: now).query, "abc")
    XCTAssertEqual(st.reopened(hiddenAt: now.addingTimeInterval(-90), now: now), PanelState())
    XCTAssertEqual(st.reopened(hiddenAt: nil, now: now), PanelState())
  }
}

final class ClipboardStoreTests: XCTestCase {
  private var dir: URL!
  override func setUp() { dir = FileManager.default.temporaryDirectory.appendingPathComponent("clip-\(UUID().uuidString)") }
  override func tearDown() { try? FileManager.default.removeItem(at: dir) }

  func testNewestFirstAndDuplicatesMoveUp() {
    let s = ClipboardStore(dir: dir)
    let t = Date()
    s.add(ClipCapture(kind: .text, text: "eins"), at: t)
    s.add(ClipCapture(kind: .text, text: "zwei"), at: t.addingTimeInterval(1))
    XCTAssertEqual(s.items().map(\.text), ["zwei", "eins"])
    s.add(ClipCapture(kind: .text, text: "eins"), at: t.addingTimeInterval(2))
    XCTAssertEqual(s.items().map(\.text), ["eins", "zwei"])
    XCTAssertEqual(s.count, 2, "a copy already there moves up, no second row")
    XCTAssertNil(s.add(ClipCapture(kind: .text, text: "   ")), "blank text is not recorded")
  }

  func testPinsComeFirstAndSurviveClearAndPrune() {
    let s = ClipboardStore(dir: dir, limit: 3)
    let t = Date()
    let pinned = s.add(ClipCapture(kind: .text, text: "IBAN"), at: t)!
    s.setPinned(pinned.id, true)
    for i in 0..<5 { s.add(ClipCapture(kind: .text, text: "x\(i)"), at: t.addingTimeInterval(Double(i + 1))) }
    let items = s.items()
    XCTAssertEqual(items.first?.text, "IBAN")
    XCTAssertTrue(items.first!.pinned)
    XCTAssertEqual(items.count, 4, "the newest 3 unpinned plus the pin")
    s.clear()
    XCTAssertEqual(s.items().map(\.text), ["IBAN"])
  }

  func testSearchAndDelete() {
    let s = ClipboardStore(dir: dir)
    s.add(ClipCapture(kind: .text, text: "Grüße aus München", app: "Mail"))
    let other = s.add(ClipCapture(kind: .text, text: "anderes", app: "Notizen"))!
    XCTAssertEqual(s.items(query: "munchen").count, 1, "accents ignored")
    XCTAssertEqual(s.items(query: "notizen").map(\.text), ["anderes"], "the app counts too")
    s.delete(other.id)
    XCTAssertEqual(s.count, 1)
  }

  func testImagesAreFiles() {
    let s = ClipboardStore(dir: dir)
    let png = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 2, pixelsHigh: 2, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
                               isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!.representation(using: .png, properties: [:])!
    let it = s.add(ClipCapture(kind: .image, text: "", png: png))!
    let url = s.imageURL(it)!
    XCTAssertTrue(FileManager.default.fileExists(atPath: url.path))
    s.delete(it.id)
    XCTAssertFalse(FileManager.default.fileExists(atPath: url.path))
  }

  func testConcealedIsNeverRecorded() {
    let pb = NSPasteboard.withUniqueName()
    defer { pb.releaseGlobally() }
    pb.declareTypes([.string, .init("org.nspasteboard.ConcealedType")], owner: nil)
    pb.setString("geheim123", forType: .string)
    XCTAssertNil(ClipboardCapture.read(pb), "a password manager's copy is skipped")

    pb.clearContents()
    pb.declareTypes([.string, .init("org.nspasteboard.TransientType")], owner: nil)
    pb.setString("einmal", forType: .string)
    XCTAssertNil(ClipboardCapture.read(pb))

    pb.clearContents()
    pb.setString("normal", forType: .string)
    XCTAssertEqual(ClipboardCapture.read(pb)?.text, "normal")

    // Our own write (marked) is not recorded again.
    let s = ClipboardStore(dir: dir)
    let it = s.add(ClipCapture(kind: .text, text: "von uns"))!
    ClipboardCapture.write(it, store: s, to: pb)
    XCTAssertNil(ClipboardCapture.read(pb))
  }

  func testColorsAndFiles() {
    XCTAssertEqual(ColorValue("#4F7D8F")?.hex, "#4f7d8f")
    XCTAssertEqual(ColorValue("#fff")?.hex, "#ffffff")
    XCTAssertEqual(ColorValue("rgb(79, 125, 143)")?.hex, "#4f7d8f")
    XCTAssertNil(ColorValue("#12345"))
    XCTAssertNil(ColorValue("Hallo"))
    let pb = NSPasteboard.withUniqueName()
    defer { pb.releaseGlobally() }
    pb.clearContents()
    pb.writeObjects([URL(fileURLWithPath: "/System/Applications/Calendar.app") as NSURL])
    let c = ClipboardCapture.read(pb)
    XCTAssertEqual(c?.kind, .file)
    XCTAssertEqual(c?.text, "/System/Applications/Calendar.app")
  }
}

final class StatusTests: XCTestCase {
  func testNeedRows() {
    let approval = session("a", state: "waiting", ago: 5, preview: "Freigabe: rm -rf build")
    let question = session("q", state: "waiting", ago: 1, ask: #"{"question":"A oder B?","options":[],"groups":null}"#)
    let failed = session("f", state: "failed", ago: 10)
    let oldFail = session("of", state: "failed", ago: 60 * 24 * 3)
    let fresh = session("n", state: "replied", ago: 2)
    let running = session("r", state: "running")
    let parent = session("p", state: "idle", ago: 30)
    let kid = session("k", state: "waiting", ago: 3, preview: "Freigabe: x", parent: "p")
    let all = [approval, question, failed, oldFail, fresh, running, parent, kid]
    let need = Home.need(all)
    XCTAssertEqual(need.map(\.id), ["q", "a", "f", "p"], "waiting, approvals, fresh failures and a parent whose child waits; newest first")
    XCTAssertFalse(need.contains { $0.id == "k" }, "a child shows under its parent, not on its own")
    let recent = Home.recent(all, skip: need)
    XCTAssertEqual(recent.map(\.id), ["r", "n", "of"], "the rest by last activity, children excluded")
  }

  func testStatusWords() {
    XCTAssertEqual(HomeStatus.own(session("a", state: "waiting", preview: "Freigabe: x")).word, "Freigabe")
    XCTAssertEqual(HomeStatus.own(session("q", state: "waiting", ask: #"{"question":"Wann?","options":[],"groups":null}"#)).word, "Frage")
    XCTAssertEqual(HomeStatus.own(session("r", state: "running")).word, "Läuft")
    XCTAssertEqual(HomeStatus.own(session("n", state: "replied")), .neu)
    XCTAssertEqual(HomeStatus.own(session("s", state: "replied", seen: true)), .seen)
    XCTAssertEqual(HomeStatus.own(session("d", state: "replied", closed: true)), .off)
  }

  func testQuickAnswers() {
    XCTAssertEqual(Home.quick(session("a", state: "waiting", preview: "Freigabe: x")), [.allow, .deny])
    let opts = session("o", state: "waiting", ask: #"{"question":"Welcher Tag?","options":[{"label":"Dienstag","description":null,"reply":"Dienstag passt"},{"label":"Donnerstag","description":null,"reply":null}],"groups":null}"#)
    XCTAssertEqual(Home.quick(opts), [.option(label: "Dienstag", reply: "Dienstag passt"), .option(label: "Donnerstag", reply: "Donnerstag")])
    XCTAssertEqual(Home.choices("Soll ich (Variante A oder Variante B) nehmen?"), ["Variante A", "Variante B"])
    XCTAssertEqual(Home.choices("Weißt du, ob morgen oder übermorgen?"), ["Morgen", "Übermorgen"])
    XCTAssertEqual(Home.choices("Alles erledigt."), [])
  }
}
