// A T3 question's answer is keyed by T3's own question id (T3 0.0.45+), its text only when the agent sends none.
import XCTest
@testable import Jeff

final class T3PromptTests: XCTestCase {
  func testKeyIsTheId() throws {
    let json = #"{"id":"0","question":"Welcher Weg?","options":[{"label":"A"}],"multi":false}"#
    let p = try JSONDecoder().decode(T3Prompt.self, from: Data(json.utf8))
    XCTAssertEqual(p.key, "0")
  }

  func testOlderAgentWithoutIdKeysByText() throws {
    let json = #"{"question":"Welcher Weg?","options":[]}"#
    let p = try JSONDecoder().decode(T3Prompt.self, from: Data(json.utf8))
    XCTAssertEqual(p.key, "Welcher Weg?")
  }

  func testRefusalInGerman() {
    XCTAssertEqual(t3ErrorText("Answer each question before sending."), "Bitte jede Frage beantworten")
    XCTAssertEqual(t3ErrorText("anders"), "anders")
  }
}
