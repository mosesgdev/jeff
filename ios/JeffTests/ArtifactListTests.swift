import XCTest
@testable import Jeff

/// A project's artifacts as the server sends them (server/projects/artifacts.ts; Alex, 23 Dec). Made-up data.
final class ArtifactListTests: XCTestCase {
  func testDecodesTheServerList() throws {
    let json = #"{"artifacts":[{"id":"demo1","url":"https://claude.ai/artifact/demo1","title":"Plan","kind":"document","updated":"","session":"hermes~a","sessionTitle":"Koordinator Shop","at":1800000000000}]}"#
    struct L: Decodable { let artifacts: [ProjectArtifact] }
    let l = try JSONDecoder().decode(L.self, from: Data(json.utf8))
    XCTAssertEqual(l.artifacts.first?.title, "Plan")
    XCTAssertEqual(l.artifacts.first?.sessionTitle, "Koordinator Shop")
    XCTAssertEqual(BereichView.kindLabel("document"), "Dokument")
    XCTAssertEqual(BereichView.kindLabel("poster"), "Poster")
  }
}
