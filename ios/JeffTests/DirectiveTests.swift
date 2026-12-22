// The same cases as web/src/lib/answer.test.ts and widget.test.ts: generative UI in Jeff's answers on the iPhone.
// Artifact ids and titles are made up (the repo is public).
import XCTest
@testable import Jeff

final class DirectiveTests: XCTestCase {
  typealias B = MarkdownParse.Block
  let A = "https://claude.ai/artifact/Xy7Qm2Pd9LkT4vWn8RbZ3c"
  var line: String { "::artifact{url=\"\(A)\" title=\"Muster GmbH: questions for our call\"}" }

  private func kinds(_ bs: [B]) -> [String] {
    bs.map {
      switch $0 {
      case .para: "para"
      case .artifact: "artifact"
      case .widget(_, let ok): ok ? "widget" : "widget-bad"
      case .note: "note"
      case .link: "link"
      case .media: "media"
      case .code: "code"
      case .list: "list"
      default: "other"
      }
    }
  }
  private func raw(_ bs: [B]) -> String {
    bs.compactMap { if case .para(let s) = $0 { s } else if case .code(let s, _) = $0 { s } else { nil } }.joined(separator: "\n")
  }

  func testLiteralArtifactLineBetweenText() {
    let b = MarkdownParse.blocks("Hier sind die Fragen.\n\(line)\nSag, wenn etwas fehlt.")
    XCTAssertEqual(kinds(b), ["para", "artifact", "para"])
    guard case .artifact(let url, let title, let meta) = b[1] else { return XCTFail() }
    XCTAssertEqual(url, A)
    XCTAssertEqual(title, "Muster GmbH: questions for our call")
    XCTAssertEqual(meta, "Claude-Artefakt · claude.ai")
    XCTAssertFalse(raw(b).contains("::"))
  }

  func testStreamingCharacterByCharacterNeverShowsHalfADirective() {
    let full = "Hier sind die Fragen.\n\(line)\nSag, wenn etwas fehlt."
    for i in 1...full.count {
      let b = MarkdownParse.blocks(String(full.prefix(i)))
      XCTAssertFalse(raw(b).contains("::"), "at \(i)")
    }
  }

  func testInvalidUrlUnknownDirectivesAndCode() {
    XCTAssertEqual(kinds(MarkdownParse.blocks("::artifact{url=\"https://evil.example/artifact/abcdefgh\" title=\"Plan\"}")), ["link"])
    XCTAssertEqual(kinds(MarkdownParse.blocks("::artifact{url=\"javascript:alert(1)\" title=\"Plan\"}")), ["note"])
    let u = MarkdownParse.blocks("::chart{url=\"https://example.com/c\" title=\"Umsatz\"}\n::todo{title=\"Angebot prüfen\"}\n::weird{x=\"1\"}")
    XCTAssertEqual(kinds(u), ["link", "note", "note"])
    if case .note(let t) = u[1] { XCTAssertEqual(t, "Angebot prüfen") } else { XCTFail() }
    if case .note(let t) = u[2] { XCTAssertEqual(t, "weird") } else { XCTFail() }
    let c = MarkdownParse.blocks("```\n\(line)\n::preview{file=\"/Users/x/a.html\"}\n```")
    XCTAssertEqual(kinds(c), ["code"])
    XCTAssertTrue(raw(c).contains("::artifact"))
  }

  func testArtifactLinksAndDedupe() {
    let b = MarkdownParse.blocks("\(A)\n- [Kalkulation](\(A))\n\(line)\n::browser{url=\"\(A)?sk=x\" title=\"Fragen\"}")
    XCTAssertEqual(kinds(b), ["artifact"])
    // the first name wins (an untitled bare link takes the next title given), as on the web
    if case .artifact(_, let t, _) = b[0] { XCTAssertEqual(t, "Kalkulation") }
    XCTAssertEqual(kinds(MarkdownParse.blocks("Das liegt unter \(A) bereit.")), ["para"])
  }

  func testPreviewAllowedRelativeAndNonHtml() {
    XCTAssertEqual(kinds(MarkdownParse.blocks("::preview{file=\"/Users/x/chart.html\"}")), ["widget"])
    for l in ["::preview{file=\"chart.html\"}", "::preview{file=\"~/c.html\"}", "::preview{}", "::preview{file=\"/a/../b.html\"}"] {
      XCTAssertEqual(kinds(MarkdownParse.blocks(l)), ["widget-bad"], l)
    }
    XCTAssertEqual(kinds(MarkdownParse.blocks("::preview{file=\"/Users/x/plot.png\"}")), ["media"])
  }

  func testWidgetDocumentAndSendGate() {
    let d = WidgetDoc.document("<!doctype html><html><head><style>p{}</style></head><body></body></html>", css: WidgetDoc.themeCSS(vars: [("--foreground", "#000000"), ("--bad", "x;}</style>")], font: "-apple-system", dark: false))
    XCTAssertTrue(d.hasPrefix("<!doctype html><html><head><meta name=\"viewport\""))
    XCTAssertTrue(d.contains("connect-src 'none'"))
    XCTAssertFalse(d.contains("--bad"))
    XCTAssertLessThan(d.range(of: "jeff-theme")!.lowerBound, d.range(of: "p{}")!.lowerBound)
    let now = Date()
    let tap = now.addingTimeInterval(-0.3)
    XCTAssertEqual(WidgetDoc.check(text: " Zeig Q3 ", tapAt: tap, usedTap: nil, lastSend: nil, now: now), .ok("Zeig Q3"))
    XCTAssertEqual(WidgetDoc.check(text: "x", tapAt: nil, usedTap: nil, lastSend: nil, now: now), .refused("no-click"))
    XCTAssertEqual(WidgetDoc.check(text: "x", tapAt: tap, usedTap: tap, lastSend: nil, now: now), .refused("no-click"))
    XCTAssertEqual(WidgetDoc.check(text: "x", tapAt: now.addingTimeInterval(-5), usedTap: nil, lastSend: nil, now: now), .refused("no-click"))
    XCTAssertEqual(WidgetDoc.check(text: String(repeating: "x", count: 501), tapAt: tap, usedTap: nil, lastSend: nil, now: now), .refused("too-long"))
    XCTAssertEqual(WidgetDoc.check(text: "/model x", tapAt: tap, usedTap: nil, lastSend: nil, now: now), .refused("invalid"))
  }
}
