import XCTest
@testable import Jeff

/// An empty project's line (DESIGN.md §9 "Leerzustände"): "Keine Sessions." first; open, how to start one where it
/// starts; closed, nothing more.
@MainActor
final class EmptyProjectTests: XCTestCase {
  func testOpenInTheAppFramePointsToThePlus() {
    XCTAssertEqual(BereichView.emptyProject(closed: false, composer: false, agent: "Jeff"), "Keine Sessions. Mit dem Plus unten startest du eine.")
  }

  func testOpenWithComposerPointsToIt() {
    XCTAssertEqual(BereichView.emptyProject(closed: false, composer: true, agent: "Jeff"), "Keine Sessions. Schreib Jeff unten, womit er anfangen soll.")
  }

  func testClosedSaysOnlyKeineSessions() {
    XCTAssertEqual(BereichView.emptyProject(closed: true, composer: false, agent: "Jeff"), "Keine Sessions.")
    XCTAssertEqual(BereichView.emptyProject(closed: true, composer: true, agent: "Jeff"), "Keine Sessions.")
  }
}
