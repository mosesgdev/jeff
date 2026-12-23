// The day grid, laid out for real in a window and measured (Kalender.swift `kalProbe`): an event starts on its hour's
// line and is never taller than it lasts, at the normal and at a large type size, in day and week.
import SwiftUI
import XCTest
@testable import Jeff

@MainActor final class KalGridTests: XCTestCase {
  private let hour: CGFloat = 56
  private final class Frames { var all: [String: CGRect] = [:] }

  private func event(_ id: String, _ day: Date, _ from: Double, _ to: Double) -> CalEvent {
    let s = Berlin.at(day, minutes: from * 60).timeIntervalSince1970 * 1000, e = Berlin.at(day, minutes: to * 60).timeIntervalSince1970 * 1000
    let json = #"{"key":"primary/\#(id)","id":"\#(id)","calendarId":"primary","title":"Ein ziemlich langer Titel für diesen Termin im Kalender","start":\#(Int(s)),"end":\#(Int(e)),"allDay":false,"attendees":[],"recurring":false,"etag":"1","status":"confirmed","canEdit":true}"#
    return try! JSONDecoder().decode(CalEvent.self, from: Data(json.utf8))
  }

  private func measure(_ view: CalView, _ size: DynamicTypeSize, planning: Bool = false, start: Int = 9) async throws -> [String: CGRect] {
    let d = UserDefaults.standard, old = (d.string(forKey: "jeff.cal.view"), d.bool(forKey: "jeff.cal.planning"))
    d.set(view.rawValue, forKey: "jeff.cal.view"); d.set(planning, forKey: "jeff.cal.planning")
    defer { d.set(old.0, forKey: "jeff.cal.view"); d.set(old.1, forKey: "jeff.cal.planning") }
    let m = KalenderModel()
    let day = m.anchor
    m.events = [event("ganz", day, 14, 15), event("viertel", day, 9, 9.25), event("halb", day, 11.5, 12), event("lang", day, 16, 18.5)]
    if planning {
      m.plan = Plan(blocks: [PlanBlock(id: "fokus", title: "Ein ziemlich langer Titel für diesen Fokusblock", area: nil, kind: nil, ref: nil, s: Berlin.at(day, minutes: 20 * 60).timeIntervalSince1970 * 1000, e: Berlin.at(day, minutes: 21 * 60).timeIntervalSince1970 * 1000, remind: true)], tasks: [], work: [8, 19])
    }
    let frames = Frames()
    let grid = KalGrid(m: m, color: { _ in .blue }, open: { _ in }, new: { _ in }, block: { _ in }, gap: { _ in }, startHour: start)
      .environment(\.kalProbe) { frames.all[$0] = $1 }
      .environment(\.dynamicTypeSize, size)
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let w = UIWindow(windowScene: scene)
    w.frame = CGRect(x: 0, y: 0, width: 375, height: 667)
    w.rootViewController = UIHostingController(rootView: grid)
    w.isHidden = false
    defer { w.isHidden = true }
    for _ in 0..<40 where frames.all["event:lang"] == nil || frames.all["line18"] == nil { w.layoutIfNeeded(); try await Task.sleep(for: .milliseconds(50)) }
    try await Task.sleep(for: .milliseconds(200))
    // where it opened: how far the content is scrolled
    if let s = Self.scrollView(w) { frames.all["scroll"] = CGRect(x: 0, y: s.contentOffset.y, width: 1, height: 1) }
    return frames.all
  }

  private static func scrollView(_ v: UIView) -> UIScrollView? {
    (v as? UIScrollView).flatMap { $0.contentSize.height > 1000 ? $0 : nil } ?? v.subviews.lazy.compactMap { scrollView($0) }.first
  }

  /// The grid opens at its start hour: that line stands just below the top, its label whole.
  func testItOpensAtTheStartHour() async throws {
    for view in [CalView.day, .week] {
      for size in [DynamicTypeSize.large, .accessibility2] {
        for h in [7, 12] {
          let f = try await measure(view, size, start: h)
          let below = CGFloat(h) * hour - (try XCTUnwrap(f["scroll"])).minY
          print("MESSUNG Scrollziel \(view) \(size) \(h) Uhr: Linie \(below) pt unter der Oberkante")
          XCTAssertGreaterThan(below, 5, "\(view) \(size) \(h)")
          XCTAssertLessThan(below, 50, "\(view) \(size) \(h)")
        }
      }
    }
  }

  private func check(_ view: CalView, _ size: DynamicTypeSize, line: UInt = #line) async throws {
    let f = try await measure(view, size)
    func y(_ n: String) throws -> CGRect { try XCTUnwrap(f[n], n, line: line) }
    for h in 1..<24 {
      XCTAssertEqual(try y("line\(h)").minY, CGFloat(h) * hour, accuracy: 0.5, "Linie \(h) Uhr", line: line)
      XCTAssertEqual(try y("label\(h)").midY, CGFloat(h) * hour, accuracy: 1, "Beschriftung \(h) Uhr", line: line)
    }
    // 1 pt below its line on purpose
    for (id, h) in [("ganz", 14), ("viertel", 9), ("lang", 16)] {
      let gap = try y("event:\(id)").minY - 1 - y("line\(h)").minY
      print("MESSUNG \(view) \(size) \(id): Kante minus Linie \(gap) pt, Höhe \(try y("event:\(id)").height)")
      XCTAssertEqual(gap, 0, accuracy: 1, "\(id) auf der Linie", line: line)
    }
    XCTAssertEqual(try y("event:ganz").height, hour - 3, accuracy: 0.5, line: line)
    XCTAssertEqual(try y("event:viertel").height, 22, accuracy: 0.5, "Mindesthöhe", line: line)
    XCTAssertEqual(try y("event:halb").height, hour / 2 - 3, accuracy: 0.5, line: line)
    XCTAssertEqual(try y("event:lang").height, 2.5 * hour - 3, accuracy: 0.5, line: line)
    let now = Berlin.minutes(Date()) / 60 * hour
    XCTAssertEqual(try y("now").midY, now, accuracy: 1.5, "Jetzt-Linie", line: line)
  }

  func testDayAtTheNormalSize() async throws { try await check(.day, .large) }
  func testDayAtALargeSize() async throws { try await check(.day, .accessibility2) }
  func testWeekAtTheNormalSize() async throws { try await check(.week, .large) }
  func testWeekAtALargeSize() async throws { try await check(.week, .accessibility2) }

  func testPlanenBlocksGapsAndWorkingHours() async throws {
    for size in [DynamicTypeSize.large, .accessibility2] {
      let f = try await measure(.day, size, planning: true)
      let block = try XCTUnwrap(f["block:fokus"])
      XCTAssertEqual(block.minY - 1, try XCTUnwrap(f["line20"]).minY, accuracy: 1, "\(size)")
      XCTAssertEqual(block.height, hour - 3, accuracy: 0.5, "\(size)")
      XCTAssertEqual(try XCTUnwrap(f["before"]).maxY, try XCTUnwrap(f["line8"]).minY, accuracy: 1, "\(size)")
      XCTAssertEqual(try XCTUnwrap(f["after"]).minY, try XCTUnwrap(f["line19"]).minY, accuracy: 1, "\(size)")
    }
  }

  func testATapNamesTheQuarterItIsIn() {
    XCTAssertEqual(KalGrid.slot(14 * hour + 1), 14 * 60)
    XCTAssertEqual(KalGrid.slot(14 * hour + 0.3 * hour), 14 * 60 + 15)
    XCTAssertEqual(KalGrid.slot(14 * hour - 1), 13 * 60 + 45)
    XCTAssertEqual(KalGrid.slot(-5), 0)
    XCTAssertEqual(KalGrid.slot(24 * hour), 23 * 60)
  }
}
