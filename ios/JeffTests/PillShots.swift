// Pictures of the pill and the folded turns with made-up data (only with TEST_RUNNER_SHOTS set): nothing live is touched.
import SwiftUI
import XCTest
@testable import Jeff

@MainActor
final class PillShots: XCTestCase {
  private func item(_ o: [String: Any]) -> T3Item { try! JSONDecoder().decode(T3Item.self, from: JSONSerialization.data(withJSONObject: ["id": UUID().uuidString].merging(o) { $1 })) }

  func testShots() async throws {
    guard let dir = ProcessInfo.processInfo.environment["SHOTS"] else { throw XCTSkip("no SHOTS") }
    let now = HomeStatus.now()
    let run = AgentRun(id: "r", items: [
      item(["kind": "assistant", "text": "Ich messe zuerst, wo die Zeit bleibt. Danach sehe ich mir die Abfrage an.", "at": now - 900_000]),
      item(["kind": "tool", "name": "Befehl", "input": "pnpm test kalender", "status": "failed", "at": now - 800_000]),
      item(["kind": "assistant", "text": "**Gefunden:** Jede Taste lädt alle Termine neu.", "at": now - 700_000]),
      item(["kind": "tool", "name": "Datei", "input": "web/src/lib/calLogic.ts", "status": "done", "at": now - 600_000]),
      item(["kind": "assistant", "text": "Die Suche antwortet jetzt sofort. Sie lädt die Termine einmal.", "at": now - 500_000]),
    ], took: 160)
    let work = PillInput(turn: true, status: "Befehl · pnpm test woche", since: now - 72_000, tasks: [PillTask(id: "a", session: "a", title: "Tests schreiben", since: now - 420_000), PillTask(id: "b", session: "b", title: "Prüft die Beträge", since: now - 50_000, need: "Frage")], queue: [.init(id: "q", run: "r", text: "Danach bitte ausliefern")])
    let inputs = [work, PillInput(turn: true, status: "Befehl · pnpm test", since: now - 72_000), PillInput(tasks: [work.tasks[0]]), PillInput(limit: .init(reset: now + 3_600_000, text: "Limit")), PillInput()]
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    for dark in [false, true] {
      let w = UIWindow(windowScene: scene)
      w.overrideUserInterfaceStyle = dark ? .dark : .light
      w.rootViewController = UIHostingController(rootView: ZStack(alignment: .top) {
        T.ground.ignoresSafeArea()
        VStack(alignment: .leading, spacing: 16) {
          AgentCard(who: "T3", named: false) { AgentRunView(run: run) }
          AgentCard(who: "T3", named: false) { AgentRunView(run: run, startOpen: true) }
          ForEach(Array(inputs.enumerated()), id: \.offset) { _, i in PillStrip(input: i, openSession: { _ in }, unqueue: { _ in }).border(.gray.opacity(0.2)) }
          StatusDetails(states: StatusPill.states(work), openSession: { _ in }, unqueue: { _ in }, branchSeen: {}, close: {}).background(T.surface)
        }.padding(.horizontal, 12).fixedSize(horizontal: false, vertical: true)
      }.environment(Store()))
      w.isHidden = false
      try await Task.sleep(for: .milliseconds(1200))
      let img = UIGraphicsImageRenderer(bounds: w.bounds).image { _ in w.drawHierarchy(in: w.bounds, afterScreenUpdates: true) }
      try img.pngData()!.write(to: URL(fileURLWithPath: "\(dir)/ios-pille-\(dark ? "dunkel" : "hell").png"))
      w.isHidden = true
    }
  }
}
