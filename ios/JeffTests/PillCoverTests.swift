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

  /// The same with the real composer and the keyboard up, at the end and scrolled up, light and dark: against the same page
  /// with an empty chat, so every pixel that differs from the strip down to the keyboard is chat behind the foot.
  @MainActor @Observable final class Typing { var on = false; var foot = CGRect.zero }
  struct TypingHost: View {
    let t: Typing
    let lines: [ChatLine]
    @State private var text = ""
    @FocusState private var focus: Bool
    var body: some View {
      Transcript(lines: lines) { EmptyView() }
        .chatFoot {
          VStack(spacing: 0) {
            PillStrip(input: PillInput(queue: [.init(id: "q", run: "r", text: "Danach bitte ausliefern")]))
            Composer(text: $text, place: "test", placeholder: "Nachricht an T3", focus: $focus) {}
          }
          .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { t.foot = $0 }
        }
        .chatHead { Color.clear.frame(height: 100) }
        .background(T.ground)
        .onChange(of: t.on) { focus = t.on }
    }
  }
  private func pixels(_ w: UIWindow) -> (px: [UInt8], wd: Int) {
    let f = UIGraphicsImageRendererFormat(); f.scale = 1
    let cg = UIGraphicsImageRenderer(bounds: w.bounds, format: f).image { _ in w.drawHierarchy(in: w.bounds, afterScreenUpdates: true) }.cgImage!
    var px = [UInt8](repeating: 0, count: cg.width * cg.height * 4)
    CGContext(data: &px, width: cg.width, height: cg.height, bitsPerComponent: 8, bytesPerRow: cg.width * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!.draw(cg, in: CGRect(x: 0, y: 0, width: cg.width, height: cg.height))
    return (px, cg.width)
  }

  func testWhoScrolledUpIsLeftAloneWhenTheKeyboardComes() async throws {
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let t = Typing(), w = UIWindow(windowScene: scene)
    w.rootViewController = UIHostingController(rootView: TypingHost(t: t, lines: lines).environment(Store()))
    w.makeKeyAndVisible()
    defer { w.isHidden = true }
    try await Task.sleep(for: .milliseconds(1000))
    let s = try XCTUnwrap(scroller(w)), rest = t.foot.minY
    s.setContentOffset(CGPoint(x: 0, y: s.contentOffset.y - 400), animated: false)
    try await Task.sleep(for: .milliseconds(300))
    let was = s.contentOffset.y
    t.on = true
    try await Task.sleep(for: .milliseconds(1800))
    try XCTSkipIf(rest - t.foot.minY < 100, "no software keyboard in this Simulator")
    XCTAssertEqual(s.contentOffset.y, was, accuracy: 2)
  }

  func testNothingRunsBehindThePillWithTheKeyboardUp() async throws {
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let hold = ProcessInfo.processInfo.environment["HOLD"].flatMap(Int.init) ?? 0
    var keyboard = CGRect.zero
    let seen = NotificationCenter.default.addObserver(forName: UIResponder.keyboardDidShowNotification, object: nil, queue: .main) { n in
      let r = n.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect ?? .zero
      MainActor.assumeIsolated { keyboard = r }
    }
    defer { NotificationCenter.default.removeObserver(seen) }
    for dark in [false, true] {
      var empty: [UInt8] = []
      for chat in [[], lines] {
        let t = Typing(), w = UIWindow(windowScene: scene)
        w.overrideUserInterfaceStyle = dark ? .dark : .light
        w.rootViewController = UIHostingController(rootView: TypingHost(t: t, lines: chat).environment(Store()))
        w.makeKeyAndVisible()
        defer { w.isHidden = true }
        try await Task.sleep(for: .milliseconds(1000))
        keyboard = .zero
        t.on = true
        for _ in 0..<40 where keyboard.height == 0 { try await Task.sleep(for: .milliseconds(100)) }
        try await Task.sleep(for: .milliseconds(700))
        try XCTSkipIf(keyboard.height < 150, "no software keyboard in this Simulator (\(keyboard))")
        XCTAssertLessThanOrEqual(t.foot.maxY, keyboard.minY + 1, "the composer stands above the keyboard")
        let top = Int(t.foot.minY.rounded(.up)) + 1, bottom = Int(keyboard.minY)
        if chat.isEmpty { empty = pixels(w).px; continue }
        let s = try XCTUnwrap(scroller(w))
        let end = s.contentSize.height + s.adjustedContentInset.bottom - s.bounds.height
        print("MESSUNG Tastatur \(dark ? "dunkel" : "hell"): Tastatur ab \(keyboard.minY), Fuß ab \(t.foot.minY), Rest bis Ende \(end - s.contentOffset.y)")
        // 8 pt: the padding under the "end" marker, as when the page opens
        XCTAssertEqual(s.contentOffset.y, end, accuracy: 10, "who stood at the end still does with the keyboard up")
        for up in [0, 20, 44, 100] as [CGFloat] {
          s.setContentOffset(CGPoint(x: 0, y: end - up), animated: false)
          try await Task.sleep(for: .milliseconds(250))
          let (px, wd) = pixels(w)
          func differs(_ a: Int, _ b: Int) -> Double {
            var n = 0
            for i in stride(from: a * wd * 4, to: b * wd * 4, by: 4) where (0..<3).contains(where: { abs(Int(px[i + $0]) - Int(empty[i + $0])) > 12 }) { n += 1 }
            return Double(n) / Double((b - a) * wd)
          }
          let behind = differs(top, bottom), above = differs(top - 120, top - 20)
          print("MESSUNG Tastatur \(dark ? "dunkel" : "hell") \(Int(up)) pt: dahinter \(behind), darüber \(above)")
          // the blinking caret is 0.001 at most
          XCTAssertLessThan(behind, 0.002, "\(up) pt above the end: chat behind the foot")
          XCTAssertGreaterThan(above, 0.02, "the chat itself shows")
          if let dir = ProcessInfo.processInfo.environment["SHOTS"] {
            let img = UIGraphicsImageRenderer(bounds: w.bounds).image { _ in w.drawHierarchy(in: w.bounds, afterScreenUpdates: true) }
            try img.pngData()!.write(to: URL(fileURLWithPath: "\(dir)/tastatur-\(dark ? "dunkel" : "hell")-\(Int(up)).png"))
          }
          if hold > 0, up == 0 || up == 44 { print("HALT \(dark ? "dunkel" : "hell")-\(Int(up))"); try await Task.sleep(for: .seconds(hold)) }
        }
      }
    }
  }
}
