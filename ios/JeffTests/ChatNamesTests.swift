// A message keeps its name when older ones go (Core/ChatNames.swift; web twin: web/src/lib/chatKeys.test.ts).
import XCTest
@testable import Jeff

final class ChatNamesTests: XCTestCase {
  func testAMessageKeepsItsNameWhenOlderOnesGoAndItsAnswerGrows() {
    let all: [(jeff: Bool, text: String)] = [(false, "eins"), (true, "1"), (false, "zwei"), (true, "2"), (true, "2b"), (false, "drei"), (true, "3")]
    let names = ChatNames.of(all)
    XCTAssertEqual(Set(names).count, all.count)
    XCTAssertEqual(ChatNames.of(Array(all.dropFirst(2))), Array(names.dropFirst(2)))
    XCTAssertEqual(Array(ChatNames.of(all.dropLast() + [(true, "3 und mehr"), (false, "vier")]).prefix(7)), names)
  }
  func testTheSameWordsTwiceAreTwoMessages() {
    XCTAssertEqual(Set(ChatNames.of([(false, "weiter"), (true, "x"), (false, "weiter"), (true, "y")])).count, 4)
  }
  func testStepsAreCountedWithinTheirAnswer() throws {
    let items = try JSONDecoder().decode([T3Item].self, from: Data(#"[{"id":"s41","kind":"thinking"},{"id":"call_7","kind":"tool"},{"id":"s42","kind":"assistant"}]"#.utf8))
    XCTAssertEqual(ChatNames.steps(items, of: "a-1").map(\.id), ["a-1.0", "call_7", "a-1.2"])
  }
}
