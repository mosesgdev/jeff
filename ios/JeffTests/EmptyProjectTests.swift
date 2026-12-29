import XCTest
@testable import Jeff

/// An empty project's line (DESIGN.md §9 "Leerzustände"): "Keine Sessions." first; open, how to start one (the field at
/// the foot, since the plus is gone); closed, nothing more.
@MainActor
final class EmptyProjectTests: XCTestCase {
  func testOpenPointsToTheField() {
    XCTAssertEqual(BereichView.emptyProject(closed: false, agent: "Jeff"), "Keine Sessions. Schreib Jeff unten, womit er anfangen soll.")
  }

  func testClosedSaysOnlyKeineSessions() {
    XCTAssertEqual(BereichView.emptyProject(closed: true, agent: "Jeff"), "Keine Sessions.")
  }
}
