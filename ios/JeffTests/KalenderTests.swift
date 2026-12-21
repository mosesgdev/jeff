// Kalender on the iPhone: the free stretches of the working day (Planen), collision columns, the input the server gets
// (only what is set; never guests), and decoding the server's event (its `self` field).
import XCTest
@testable import Jeff

final class KalenderTests: XCTestCase {
  private func at(_ day: Date, _ h: Double) -> Double { Berlin.at(day, minutes: h * 60).timeIntervalSince1970 }

  func testFreeGapsInsideTheWorkingDay() {
    let d = Berlin.day(Date(timeIntervalSince1970: 1_797_840_000))
    let busy = [(at(d, 9), at(d, 10)), (at(d, 10.5), at(d, 11)), (at(d, 18.75), at(d, 20))]
    let g = PlanTime.freeGaps(day: d, busy: busy, work: [8, 19])
    XCTAssertEqual(g.map { $0.0 }, [at(d, 8), at(d, 10), at(d, 11)])
    XCTAssertEqual(g.last!.1, at(d, 18.75))
    XCTAssertTrue(PlanTime.freeGaps(day: d, busy: busy, work: [8, 19], min: 8 * 3600).isEmpty)
  }

  func testOverlappingEventsShareTheWidth() {
    let p = Pack.columns([("a", 600 * 60, 690 * 60), ("b", 630 * 60, 690 * 60), ("c", 720 * 60, 780 * 60)])
    XCTAssertEqual(p["a"]!.col, 0); XCTAssertEqual(p["a"]!.of, 2)
    XCTAssertEqual(p["b"]!.col, 1)
    XCTAssertEqual(p["c"]!.of, 1)
  }

  func testInputCarriesOnlyWhatIsSet() {
    XCTAssertEqual(CalInput(title: "Neu").json.keys.sorted(), ["title"])
    let move = CalInput(start: 10, end: 20, allDay: false).json
    XCTAssertEqual(move.keys.sorted(), ["allDay", "end", "start"])
    var clear = CalInput()
    clear.recurrence = .some(nil)
    XCTAssertTrue(clear.json["recurrence"] is NSNull)
    XCTAssertNil(CalInput(title: "x").json["attendees"])
  }

  func testDecodesTheServersEvent() throws {
    let json = #"{"key":"primary/x1","id":"x1","calendarId":"primary","title":"Weekly","start":1797840000000,"end":1797843600000,"allDay":false,"location":null,"description":null,"meetLink":null,"attendees":[{"email":"a@example.com","name":null,"response":"accepted","self":true,"organizer":true,"optional":false},{"email":"b@example.com","name":"B","response":"needsAction","self":false,"organizer":false,"optional":false}],"organizer":null,"recurring":false,"recurrence":null,"recurringEventId":null,"htmlLink":null,"etag":"\"1\"","updated":null,"status":"confirmed","eventType":"default","canEdit":true,"readOnlyReason":null,"area":"immo","jeff":null,"project":null}"#
    let e = try JSONDecoder().decode(CalEvent.self, from: Data(json.utf8))
    XCTAssertEqual(e.guests.map(\.email), ["b@example.com"])
    XCTAssertEqual(Berlin.time(e.s), "09:00")
  }
}
