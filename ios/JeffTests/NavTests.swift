// Navigation (DESIGN.md §12): the Bereich button in the capsule, the plus and its "Neu" menu, where a new session
// and a new voice chat start, and that Jeff's main chat stays remembered through all of it.
import XCTest
@testable import Jeff

@MainActor
final class NavTests: XCTestCase {
  private let known: (String) -> Bool = { ["jeff", "immo"].contains($0) }

  private func ses(_ id: String, area: String?, project: String? = nil, state: String = "running") -> Session {
    var j: [String: Any] = ["id": id, "harness": "hermes", "title": "Gespräch mit Jeff", "state": state, "preview": "", "archived": false,
                            "updatedAt": 1_800_000_000_000.0, "stateAt": 1_800_000_000_000.0]
    if let area { j["area"] = area }
    if let project { j["project"] = project }
    return try! JSONDecoder().decode(Session.self, from: JSONSerialization.data(withJSONObject: j))
  }

  // MARK: Bereich button

  func testAreaButtonOnTheOverviewOpensAndClosesTheMenu() {
    let nav = AppNav()
    nav.tapArea()
    XCTAssertTrue(nav.menu)
    XCTAssertEqual(nav.tab, 0)
    nav.tapArea()
    XCTAssertFalse(nav.menu)
  }

  func testAreaButtonFromAnotherTabFirstLeadsBackToTheOverview() {
    for tab in 1...3 {
      let nav = AppNav()
      nav.area = "immo"
      nav.tapTab(tab)
      nav.tapArea()
      XCTAssertEqual(nav.tab, 0, "tab \(tab)")
      XCTAssertFalse(nav.menu, "the first tap only leads back (tab \(tab))")
      XCTAssertEqual(nav.go, .overview)
      XCTAssertEqual(nav.area, "immo", "the chosen Bereich stays")
      nav.go = nil
      nav.tapArea()
      XCTAssertTrue(nav.menu, "the next tap opens the menu (tab \(tab))")
    }
  }

  func testPickingABereichShowsItsOverview() {
    let nav = AppNav()
    nav.tapTab(2)
    nav.tapArea(); nav.tapArea()
    nav.pick("jeff")
    XCTAssertEqual(nav.area, "jeff")
    XCTAssertEqual(nav.tab, 0)
    XCTAssertFalse(nav.menu)
  }

  func testNeverBothMenus() {
    let nav = AppNav()
    nav.tapArea()
    nav.tapPlus()
    XCTAssertTrue(nav.plusMenu)
    XCTAssertFalse(nav.menu, "the plus closes the Bereich menu")
    nav.tapArea()
    XCTAssertTrue(nav.menu)
    XCTAssertFalse(nav.plusMenu, "the Bereich button closes the plus menu")
    nav.tapPlus(); nav.tapPlus()
    XCTAssertFalse(nav.plusMenu, "a second tap on the × closes it")
    XCTAssertFalse(nav.menu)
    nav.tapPlus(); nav.tapTab(3)
    XCTAssertFalse(nav.plusMenu, "a tab closes it")
  }

  func testLongPressAsksJeffFromEveryTab() {
    for tab in 0...3 {
      let nav = AppNav()
      nav.tapTab(tab)
      nav.tapPlus()
      nav.ask()
      XCTAssertEqual(nav.tab, 0)
      XCTAssertEqual(nav.go, .ask)
      XCTAssertFalse(nav.plusMenu)
    }
  }

  // MARK: Where new things start

  func testTargetFollowsTheChosenBereichAndProject() {
    let nav = AppNav()
    XCTAssertEqual(nav.target(known: known), NewTarget(area: nil, project: nil), "Alle: Jeff without a Bereich")
    nav.area = "jeff"
    XCTAssertEqual(nav.target(known: known), NewTarget(area: "jeff", project: nil))
    nav.project = "watch"
    XCTAssertEqual(nav.target(known: known), NewTarget(area: "jeff", project: "watch"))
    nav.tapTab(1)
    XCTAssertEqual(nav.target(known: known), NewTarget(area: "jeff", project: "watch"), "from the Eingang: the last chosen place")
    nav.area = "gone"
    XCTAssertEqual(nav.target(known: known), NewTarget(area: nil, project: nil), "a Bereich the config lost counts as Alle")
    nav.area = "immo"
    XCTAssertNil(nav.project, "another Bereich drops the project")
  }

  func testNewSessionGoesHome() {
    let nav = AppNav()
    nav.tapTab(2); nav.tapPlus()
    nav.newSession()
    XCTAssertEqual(nav.tab, 0)
    XCTAssertEqual(nav.go, .newSession)
    XCTAssertFalse(nav.plusMenu)
  }

  func testVoiceStartBody() {
    let all = NewTalk.body("Hallo", NewTarget(area: nil, project: nil))
    XCTAssertTrue(all["area"] is NSNull)
    XCTAssertNil(all["project"])
    XCTAssertEqual(all["voice"] as? Bool, true)
    XCTAssertEqual(all["prompt"] as? String, "Hallo")
    let proj = NewTalk.body("Hallo", NewTarget(area: "jeff", project: "watch"))
    XCTAssertEqual(proj["area"] as? String, "jeff")
    XCTAssertEqual(proj["project"] as? String, "watch")
    XCTAssertEqual(proj["voice"] as? Bool, true)
    let area = NewTalk.body("Hallo", NewTarget(area: "immo", project: nil))
    XCTAssertEqual(area["area"] as? String, "immo")
    XCTAssertNil(area["project"])
  }

  // MARK: Voice chat and the main chat

  func testVoiceChatStartsItsOwnSessionOnlyWithTheFirstWordsAndKeepsTheMainChat() async throws {
    let before = UserDefaults.standard.string(forKey: Chat.key)
    UserDefaults.standard.set("main-1", forKey: Chat.key)
    defer { UserDefaults.standard.set(before, forKey: Chat.key) }
    let main = Chat()
    XCTAssertEqual(main.sessionId, "main-1")

    let store = Store()
    var starts: [[String: any Sendable]] = []
    var sends: [(String, String)] = []
    let talk = NewTalk(target: NewTarget(area: "jeff", project: "watch"), start: { body in
      starts.append(body)
      return self.ses("new-1", area: "jeff", project: "watch")
    }, send: { s, t, _, _ in sends.append((s.id, t)) })
    XCTAssertNil(talk.sessionId, "no session before Jeff hears anything (a call ended at once leaves nothing)")
    XCTAssertTrue(starts.isEmpty)

    try await talk.hand("Wie weit ist die Uhr?", store: store)
    XCTAssertEqual(starts.count, 1)
    XCTAssertEqual(starts[0]["area"] as? String, "jeff")
    XCTAssertEqual(starts[0]["project"] as? String, "watch")
    XCTAssertEqual(talk.sessionId, "new-1")
    XCTAssertNotNil(store.index["new-1"], "afterwards it stands in the lists")

    try await talk.hand("Und die Komplikation?", store: store)
    XCTAssertEqual(starts.count, 1, "the next words go to the same session")
    XCTAssertEqual(sends.map(\.0), ["new-1"])

    XCTAssertEqual(main.sessionId, "main-1", "the main chat is untouched")
    XCTAssertEqual(UserDefaults.standard.string(forKey: Chat.key), "main-1")
  }

  func testAnOwnChatNeverReplacesTheRememberedMainChat() {
    let before = UserDefaults.standard.string(forKey: Chat.key)
    UserDefaults.standard.set("main-1", forKey: Chat.key)
    defer { UserDefaults.standard.set(before, forKey: Chat.key) }
    let own = Chat(remember: false)
    XCTAssertNil(own.sessionId, "a new conversation starts empty, not in the main chat")
    own.open("other-2", store: Store())
    XCTAssertEqual(own.sessionId, "other-2")
    own.open(nil, store: Store())
    XCTAssertEqual(UserDefaults.standard.string(forKey: Chat.key), "main-1")
    XCTAssertEqual(Chat().sessionId, "main-1")
  }
}
