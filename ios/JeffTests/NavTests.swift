// Navigation (DESIGN.md §12): the three symbols at the foot, the Seitenleiste, where a new session and a new voice chat
// start now that the second plus is gone, and that Jeff's main chat stays remembered through all of it.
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

  // MARK: Foot and Seitenleiste

  func testJeffLeadsBackToWhereHeStoodThenToTheStartPage() {
    for tab in 1...3 {
      let nav = AppNav()
      nav.area = "immo"
      nav.tapTab(tab)
      XCTAssertEqual(nav.tab, tab)
      nav.tapTab(0)
      XCTAssertEqual(nav.tab, 0, "tab \(tab)")
      XCTAssertEqual(nav.area, "immo", "the first tap only leads back (tab \(tab))")
      nav.tapTab(0)
      XCTAssertNil(nav.area, "the next one shows the start page")
      XCTAssertEqual(nav.go, .overview)
    }
  }

  func testEveryWayOutOfTheSeitenleisteClosesIt() {
    let p = ProjectPlace(area: "jeff", id: "uhr")
    let ways: [(String, (AppNav) -> Void, Int, AppNav.Go?)] = [
      ("Mail", { $0.tapTab(3) }, 3, nil), ("Bereich", { $0.pick("jeff") }, 0, .overview), ("Koordinator", { $0.pick(p) }, 0, .project(p)),
      ("Session", { $0.open("s1") }, 0, .session("s1")), ("Ohne Bereich", { $0.loose() }, 0, .loose),
      ("Jeffs Chat", { $0.ask() }, 0, .ask), ("Neue Session", { $0.newSession() }, 0, .newSession),
    ]
    for (name, go, tab, want) in ways {
      let nav = AppNav()
      nav.tapTab(2); nav.side = true
      go(nav)
      XCTAssertFalse(nav.side, name); XCTAssertEqual(nav.tab, tab, name); XCTAssertEqual(nav.go, want, name)
    }
  }

  // MARK: The field's place

  func testTheFieldWritesWhereThePageStands() {
    let nav = AppNav()
    XCTAssertEqual(nav.start.place, .auto)
    nav.pick("jeff"); XCTAssertEqual(nav.start.place, .area("jeff", nil))
    nav.project = "uhr"; XCTAssertEqual(nav.start.place, .area("jeff", "uhr"))
    nav.project = nil; XCTAssertEqual(nav.start.place, .area("jeff", nil))
    nav.pick(nil); XCTAssertEqual(nav.start.place, .auto)
    nav.follows = false
    nav.area = "jeff"; XCTAssertEqual(nav.start.place, .auto, "a wide iPad's list does not move the field")
  }

  func testAGhostIsOffOnABereichsPage() {
    let nav = AppNav()
    nav.start.ghost = true
    nav.pick("jeff")
    XCTAssertFalse(nav.start.ghost, "a Bereich's page has no ghost: what is written there belongs there")
  }

  // MARK: Where new things start

  func testTargetFollowsTheChosenBereichAndProject() {
    let nav = AppNav()
    XCTAssertEqual(nav.target(known: known), NewTarget(area: nil, project: nil), "the start page: Jeff without a Bereich")
    nav.area = "jeff"
    XCTAssertEqual(nav.target(known: known), NewTarget(area: "jeff", project: nil))
    nav.project = "watch"
    XCTAssertEqual(nav.target(known: known), NewTarget(area: "jeff", project: "watch"))
    nav.tapTab(1)
    XCTAssertEqual(nav.target(known: known), NewTarget(area: "jeff", project: "watch"), "from the Eingang: the last chosen place")
    nav.area = "gone"
    XCTAssertEqual(nav.target(known: known), NewTarget(area: nil, project: nil), "a Bereich the config lost counts as none")
    nav.area = "immo"
    XCTAssertNil(nav.project, "another Bereich drops the project")
  }

  func testNewSessionGoesHome() {
    let nav = AppNav()
    nav.tapTab(2)
    nav.newSession()
    XCTAssertEqual(nav.tab, 0)
    XCTAssertEqual(nav.go, .newSession)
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
    }, send: { s, t, _, _ in sends.append((s.id, t)) }, add: { _, _, _ in false })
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
