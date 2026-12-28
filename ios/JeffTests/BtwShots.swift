// Pictures of a side question's sheet, scrolled a little, with made-up data (only with TEST_RUNNER_SHOTS set): its chat
// fades out under the head, like every session's. The server is the one inside the test (FakeJeff), nothing live is touched.
import SwiftUI
import XCTest
@testable import Jeff

@MainActor final class BtwShots: XCTestCase {
  private func ses(_ j: [String: Any]) -> Session {
    try! JSONDecoder().decode(Session.self, from: JSONSerialization.data(withJSONObject: ["harness": "hermes", "area": "jeff", "state": "replied", "updatedAt": 1].merging(j) { $1 }))
  }
  private func scroller(_ v: UIView) -> UIScrollView? {
    if let s = v as? UIScrollView, s.contentSize.height > s.bounds.height, s.bounds.height > 200 { return s }
    return v.subviews.lazy.compactMap { self.scroller($0) }.first
  }

  func testShots() async throws {
    guard let dir = ProcessInfo.processInfo.environment["SHOTS"] else { throw XCTSkip("no SHOTS") }
    let fake = try await FakeJeff()
    defer { fake.stop() }
    let q = "Welche anderen Firmen arbeiten noch viel mit Fax?"
    fake.store([user(q)] + (0..<6).flatMap { i in [jeff("Antwort \(i). " + String(repeating: "Dort hängen Verträge und Fristen noch am Fax. ", count: 8)), user("Frage \(i)")] } + [jeff("Fertig.")])
    let store = Store(), host = BtwHost()
    let parent = ses(["id": "p", "title": "Makler mit Faxnummer suchen"])
    store.sessions = [parent, ses(["id": "s1", "title": "Firmen mit Fax-Nutzung finden", "parent": "p", "side": true, "forkQuestion": q])]
    host.open = "s1"
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    for dark in [false, true] {
      let w = UIWindow(windowScene: scene)
      w.overrideUserInterfaceStyle = dark ? .dark : .light
      w.rootViewController = UIHostingController(rootView: BtwSheet(parent: parent, host: host, take: { _ in }).environment(store).environment(AppNav()).environment(GPTLive()))
      w.isHidden = false
      try await Task.sleep(for: .milliseconds(2500))
      for (name, back) in [("ende", 0.0), ("mitte", 330), ("oben", 100_000)] {
        let s = try XCTUnwrap(scroller(w))
        let top = -s.adjustedContentInset.top
        s.setContentOffset(CGPoint(x: 0, y: max(top, s.contentOffset.y - back)), animated: false)
        try await Task.sleep(for: .milliseconds(500))
        let img = UIGraphicsImageRenderer(bounds: w.bounds).image { _ in w.drawHierarchy(in: w.bounds, afterScreenUpdates: true) }
        try img.pngData()!.write(to: URL(fileURLWithPath: "\(dir)/ios-btw-\(dark ? "dunkel" : "hell")-\(name).png"))
      }
      w.isHidden = true
    }
  }
}
