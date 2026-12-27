// The chat ends above the status pill's strip: scrolled up, nothing of it shows behind the pill or the composer
// (Alex, 27 Dec: "the pill hides information behind it"). Made-up lines, no server.
import SwiftUI
import XCTest
@testable import Jeff

@MainActor final class PillCoverTests: XCTestCase {
  struct Host: View {
    let pill: PillInput
    let lines: [ChatLine]
    var body: some View {
      Transcript(lines: lines) { EmptyView() }
        .chatHead { Color.clear.frame(height: 100) }
        .chatFoot { PillStrip(input: pill); Color.clear.frame(height: 56) }
    }
  }
  private let lines = (0..<12).map { i in
    ChatLine(id: "\(i)", role: i % 2 == 0 ? .me : .jeff, text: Array(repeating: "Der Kalender lädt jede Woche einzeln und hält die letzten vier im Speicher.", count: 6).joined(separator: " "))
  }

  private func scroller(_ v: UIView) -> UIScrollView? {
    if let s = v as? UIScrollView, s.contentSize.height > s.bounds.height { return s }
    return v.subviews.lazy.compactMap { self.scroller($0) }.first
  }
  /// The share of dark pixels between two heights.
  private func ink(_ w: UIWindow, _ from: CGFloat, _ to: CGFloat) -> Double {
    let f = UIGraphicsImageRendererFormat(); f.scale = 1
    let cg = UIGraphicsImageRenderer(bounds: w.bounds, format: f).image { _ in w.drawHierarchy(in: w.bounds, afterScreenUpdates: true) }.cgImage!
    let wd = cg.width, ht = cg.height
    var px = [UInt8](repeating: 0, count: wd * ht * 4)
    CGContext(data: &px, width: wd, height: ht, bitsPerComponent: 8, bytesPerRow: wd * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!.draw(cg, in: CGRect(x: 0, y: 0, width: wd, height: ht))
    var n = 0
    for y in Int(from)..<Int(to) { for x in 0..<wd where px[(y * wd + x) * 4] < 235 { n += 1 } }
    return Double(n) / Double(wd * (Int(to) - Int(from)))
  }

  func testNothingRunsBehindThePillsStrip() async throws {
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let w = UIWindow(windowScene: scene)
    w.overrideUserInterfaceStyle = .light
    defer { w.isHidden = true }
    // No pill: the strip itself has to be empty, so every dark pixel in it is chat.
    w.rootViewController = UIHostingController(rootView: Host(pill: PillInput(), lines: lines).environment(Store()))
    w.isHidden = false
    try await Task.sleep(for: .milliseconds(1200))
    let s = try XCTUnwrap(scroller(w))
    let end = s.contentOffset.y
    let foot = w.bounds.height - w.safeAreaInsets.bottom - 56 - T.pillStrip
    for up in [0, 20, 44, 100, 600] as [CGFloat] {
      s.setContentOffset(CGPoint(x: 0, y: end - up), animated: false)
      try await Task.sleep(for: .milliseconds(150))
      let behind = ink(w, foot + 1, w.bounds.height - w.safeAreaInsets.bottom), above = ink(w, foot - 200, foot - T.headFade)
      print("MESSUNG Pille \(Int(up)) pt: dahinter \(behind), darüber \(above)")
      XCTAssertEqual(behind, 0, accuracy: 0.0005, "\(up) pt above the end: chat behind the strip")
      XCTAssertGreaterThan(above, 0.02, "the chat itself shows")
    }
    if let dir = ProcessInfo.processInfo.environment["SHOTS"] {
      for dark in [false, true] {
        w.overrideUserInterfaceStyle = dark ? .dark : .light
        w.rootViewController = UIHostingController(rootView: Host(pill: PillInput(turn: true, status: "Befehl · pnpm test", since: HomeStatus.now() - 72_000), lines: lines).background(T.ground).environment(Store()))
        try await Task.sleep(for: .milliseconds(1200))
        let s = try XCTUnwrap(scroller(w)), end = s.contentOffset.y
        for up in [0, 44] as [CGFloat] {
          s.setContentOffset(CGPoint(x: 0, y: end - up), animated: false)
          try await Task.sleep(for: .milliseconds(200))
          let img = UIGraphicsImageRenderer(bounds: w.bounds).image { _ in w.drawHierarchy(in: w.bounds, afterScreenUpdates: true) }
          try img.pngData()!.write(to: URL(fileURLWithPath: "\(dir)/ios-\(dark ? "dunkel" : "hell")-\(Int(up)).png"))
        }
      }
    }
  }
}
