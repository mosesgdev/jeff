// A T3 Code session's transcript, live: GET /api/sessions/:id/t3/events (SSE) sends a snapshot, then
// items as they change (web/src/lib/t3.ts is the Mac's twin). Questions and approvals are answered
// through /respond and /approve.
import Foundation
import Observation

struct T3Prompt: Decodable, Hashable, Sendable {
  struct Option: Decodable, Hashable, Sendable { let label: String; let description: String? }
  /// T3's id for the question ("0", "1", …): since T3 0.0.45 answers are keyed by it. Older agents send none.
  var id: String? = nil
  let question: String
  let header: String?
  let options: [Option]
  let multi: Bool?
  /// The key T3 wants for this question's answer: its id, else its text.
  var key: String { id ?? question }
}

/// T3's refusals in Jeff's words (web/src/lib/t3answer.ts is the twin).
func t3ErrorText(_ m: String) -> String {
  m.range(of: "answer each question", options: .caseInsensitive) != nil ? "Bitte jede Frage beantworten" : m
}

struct T3Item: Decodable, Identifiable, Hashable, Sendable {
  let id: String
  let kind: String
  let at: Double?
  // user / assistant / thinking / notice
  let text: String?
  let streaming: Bool?
  let level: String?
  // tool / subagent
  let name: String?
  let input: String?
  let output: String?
  let status: String?
  let title: String?
  let result: String?
  // approval / question
  let request: String?
  let prompt: String?
  let reason: String?
  let questions: [String]?
  let prompts: [T3Prompt]?
  let answers: [String: String]?

  var running: Bool { status == "running" }
  var failed: Bool { status == "failed" }
  var pending: Bool { status == "pending" }
  /// T3's own question tool is the question card, not a step.
  var isQuestionTool: Bool { kind == "tool" && ["askuserquestion", "request_user_input"].contains((name ?? "").lowercased()) }
}

struct T3SessionInfo: Decodable, Sendable {
  struct Project: Decodable, Sendable { let name: String }
  let state: String?
  let branch: String?
  let model: String?
  let project: Project?
  let host: String?
}

/// The transcript as the phone shows it: turns of Alex's words, Jeff's text and the steps between.
enum T3Block: Identifiable, Hashable {
  case me(T3Item)
  case text(T3Item)
  case thinking(T3Item)
  case steps(String, [T3Item])
  case note(String, String, Bool)

  var id: String {
    switch self {
    case .me(let i), .text(let i), .thinking(let i): i.id
    case .steps(let id, _): id
    case .note(let id, _, _): id
    }
  }
}

@MainActor @Observable
final class T3Feed {
  let id: String
  private(set) var items: [T3Item] = []
  private(set) var info: T3SessionInfo?
  private(set) var loaded = false
  private(set) var error: String?
  private var task: Task<Void, Never>?

  init(id: String) { self.id = id }

  func start() {
    guard task == nil else { return }
    task = Task { [weak self] in await self?.run() }
  }

  func stop() { task?.cancel(); task = nil }

  private func run() async {
    var wait: UInt64 = 2
    while !Task.isCancelled {
      do {
        var r = URLRequest(url: API.url("/api/sessions/\(API.esc(id))/t3/events"))
        r.timeoutInterval = 3600
        r.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        let (bytes, res) = try await URLSession.shared.bytes(for: r)
        guard (res as? HTTPURLResponse)?.statusCode == 200 else { throw APIError(message: "t3") }
        wait = 2
        for try await line in bytes.lines {
          guard line.hasPrefix("data:") else { continue }
          apply(Data(line.dropFirst(5).utf8))
        }
      } catch {}
      if Task.isCancelled { break }
      loaded = true
      if items.isEmpty { error = "T3 auf dem MacBook ist gerade nicht erreichbar." }
      try? await Task.sleep(nanoseconds: wait * 1_000_000_000)
      wait = min(wait * 2, 30)
    }
  }

  private struct Event: Decodable {
    let type: String
    let items: [T3Item]?
    let item: T3Item?
    let session: T3SessionInfo?
  }

  private func apply(_ data: Data) {
    guard let e = try? JSONDecoder().decode(Event.self, from: data) else { return }
    switch e.type {
    case "snapshot":
      items = e.items ?? []
      info = e.session
      loaded = true
      error = nil
    case "session":
      if let s = e.session { info = s }
    case "item":
      guard let it = e.item else { return }
      if let i = items.firstIndex(where: { $0.id == it.id }) { items[i] = it } else { items.append(it) }
    default: break
    }
  }

  var approval: T3Item? { items.last { $0.kind == "approval" && $0.pending } }
  var question: T3Item? { items.last { $0.kind == "question" && $0.pending } }
  var runningTool: T3Item? { items.last { $0.kind == "tool" && $0.running && !$0.isQuestionTool } }
  /// Alex's messages as T3 has them.
  var userLines: [ChatLine] { items.filter { $0.kind == "user" }.map { ChatLine(id: $0.id, role: .me, text: $0.text ?? "", at: $0.at) } }
  var working: Bool { info?.state == "running" }

  /// Consecutive steps and thoughts fold into one group, so a long run reads as a few lines.
  var blocks: [T3Block] {
    var out: [T3Block] = []
    var steps: [T3Item] = []
    func flush() {
      if !steps.isEmpty { out.append(.steps("steps:\(steps[0].id)", steps)); steps = [] }
    }
    for it in items {
      switch it.kind {
      case "user": flush(); out.append(.me(it))
      case "assistant": flush(); if !(it.text ?? "").isEmpty { out.append(.text(it)) }
      case "thinking": steps.append(it)
      case "tool": if !it.isQuestionTool { steps.append(it) }
      case "subagent": steps.append(it)
      case "notice": flush(); out.append(.note(it.id, it.text ?? "", it.level == "error"))
      case "question":
        if it.status == "closed", let a = it.answers {
          flush()
          for (q, ans) in a.sorted(by: { $0.key < $1.key }) { out.append(.note("\(it.id):\(q)", "Entschieden: \(ans) · \(q)", false)) }
        }
      case "approval":
        if !it.pending {
          flush()
          let word = it.status == "allowed" ? "Erlaubt" : it.status == "denied" ? "Abgelehnt" : "Freigabe beendet"
          out.append(.note(it.id, "\(word): \(oneLine(it.prompt))", false))
        }
      default: break
      }
    }
    flush()
    return out
  }

  func approve(_ allow: Bool) async throws {
    guard let a = approval, let req = a.request else { return }
    try await API.post("/api/sessions/\(API.esc(id))/approve", ["request": req, "decision": allow ? "allow" : "deny"])
  }

  func respond(_ answers: [String: String]) async throws {
    guard let q = question, let req = q.request else { return }
    do {
      try await API.post("/api/sessions/\(API.esc(id))/respond", ["request": req, "answers": answers])
    } catch {
      throw T3AnswerError(message: t3ErrorText(error.localizedDescription))
    }
  }
}

struct T3AnswerError: LocalizedError { let message: String; var errorDescription: String? { message } }

func oneLine(_ s: String?, _ max: Int = 140) -> String {
  String((s ?? "").split(whereSeparator: \.isWhitespace).joined(separator: " ").prefix(max))
}
