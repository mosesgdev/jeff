// The status pill's rules and the folded line over a finished answer: the same cases as web/src/lib/statusPill.test.ts
// and turnSum.test.ts.
import XCTest
@testable import Jeff

@MainActor
final class StatusPillTests: XCTestCase {
  private let now: Double = {
    var c = DateComponents(); c.year = 2026; c.month = 12; c.day = 26; c.hour = 14
    return Calendar.current.date(from: c)!.timeIntervalSince1970 * 1000
  }()
  private func item(_ o: [String: Any]) -> T3Item { try! JSONDecoder().decode(T3Item.self, from: JSONSerialization.data(withJSONObject: ["id": UUID().uuidString].merging(o) { $1 })) }
  private func ses(_ id: String, _ state: String, _ extra: [String: Any] = [:]) -> Session {
    let j: [String: Any] = ["id": id, "harness": "hermes", "area": "jeff", "title": id, "state": state, "preview": "", "archived": false, "updatedAt": now, "stateAt": now - 1000, "parent": "p"]
    return try! JSONDecoder().decode(Session.self, from: JSONSerialization.data(withJSONObject: j.merging(extra) { $1 }))
  }
  private func sub(_ id: String = "a", session: String? = "a", since: Double? = 5, need: String? = nil) -> PillTask { PillTask(id: id, session: session, title: "Tests", since: since, need: need) }
  private func kinds(_ x: PillInput) -> [String] {
    StatusPill.states(x).map { s in
      switch s { case .limit: "limit"; case .need: "need"; case .work: "work"; case .wait: "wait"; case .background: "background"; case .queue: "queue"; case .branch: "branch" }
    }
  }
  private func word(_ x: PillInput) -> String { StatusPill.states(x)[0].word(now: now) }

  func testOnePillTheMostUrgentFirst() {
    XCTAssertEqual(kinds(PillInput()), [])
    var x = PillInput(turn: true, status: "Befehl · pnpm test", since: now - 9000, tasks: [sub(), sub("b", need: "Frage")],
                      background: [SessionWorker(id: "w", label: "batch.sh", startedAt: now - 60_000)], queue: [.init(id: "q", run: "r", text: "Danach")],
                      limit: .init(reset: nil, text: "Limit"), branch: .init(from: "main", to: "feature"))
    XCTAssertEqual(kinds(x), ["limit", "need", "work", "wait", "background", "queue", "branch"])
    x.limit = nil; XCTAssertEqual(kinds(x)[0], "need")
    x.tasks = []; XCTAssertEqual(kinds(x)[0], "work")
    x.turn = false; XCTAssertEqual(kinds(x)[0], "background")
    x.background = []; XCTAssertEqual(kinds(x)[0], "queue")
    x.queue = []; XCTAssertEqual(kinds(x)[0], "branch")
  }

  func testWorksOrWaits() {
    XCTAssertEqual(kinds(PillInput(turn: true, status: "Befehl · ls", tasks: [sub()])), ["work", "wait"])
    XCTAssertEqual(kinds(PillInput(turn: true, spoke: true, tasks: [sub()])), ["wait"])
    XCTAssertEqual(kinds(PillInput(turn: true, status: "mcp__t3-code__t3_thread_wait · x", tasks: [sub()])), ["wait"])
    XCTAssertEqual(kinds(PillInput(tasks: [sub()])), ["wait"])
    XCTAssertEqual(kinds(PillInput(turn: true, parked: true)), ["background"])
  }

  func testWords() {
    XCTAssertEqual(word(PillInput(tasks: [sub()])), "Wartet auf 1 Unter-Session")
    XCTAssertEqual(word(PillInput(tasks: [sub(), sub("b", session: nil)])), "Wartet auf 1 Unter-Session und 1 Subagent")
    XCTAssertEqual(word(PillInput(tasks: [sub(need: "Frage")])), "1 Unter-Session braucht dich")
    XCTAssertEqual(word(PillInput(tasks: [sub(need: "Frage"), sub("b", need: "Freigabe")])), "2 Unter-Sessions brauchen dich")
    XCTAssertEqual(word(PillInput(queue: [.init(id: "1", run: "1", text: "a")])), "1 Nachricht wartet")
    XCTAssertEqual(word(PillInput(turn: true)), "Denkt nach")
    XCTAssertEqual(word(PillInput(turn: true, status: "Befehl · pnpm test")), "Arbeite im Terminal")
    XCTAssertNil(StatusPill.states(PillInput(turn: true))[0].since, "an unknown start shows no time")
  }

  func testLimitOnlyFromRealData() {
    XCTAssertNil(StatusPill.limit(error: "Tool crashed", cls: "unknown", at: now, now: now))
    XCTAssertNil(StatusPill.limit(error: nil, at: now, now: now))
    let bare = StatusPill.limit(error: "You've hit your usage limit.", at: now, now: now)
    XCTAssertNotNil(bare); XCTAssertNil(bare?.reset)
    let known = StatusPill.limit(error: "Beide Konten am Limit. Reset 26.12. 17:30", at: now, now: now)!
    XCTAssertEqual(PillState.limit(known).word(now: now), "Limit erreicht · Reset 17:30")
    XCTAssertEqual(PillState.limit(known).word(now: now + 4 * 3_600_000), "Limit seit 17:30 zurückgesetzt")
    XCTAssertEqual(StatusPill.reset("5-hour limit reached, resets 3pm", at: now), now + 3_600_000)
    XCTAssertEqual(StatusPill.reset("usage limit, try again in 45 minutes", at: now), now + 45 * 60_000)
    XCTAssertEqual(StatusPill.reset("limit reached|1766336400", at: now), 1_766_336_400_000)
    XCTAssertNil(StatusPill.limit(error: "usage limit", at: now - 3 * 86_400_000, now: now))
  }

  func testBranchOnlyInTheSameFolder() {
    XCTAssertEqual(StatusPill.branch(noted: "t3/a", cwd: "/w/a", now: "main", in: "/w/a"), .init(from: "t3/a", to: "main"))
    XCTAssertNil(StatusPill.branch(noted: "t3/a", cwd: "/w/a", now: "main", in: "/w/b"))
    XCTAssertNil(StatusPill.branch(noted: "t3/a", cwd: "/w/a", now: "HEAD", in: "/w/a"))
    XCTAssertNil(StatusPill.branch(noted: "t3/a", cwd: "/w/a", now: "t3/a", in: "/w/a"))
  }

  func testUnterSessions() {
    let t = StatusPill.tasks([ses("läuft", "running"), ses("alt", "running", ["stateAt": now - 9000]), ses("wartet", "waiting"), ses("btw", "running", ["side": true]), ses("fertig", "done")], now: now)
    XCTAssertEqual(t.map(\.id), ["alt", "läuft", "wartet"])
    XCTAssertEqual(t.map { $0.need != nil }, [false, false, true])
  }

  func testT3Items() {
    let user = item(["kind": "user", "at": 1000, "text": "Los"])
    func tool(_ n: String, _ s: String) -> T3Item { item(["kind": "tool", "at": 2000, "name": n, "input": "pnpm\n test", "status": s]) }
    let said = item(["kind": "assistant", "at": 3000, "text": "Ich warte.", "streaming": false])
    let run = StatusPill.t3([user, tool("Befehl", "running")], running: true)
    XCTAssertEqual(run.status, "Befehl · pnpm test"); XCTAssertEqual(run.since, 1000)
    XCTAssertNil(StatusPill.t3([tool("Befehl", "running")], running: true).since)
    XCTAssertTrue(StatusPill.t3([user, tool("mcp__t3-code__t3_background_wait", "done"), said], running: true).parked)
    XCTAssertFalse(StatusPill.t3([user, tool("Befehl", "done"), said], running: true).parked)
    let q = StatusPill.t3([user, item(["kind": "queued", "run": "r1", "text": "Danach", "position": 1, "status": "queued", "at": 1]), item(["kind": "queued", "run": "r0", "text": "weg", "position": 0, "status": "gone", "at": 1])], running: false)
    XCTAssertEqual(q.queue.map(\.run), ["r1"]); XCTAssertFalse(q.turn)
  }

  // ---- the folded line ---------------------------------------------------------------------------

  func testSummary() {
    XCTAssertEqual(TurnSum.summary(took: 160, updates: 5), "2:40 gearbeitet · 5 Zwischenstände")
    XCTAssertEqual(TurnSum.summary(took: 40, updates: 1), "40 s gearbeitet · 1 Zwischenstand")
    XCTAssertEqual(TurnSum.summary(took: 160, updates: 0), "2:40 gearbeitet")
    XCTAssertEqual(TurnSum.summary(took: nil, updates: 0), "Gearbeitet")
    XCTAssertEqual(TurnSum.summary(took: 99, updates: 12, cut: true), "Gearbeitet · letzte 12 Zwischenstände")
    XCTAssertEqual([0.4, 59.6, 3599.7, 7100, 3900].map(TurnSum.workDur), ["1 s", "1:00", "1 h 00 min", "1 h 58 min", "1 h 05 min"])
  }

  func testSplit() {
    func a(_ t: String) -> T3Item { item(["kind": "assistant", "text": t]) }
    let tool = item(["kind": "tool", "name": "Befehl", "status": "done"]), bad = item(["kind": "tool", "name": "Befehl", "status": "failed"])
    let s = TurnSum.split([a("Ich sehe nach."), tool, a("Gefunden."), bad, a("Fertig.")])
    XCTAssertEqual(s.updates.map(\.text), ["Ich sehe nach.", "Gefunden."]); XCTAssertEqual(s.answer.map(\.text), ["Fertig."]); XCTAssertTrue(s.failed)
    let q = TurnSum.split([a("Ich sehe nach."), tool, a("Welcher Weg?"), tool])
    XCTAssertEqual(q.updates.map(\.text), ["Ich sehe nach."]); XCTAssertEqual(q.answer.map(\.text), ["Welcher Weg?"])
    XCTAssertTrue(TurnSum.split([a("Nur eine Antwort.")]).way.isEmpty)
    XCTAssertEqual(TurnSum.stepsLabel([tool, bad, item(["kind": "thinking", "text": "x"])]), "2 Tools · nachgedacht")
  }

  func testFirstSentence() {
    XCTAssertEqual(TurnSum.firstSentence("**Gefunden:** Der Fehler liegt in `Turn.tsx`. Ich behebe ihn."), "Gefunden: Der Fehler liegt in Turn.tsx.")
    XCTAssertEqual(TurnSum.firstSentence("Am 26. Dezember geht es z. B. Punkt für Punkt weiter. Danach Schluss."), "Am 26. Dezember geht es z. B. Punkt für Punkt weiter.")
    XCTAssertEqual(TurnSum.firstSentence("## Stand\n\nAlles grün."), "Stand")
    XCTAssertEqual(TurnSum.firstSentence("```\ncode\n```\nDanach."), "Danach.")
  }

  func testT3TurnTimes() {
    let u = item(["kind": "user", "at": 10_000, "text": "Los"])
    func a(_ at: Double) -> T3Item { item(["kind": "assistant", "at": at, "text": "Stand"]) }
    func c(_ at: Double) -> T3Item { item(["kind": "tool", "at": at, "name": "Befehl", "status": "done"]) }
    func run(_ i: [T3Item]) -> AgentRun? { TurnSum.rows(i).compactMap { if case .run(let r) = $0 { r } else { nil } }.first }
    XCTAssertEqual(run([u, a(20_000), c(30_000), a(50_000)])?.took, 40)
    let cut = run([a(20_000), c(30_000), a(50_000)])
    XCTAssertNil(cut?.took); XCTAssertEqual(cut?.cut, true)
    XCTAssertEqual(run([u, a(20_000), c(3_620_000), a(3_630_000)])?.took, 20, "the hour it waited is no work")
  }
}
