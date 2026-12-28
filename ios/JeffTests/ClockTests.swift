// Times in Buzz (a message, a reminder, a chat about a message): always two digits for the minute.
import XCTest
@testable import Jeff

final class ClockTests: XCTestCase {
  func testMinutesBelowTen() throws {
    let cal = Calendar.current
    let tomorrow = try XCTUnwrap(cal.date(byAdding: .day, value: 1, to: .now)), later = try XCTUnwrap(cal.date(byAdding: .day, value: 5, to: .now))
    for h in [9, 12] {
      for m in 0..<10 {
        let at = { (d: Date) in cal.date(bySettingHour: h, minute: m, second: 0, of: d)! }
        let want = String(format: "%02d:%02d", h, m)
        XCTAssertEqual(clock(at(.now)), want)
        XCTAssertEqual(dueText(at(.now)), "um \(want)")
        XCTAssertEqual(dueText(at(tomorrow)), "morgen um \(want)")
        XCTAssertTrue(dueText(at(later)).hasSuffix(" um \(want)"), dueText(at(later)))
        XCTAssertTrue(dayClock(at(.now)).hasSuffix(want), dayClock(at(.now)))
      }
    }
    XCTAssertEqual(clock(cal.date(bySettingHour: 12, minute: 36, second: 0, of: .now)!), "12:36")
  }
}
