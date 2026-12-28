// Pictures of the composer's dictation with made-up data (only with TEST_RUNNER_SHOTS set), and that the chat above
// never moves when the row becomes the recording.
import SwiftUI
import XCTest
@testable import Jeff

@MainActor final class DictationShots: XCTestCase {
  struct Host: View {
    @State var text: String
    let place: String
    var placeholder = "Nachricht an Jeff"
    var live = true
    var title = "Jeff"
    var plus = true
    @State private var files: [Upload] = []
    @FocusState private var focus: Bool
    let foot: (CGFloat) -> Void
    var body: some View {
      Transcript(lines: [
        ChatLine(id: "1", role: .me, text: "Was steht heute noch an?"),
        ChatLine(id: "2", role: .jeff, text: "Zwei Termine am Nachmittag und drei Mails, die auf dich warten."),
      ]) { EmptyView() }
      .chatFoot {
        PillStrip(input: PillInput())
        Composer(text: $text, place: place, placeholder: placeholder, focus: $focus, files: plus ? $files : nil, live: live ? {} : nil) {}
          .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { foot($0) }
      }
      .chatHead { ChatHeader(title: title) }
      .buzzChat()
    }
  }
  private static let wave = (0..<120).map { i in abs(sin(Double(i) * 0.7)) * abs(sin(Double(i) * 0.13)) * 0.9 + 0.06 }
  private let desk = Dictation.shared

  private func window(_ v: some View, dark: Bool = false, width: CGFloat? = nil) throws -> UIWindow {
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let w = UIWindow(windowScene: scene)
    if let width { w.frame = CGRect(x: 0, y: 0, width: width, height: 667) }
    w.overrideUserInterfaceStyle = dark ? .dark : .light
    w.rootViewController = UIHostingController(rootView: v.environment(Store()).environment(AppNav()).environment(GPTLive()))
    w.isHidden = false
    return w
  }

  func testTheRowKeepsItsHeight() async throws {
    for text in ["", "Eine Zeile", Array(repeating: "Schon viel geschrieben.", count: 9).joined(separator: " ")] {
      var height: CGFloat = 0
      let w = try window(Host(text: text, place: "h") { height = $0 })
      defer { w.isHidden = true }
      try await Task.sleep(for: .milliseconds(400))
      let was = height
      XCTAssertGreaterThan(was, 48)
      for p in [Take.Phase.recording, .writing] {
        let t = Take(id: UUID(), place: "h", at: .now, phase: p)
        desk.show(t, levels: Self.wave, began: .now)
        try await Task.sleep(for: .milliseconds(350))
        XCTAssertEqual(height, was, accuracy: 0.5, "\(p)")
        desk.discard(t.id)
      }
    }
  }

  func testShots() async throws {
    guard let dir = ProcessInfo.processInfo.environment["SHOTS"] else { throw XCTSkip("no SHOTS") }
    let long = "Schau dir bitte die offenen Punkte an und schreib mir eine kurze Zusammenfassung."
    let states: [(String, String, Take.Phase?, Dictation.Notice?)] = [
      ("ruhe-leer", "", nil, nil), ("ruhe-text", long, nil, nil), ("aufnahme", "", .recording, nil), ("schreibt", "", .writing, nil),
      ("fehler", "", .failed("Jeff ist gerade nicht erreichbar."), nil), ("abgelehnt", "", nil, .denied), ("nichts", "", nil, .text("Nichts verstanden.")),
    ]
    func shot(_ name: String, _ host: Host, _ phase: Take.Phase?, _ notice: Dictation.Notice?, dark: Bool, width: CGFloat? = nil, big: Bool = false) async throws {
      let t = phase.map { Take(id: UUID(), place: host.place, at: .now, seconds: 42, phase: $0) }
      if let t { desk.show(t, levels: Self.wave, began: .now - 7) }
      if let notice { desk.show(notice, host.place) }
      let w = try window(host.dynamicTypeSize(big ? .accessibility3 : .large), dark: dark, width: width)
      try await Task.sleep(for: .milliseconds(700))
      let img = UIGraphicsImageRenderer(bounds: w.bounds).image { _ in w.drawHierarchy(in: w.bounds, afterScreenUpdates: true) }
      try img.pngData()!.write(to: URL(fileURLWithPath: "\(dir)/diktat-\(name).png"))
      w.isHidden = true
      if let t { desk.discard(t.id) }
      desk.dismissNotice()
    }
    for dark in [false, true] {
      let m = dark ? "dunkel" : "hell"
      for s in states { try await shot("\(s.0)-\(m)", Host(text: s.1, place: UUID().uuidString) { _ in }, s.2, s.3, dark: dark) }
      try await shot("buzz-\(m)", Host(text: "", place: UUID().uuidString, placeholder: "Nachricht in #allgemein", live: false, title: "allgemein", plus: false) { _ in }, nil, nil, dark: dark)
      try await shot("buzz-aufnahme-\(m)", Host(text: "", place: UUID().uuidString, placeholder: "Nachricht in #allgemein", live: false, title: "allgemein", plus: false) { _ in }, .recording, nil, dark: dark)
      try await shot("t3-\(m)", Host(text: "", place: UUID().uuidString, placeholder: "Nachricht an T3", live: false, title: "Kalender beschleunigen", plus: false) { _ in }, nil, nil, dark: dark)
      try await shot("t3-text-\(m)", Host(text: long, place: UUID().uuidString, placeholder: "Nachricht an T3", live: false, title: "Kalender beschleunigen", plus: false) { _ in }, nil, nil, dark: dark)
    }
    // The narrowest iPhone (375 pt) and with zoomed display (320 pt); the biggest type.
    for wd in [375, 320] as [CGFloat] {
      for s in states.prefix(5) { try await shot("schmal\(Int(wd))-\(s.0)", Host(text: s.1, place: UUID().uuidString) { _ in }, s.2, s.3, dark: false, width: wd) }
    }
    for s in states.prefix(6) { try await shot("gross-\(s.0)", Host(text: s.1, place: UUID().uuidString) { _ in }, s.2, s.3, dark: false, big: true) }
  }
}
