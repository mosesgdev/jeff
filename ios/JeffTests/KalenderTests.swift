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

  // Google in the test: one event with an etag per version; a write on an older one is a conflict, as on the server.
  @MainActor private final class Google {
    var title = "Alt", start = 1_797_840_000_000.0, etag = 1, gone = false
    var log: [String] = []
    let model = KalenderModel()
    var json: String { #"{"key":"primary/x1","id":"x1","calendarId":"primary","title":"\#(title)","start":\#(Int(start)),"end":\#(Int(start) + 3_600_000),"allDay":false,"attendees":[],"recurring":false,"etag":"\#(etag)","status":"confirmed","canEdit":true}"# }
    var event: CalEvent { try! JSONDecoder().decode(CalEvent.self, from: Data(json.utf8)) }
    init() {
      model.undoWindow = 0.05
      model.events = [event]
      model.transport = { [unowned self] method, _, body in
        try? await Task.sleep(nanoseconds: 80_000_000) // the answer takes its time
        let base = body["baseEtag"] as? String ?? ""
        guard base == "\(etag)" else { log.append("\(method) 409"); return (409, Data(#"{"error":"conflict","current":\#(json)}"#.utf8)) }
        log.append("\(method) ok")
        if method == "DELETE" { gone = true; return (200, Data("{}".utf8)) }
        let input = body["input"] as? [String: Any] ?? [:]
        if let t = input["title"] as? String { title = t }
        if let s = input["start"] as? Int { start = Double(s) }
        etag += 1
        return (200, Data(#"{"event":\#(json)}"#.utf8))
      }
    }
  }

  @MainActor func testADragRightAfterSavingCounts() async {
    let g = Google()
    let ev = g.event
    let save = Task { await g.model.update(ev, CalInput(title: "Neu")) }
    while g.model.events.first?.title != "Neu" { await Task.yield() }
    // the new title is on the card, Google has not answered yet: the drag starts from what is on the screen
    await g.model.move(g.model.events[0], to: ev.s.addingTimeInterval(7200))
    _ = await save.value
    XCTAssertEqual(g.log, ["PATCH ok", "PATCH ok"])
    XCTAssertEqual(g.title, "Neu")
    XCTAssertEqual(g.start, ev.start + 7_200_000)
    XCTAssertEqual(g.model.events.map(\.start), [ev.start + 7_200_000])
    XCTAssertEqual(g.model.events.map(\.title), ["Neu"])
  }

  @MainActor func testDeletingRightAfterSavingStaysDeleted() async {
    let g = Google()
    let ev = g.event
    let save = Task { await g.model.update(ev, CalInput(title: "Neu")) }
    while g.model.events.first?.title != "Neu" { await Task.yield() }
    await g.model.delete(g.model.events[0])
    _ = await save.value
    XCTAssertEqual(g.log, ["PATCH ok", "DELETE ok"])
    XCTAssertTrue(g.gone)
    XCTAssertTrue(g.model.events.isEmpty)
  }

  @MainActor func testAChangeMadeInGoogleIsStillAConflict() async {
    let g = Google()
    let ev = g.event
    g.title = "In Google"; g.etag = 7
    await g.model.update(ev, CalInput(title: "Neu"))
    XCTAssertEqual(g.log, ["PATCH 409"])
    XCTAssertEqual(g.model.events.map(\.title), ["In Google"])
  }
}
