import XCTest
@testable import Jeff

final class ReportTests: XCTestCase {
  func testChildReport() {
    let r = Report.parse("[Rückmeldung aus Unter-Session] T3 „Muster: Knopf reparieren“ hat geantwortet.\nStand: live\n\nFertig.\n\nSession-Id: s_abc123. Prüf das Ergebnis …")
    XCTAssertEqual(r, Report(kind: .report, title: "Muster: Knopf reparieren", id: "s_abc123", what: "hat geantwortet"))
  }
  func testNoteAndQueue() {
    XCTAssertEqual(Report.parse("[Hinweis aus Unter-Session] Hermes „Liste“: baut gerade\nSession-Id: s_1. Nichts zu tun"), Report(kind: .note, title: "Liste", id: "s_1", what: "baut gerade"))
    XCTAssertEqual(Report.parse("[Hinweis aus der Warteschlange] „Export“ konnte nicht starten: kaputt\nDie Aufgabe …"), Report(kind: .queue, title: "Export", id: nil, what: "konnte nicht starten"))
  }
  func testOwnWordsStay() {
    XCTAssertNil(Report.parse("Bitte prüf die Rückmeldung"))
    XCTAssertNil(Report.parse("[Rückmeldung] ohne Namen"))
  }
}
