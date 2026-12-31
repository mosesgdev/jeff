// Pictures of the Mac's screen with a made-up desktop (only with TEST_RUNNER_SHOTS set), and that the bar never lies on it.
import SwiftUI
import XCTest
@testable import Jeff

@MainActor final class RemoteShots: XCTestCase {
  static func desk(_ w: Int = 1728, _ h: Int = 1117) -> RFBClient.Picture {
    let size = CGSize(width: w, height: h), f = UIGraphicsImageRendererFormat(); f.scale = 1
    let i = UIGraphicsImageRenderer(size: size, format: f).image { c in
      UIColor(red: 0.20, green: 0.32, blue: 0.45, alpha: 1).setFill(); c.fill(CGRect(origin: .zero, size: size))
      UIColor(white: 1, alpha: 0.85).setFill(); c.fill(CGRect(x: 0, y: 0, width: w, height: 32))
      ("  Finder   Ablage   Bearbeiten   Darstellung" as NSString).draw(at: CGPoint(x: 16, y: 6), withAttributes: [.font: UIFont.systemFont(ofSize: 17, weight: .medium)])
      for (n, r) in [CGRect(x: 160, y: 120, width: 820, height: 620), CGRect(x: 760, y: 300, width: 780, height: 640)].enumerated() {
        UIColor.white.setFill(); UIBezierPath(roundedRect: r, cornerRadius: 14).fill()
        UIColor(white: 0.9, alpha: 1).setFill(); c.fill(CGRect(x: r.minX, y: r.minY + 14, width: r.width, height: 34))
        ("Fenster \(n + 1)" as NSString).draw(at: CGPoint(x: r.midX - 40, y: r.minY + 20), withAttributes: [.font: UIFont.systemFont(ofSize: 18, weight: .semibold)])
        for l in 0..<14 { ("Zeile \(l + 1): Text zum Lesen auf dem Mac" as NSString).draw(at: CGPoint(x: r.minX + 24, y: r.minY + 68 + CGFloat(l) * 34), withAttributes: [.font: UIFont.systemFont(ofSize: 20)]) }
      }
      UIColor(white: 1, alpha: 0.35).setFill(); UIBezierPath(roundedRect: CGRect(x: w / 2 - 380, y: h - 90, width: 760, height: 78), cornerRadius: 22).fill()
    }
    return RFBClient.Picture(image: i.cgImage!, size: size)
  }

  private func window(_ v: some View) throws -> UIWindow {
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let w = UIWindow(windowScene: scene)
    w.rootViewController = UIHostingController(rootView: v)
    w.makeKeyAndVisible()
    return w
  }
  private func shot(_ w: UIWindow, _ name: String) throws {
    guard let dir = ProcessInfo.processInfo.environment["SHOTS"] else { return }
    let img = UIGraphicsImageRenderer(bounds: w.bounds).image { _ in w.drawHierarchy(in: w.bounds, afterScreenUpdates: true) }
    try img.pngData()!.write(to: URL(fileURLWithPath: "\(dir)/\(Device.kind)-\(name).png"))
  }
  private func turn(_ w: UIWindow, _ m: UIInterfaceOrientationMask) async throws {
    w.windowScene?.requestGeometryUpdate(.iOS(interfaceOrientations: m)) { e in print("turn: \(e)") }
    try await Task.sleep(for: .seconds(1.2))
  }

  func testTheScreenUprightAndSideways() async throws {
    let s = RemoteSession(); s.demo(.connected, Self.desk(), reading: RemoteReading(delay: 0.148, bytes: 210_000, pictures: 6.5, sent: CGSize(width: 1512, height: 982), whole: CGSize(width: 3024, height: 1964), saving: true))
    UserDefaults.standard.set(true, forKey: "macScreenGauge"); defer { UserDefaults.standard.removeObject(forKey: "macScreenGauge") }
    let w = try window(RemoteDesk(session: s))
    RemoteTurn.set(true)
    defer { w.isHidden = true; RemoteTurn.set(false) }
    for (name, m) in [("hoch", UIInterfaceOrientationMask.portrait), ("quer", .landscapeRight)] {
      try await turn(w, m)
      // An iPad's window turns only with the device.
      if Device.kind == "iPhone" { XCTAssertEqual(w.bounds.width > w.bounds.height, name == "quer", name) }
      try shot(w, name)
    }
    try await turn(w, .portrait)
    s.demo(.again, Self.desk()); try await Task.sleep(for: .milliseconds(300)); try shot(w, "neu-verbinden")
    s.demo(.connected, Self.desk()); s.cover(true); try await Task.sleep(for: .milliseconds(300)); try shot(w, "verdeckt")
  }

  func testTheSignInAndItsFailures() async throws {
    let s = RemoteSession(); s.demo(.idle, nil)
    let w = try window(RemoteScreen(session: s)); defer { w.isHidden = true }
    try await Task.sleep(for: .milliseconds(500)); try shot(w, "anmelden")
    for (n, f) in [("fehler-freigabe", RemoteFault.sharingOff), ("fehler-anmeldung", .login), ("fehler-tailscale", .tailscaleOff)] {
      s.demo(.failed(f), nil); try await Task.sleep(for: .milliseconds(300)); try shot(w, n)
    }
    s.demo(.connecting, nil); try await Task.sleep(for: .milliseconds(300)); try shot(w, "verbindet")
  }

  func testWhatTheStreamSays() async throws {
    let s = RemoteSession(), w = try window(RemoteDesk(session: s)); defer { w.isHidden = true }
    let read = RemoteReading(delay: 0.148, bytes: 310_000, pictures: 24, sent: CGSize(width: 1890, height: 1228), whole: CGSize(width: 3024, height: 1964))
    UserDefaults.standard.set(true, forKey: "macScreenGauge"); defer { UserDefaults.standard.removeObject(forKey: "macScreenGauge") }
    for (n, news) in [("suche", RemoteSession.News.searching), ("code", .code("482 913")), ("bestaetigt", .confirmed("482 913")), ("gesperrt", .note("Das MacBook ist gesperrt. Du siehst es über die Bildschirmfreigabe."))] {
      s.demo(.connected, Self.desk(), reading: read, news: news, way: n == "suche" ? .stream : .sharing)
      try await Task.sleep(for: .milliseconds(400)); try shot(w, "stream-\(n)")
    }
  }

  func testTheKeysOverTheKeyboard() async throws {
    let s = RemoteSession(); s.tap(.command)
    let w = try window(VStack { Spacer(); RemoteKeyRow(session: s) {} }.background(.black).preferredColorScheme(.dark)); defer { w.isHidden = true }
    try await Task.sleep(for: .milliseconds(300)); try shot(w, "tasten")
  }
}
