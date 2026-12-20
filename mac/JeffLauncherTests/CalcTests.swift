// The calculator with Alex's examples, German numbers, percent, units and currencies (fixed rates, no network).
import XCTest
@testable import Jeff_Launcher

final class CalcTests: XCTestCase {
  private let rates = CurrencyRates(date: Date(timeIntervalSince1970: 1_797_638_400), fetched: .now, rates: ["EUR": 1, "USD": 1.05, "GBP": 0.83, "CHF": 0.94])

  private func value(_ s: String) -> Double? { Calc.evaluate(s, rates: rates)?.value }

  func testAlexsExamples() {
    XCTAssertEqual(value("12*7"), 84)
    XCTAssertEqual(value("(1200-300)/4"), 225)
    XCTAssertEqual(value("15% von 80"), 12)
    XCTAssertEqual(value("2^10"), 1024)
    XCTAssertEqual(value("sqrt(16)"), 4)
    XCTAssertEqual(value("100 EUR in USD")!, 105, accuracy: 1e-9)
    XCTAssertEqual(value("5 km in mi")!, 3.106855961, accuracy: 1e-6)
    XCTAssertEqual(value("3 Tage in Stunden"), 72)
  }

  func testDisplayAndCopy() {
    let r = Calc.evaluate("2^10")!
    XCTAssertEqual(r.display, "1.024")
    XCTAssertEqual(r.copy, "1024")
    XCTAssertEqual(Calc.evaluate("5 km in mi")!.display, "3,10686 mi")
    XCTAssertEqual(Calc.evaluate("5 km in mi")!.copy, "3,10686")
    XCTAssertEqual(Calc.evaluate("3 Tage in Stunden")!.display, "72 Stunden")
    let c = Calc.evaluate("100 EUR in USD", rates: rates)!
    XCTAssertEqual(c.display, "105 USD")
    XCTAssertTrue(c.note!.contains("EZB"))
    XCTAssertEqual(Calc.evaluate("10/3")!.display, "3,3333333333")
    XCTAssertEqual(Calc.evaluate("0.1+0.2")!.display, "0,3", "no float noise")
  }

  func testGermanNumbers() {
    XCTAssertEqual(value("1,5*2"), 3)
    XCTAssertEqual(value("1.200*2"), 2400, "thousands dot")
    XCTAssertEqual(value("1.200,50+0,50"), 1201)
    XCTAssertEqual(value("1.5*2"), 3, "an English decimal point still works")
    XCTAssertEqual(value("2 × 3 ÷ 4"), 1.5)
    XCTAssertEqual(Calc.number("1.234.567"), 1_234_567)
  }

  func testPercent() {
    XCTAssertEqual(value("100+10%"), 110)
    XCTAssertEqual(value("80-25%"), 60)
    XCTAssertEqual(value("50%"), 0.5)
    XCTAssertEqual(value("20% of 150"), 30)
  }

  func testUnitsAndCurrencies() {
    XCTAssertEqual(value("100 c in f")!, 212, accuracy: 1e-9)
    XCTAssertEqual(value("2*3 km in m"), 6000)
    XCTAssertEqual(value("1 gb in mb"), 1000)
    XCTAssertEqual(value("€100 in usd")!, 105, accuracy: 1e-9)
    XCTAssertEqual(value("50 chf in eur")!, 50 / 0.94, accuracy: 1e-9)
    let none = Calc.evaluate("100 EUR in USD", rates: nil)!
    XCTAssertEqual(none.display, "Keine Kurse")
    XCTAssertNil(Calc.evaluate("5 km in kg"), "different kinds do not convert")
  }

  func testNotACalculation() {
    for s in ["42", "Safari", "Termin am 12.", "Release 2", "", "abc*2", "1/0"] {
      XCTAssertNil(Calc.evaluate(s), s)
    }
  }

  func testECBFeed() {
    let xml = """
      <gesmes:Envelope><Cube><Cube time='2026-12-19'><Cube currency='USD' rate='1.0432'/><Cube currency='JPY' rate='162.5'/></Cube></Cube></gesmes:Envelope>
      """
    let r = CurrencyRates.parseECB(Data(xml.utf8))!
    XCTAssertEqual(r.rates["USD"], 1.0432)
    XCTAssertEqual(r.rates["EUR"], 1)
    XCTAssertEqual(Calendar(identifier: .gregorian).dateComponents(in: TimeZone(identifier: "Europe/Berlin")!, from: r.date).day, 19)
  }
}

final class ToolTests: XCTestCase {
  func testExtractNewText() {
    XCTAssertEqual(TextAction.extract("Gern:\n<text>\nHallo Welt\n</text>\nFertig."), "Hallo Welt")
    XCTAssertEqual(TextAction.extract("<text>Hallo Wel"), "Hallo Wel", "while it streams")
    XCTAssertEqual(TextAction.extract("  Nur Text  "), "Nur Text")
  }

  func testActionsFilterAndOwnInstruction() {
    XCTAssertEqual(TextAction.matching(""), TextAction.all)
    XCTAssertEqual(TextAction.matching("engl"), [.toEnglish, .custom("engl")])
    XCTAssertEqual(TextAction.matching("als Stichpunkte").last, .custom("als Stichpunkte"))
    XCTAssertTrue(TextAction.formal.prompt("hey du").contains("<original>\nhey du\n</original>"))
  }

  func testPreviewKeys() {
    var st = PanelState(stack: [.actions, .actionResult], session: "s1")
    XCTAssertEqual(PanelLogic.step(st, .enter, rows: 0)!.effect, .accept, "empty field: take the text")
    st.query = "noch kürzer"
    XCTAssertEqual(PanelLogic.step(st, .enter, rows: 0)!.effect, .follow(session: "s1", text: "noch kürzer"))
    st.query = ""
    let back = PanelLogic.step(st, .escape, rows: 0)!.state
    XCTAssertEqual(back.stack, [.actions], "Esc drops the preview, back to the actions")
    XCTAssertEqual(PanelLogic.step(back, .escape, rows: 7)!.effect, .close)
    XCTAssertEqual(PanelLogic.step(PanelState(stack: [.color]), .enter, rows: 3)!.effect, .activate(index: 0))
  }

  func testColorFormats() {
    let c = ColorValue("#4f7d8f")!
    XCTAssertEqual(ColorFormat.hex.text(c), "#4f7d8f")
    XCTAssertEqual(ColorFormat.rgb.text(c), "rgb(79, 125, 143)")
    XCTAssertEqual(ColorFormat.hsl.text(c), "hsl(197, 29%, 44%)")
    XCTAssertEqual(ColorValue("#ffffff")!.hsl, "hsl(0, 0%, 100%)")
  }

  func testLauncherDefaultIsCmdSpace() {
    XCTAssertEqual(KeyShortcut.launcher.label, "⌘Space")
    XCTAssertEqual(KeyShortcut.textActions.label, "⌥⌘J")
  }
}
