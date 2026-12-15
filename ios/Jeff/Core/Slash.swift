// Slash commands in a Hermes session's composer, as on the web (web/src/lib/slash.ts): `/` at the start opens a
// menu of Hermes' commands (GET /api/hermes/commands, from the gateway's commands.catalog); the server runs what
// is sent (POST /api/sessions/:id/send): a pure command answers a note in the transcript, a skill or /goal starts
// a turn, an unknown command is a note and nothing goes to the model.
import Foundation

struct SlashCommand: Decodable, Hashable, Sendable, Identifiable {
  let name: String
  let desc: String
  var skill: Bool? = nil
  var id: String { name }
}

enum Slash {
  /// `/name …` at the very start; `/usr/local` and `bitte /x` are prose.
  static func isCommand(_ text: String) -> Bool {
    text.range(of: #"^/[^\s/]+(\s|$)"#, options: .regularExpression) != nil
  }

  /// The query while the menu is open: the field holds `/word` (no space yet).
  static func query(_ text: String) -> String? {
    text.range(of: #"^/[^\s/]*$"#, options: .regularExpression) != nil ? String(text.dropFirst()) : nil
  }

  /// Name prefix first, then a word in the name, then the name, then the description (web: filterCommands).
  static func filter(_ list: [SlashCommand], _ query: String, limit: Int = 50) -> [SlashCommand] {
    let q = query.lowercased().trimmingCharacters(in: .whitespaces)
    if q.isEmpty { return Array(list.prefix(limit)) }
    func rank(_ c: SlashCommand) -> Int {
      if c.name.hasPrefix(q) { return 0 }
      if c.name.split(whereSeparator: { $0 == "-" || $0 == "_" }).contains(where: { $0.hasPrefix(q) }) { return 1 }
      if c.name.contains(q) { return 2 }
      if c.desc.lowercased().contains(q) { return 3 }
      return 9
    }
    struct Hit { let i: Int; let c: SlashCommand; let r: Int }
    var hits: [Hit] = []
    for (i, c) in list.enumerated() {
      let r = rank(c)
      if r < 9 { hits.append(Hit(i: i, c: c, r: r)) }
    }
    hits.sort { a, b in a.r != b.r ? a.r < b.r : a.i < b.i }
    return hits.prefix(limit).map { $0.c }
  }
}

extension Store {
  /// Hermes' commands for a profile, loaded once per launch (and again after a failure).
  func loadCommands(_ profile: String = "default") async {
    if commands[profile] != nil { return }
    struct R: Decodable { let commands: [SlashCommand] }
    if let r = try? await API.get("/api/hermes/commands?profile=\(API.q(profile))", as: R.self) { commands[profile] = r.commands }
  }
}
