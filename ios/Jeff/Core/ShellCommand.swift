// Play on shell code blocks, like the web (web/src/lib/shellcmd.ts, same rules and the same test cases in
// JeffTests/ShellCommandTests.swift): which blocks get "Ausführen", and what goes down the terminal.
// TermScreen turns the terminal's bytes into plain lines for the run sheet (Views/TermSheet.swift).
import Foundation

enum ShellCommand {
  static let shell: Set<String> = ["sh", "bash", "zsh", "shell", "console", "shell-session", "shellsession"]
  private static let transcript: Set<String> = ["console", "shell-session", "shellsession"]

  /// First words that make a lone line without a language a command (not a sentence or a value). Keep in step with shellcmd.ts.
  static let cmd =
    #"^(?:\.{1,2}/|~/|/(?:usr|opt|bin)/|scripts/|(?:git|gh|cd|ls|ll|pwd|echo|cat|less|head|tail|grep|rg|find|fd|sed|awk|jq|curl|wget|ssh|scp|rsync|open|pnpm|npm|npx|yarn|bun|bunx|node|deno|tsx|python3?|pip3?|uv|uvx|brew|make|cargo|go|swift|xcodebuild|xcrun|docker|kubectl|mkdir|rm|rmdir|mv|cp|ln|touch|chmod|chown|tar|zip|unzip|kill|pkill|killall|ps|top|lsof|du|df|which|export|source|sudo|launchctl|defaults|tailscale|vercel|supabase|multica|agent-op|op|zsh|bash|sh|env|code|vim|nvim|claude|codex|hermes|psql|sqlite3|tmux|diff|wc|sort|xargs|date|say|caffeinate|networksetup|scutil|dig|ping|nc|whoami|hostname|uname|clear)(?=\s|$))"#

  private static func prompted(_ l: String) -> Bool { l.range(of: #"^\s*\$ "#, options: .regularExpression) != nil }

  /// The command to run for a code block, or nil when it gets no Play button. `console` drops the leading `$ `.
  static func command(lang: String, text: String) -> String? {
    let l = lang.lowercased()
    var t = text
    while t.hasSuffix("\n") { t.removeLast() }
    if t.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return nil }
    if shell.contains(l) {
      if transcript.contains(l) {
        let lines = t.components(separatedBy: "\n")
        // A console transcript: only the prompted lines are commands (the rest is output).
        if lines.contains(where: prompted) {
          return lines.filter(prompted).map { $0.replacingOccurrences(of: #"^\s*\$ "#, with: "", options: .regularExpression) }.joined(separator: "\n")
        }
      }
      return t
    }
    if !l.isEmpty { return nil }
    var line = t.trimmingCharacters(in: .whitespacesAndNewlines)
    if line.hasPrefix("$ ") { line.removeFirst(2) }
    if t.contains("\n") || line.utf16.count > 400 || line.range(of: cmd, options: .regularExpression) == nil { return nil }
    return line
  }

  /// What goes down the terminal for a command: one bracketed paste for several lines (the shell takes them as
  /// one input when it asked for bracketed paste), then Enter.
  static func terminalInput(_ cmd: String, bracketed: Bool) -> String {
    let body = cmd.replacingOccurrences(of: "\r\n", with: "\r").replacingOccurrences(of: "\n", with: "\r")
    return (bracketed && cmd.contains("\n") ? "\u{1b}[200~\(body)\u{1b}[201~" : body) + "\r"
  }
}

/// A small terminal screen: enough of what a shell sends (CR, LF, backspace, tab, cursor moves, erase) to show
/// its output as plain lines. Colours and every other escape sequence are dropped, never shown as text.
struct TermScreen {
  private(set) var lines: [[Character]] = [[]]
  private var row = 0, col = 0
  /// The shell asked for bracketed paste (ESC [ ? 2004 h).
  private(set) var bracketed = false
  private var pending = Data()
  private var esc: [UInt8] = []
  private enum Mode { case text, esc, csi, osc, oscEsc, charset }
  private var mode = Mode.text
  static let maxLines = 2000

  var text: String {
    lines.map { String($0).replacingOccurrences(of: #"\s+$"#, with: "", options: .regularExpression) }
      .joined(separator: "\n").replacingOccurrences(of: #"\n+$"#, with: "", options: .regularExpression)
  }

  mutating func feed(_ data: Data) {
    pending.append(data)
    // Keep an incomplete UTF-8 sequence at the end for the next chunk.
    var cut = pending.count
    var back = 0
    while back < 3, cut - back - 1 >= 0 {
      let b = pending[pending.startIndex + cut - back - 1]
      if b & 0xC0 == 0x80 { back += 1; continue }
      let need = b >= 0xF0 ? 4 : b >= 0xE0 ? 3 : b >= 0xC0 ? 2 : 1
      if need > back + 1 { cut -= back + 1 }
      break
    }
    let chunk = pending.prefix(cut)
    pending = Data(pending.suffix(from: pending.startIndex + cut))
    for ch in String(decoding: chunk, as: UTF8.self) { put(ch) }
  }

  mutating func feed(_ s: String) { feed(Data(s.utf8)) }

  private mutating func put(_ ch: Character) {
    switch mode {
    case .esc:
      if ch == "[" { mode = .csi; esc = [] } else if ch == "]" { mode = .osc } else if "()*+".contains(ch) { mode = .charset } else { mode = .text }
      return
    case .charset: mode = .text; return
    case .osc:
      if ch == "\u{07}" { mode = .text } else if ch == "\u{1b}" { mode = .oscEsc }
      return
    case .oscEsc: mode = ch == "\\" ? .text : .osc; return
    case .csi:
      guard let a = ch.asciiValue else { mode = .text; return }
      if a >= 0x40 && a <= 0x7E { csi(ch, String(decoding: esc, as: UTF8.self)); mode = .text } else { esc.append(a) }
      return
    case .text: break
    }
    switch ch {
    case "\u{1b}": mode = .esc
    case "\r": col = 0
    case "\n", "\r\n": newline(); if ch == "\r\n" { col = 0 }
    case "\u{08}": col = max(0, col - 1)
    case "\t": col = (col / 8 + 1) * 8
    case "\u{07}": break
    default:
      if let a = ch.asciiValue, a < 0x20 || a == 0x7F { return }
      write(ch)
    }
  }

  private mutating func newline() {
    row += 1
    if row >= lines.count { lines.append([]) }
    if lines.count > Self.maxLines {
      let drop = lines.count - Self.maxLines
      lines.removeFirst(drop)
      row -= drop
    }
  }

  private mutating func write(_ ch: Character) {
    while lines[row].count < col { lines[row].append(" ") }
    if col < lines[row].count { lines[row][col] = ch } else { lines[row].append(ch) }
    col += 1
  }

  private mutating func csi(_ f: Character, _ p: String) {
    if p.hasPrefix("?") {
      if p == "?2004", f == "h" { bracketed = true }
      if p == "?2004", f == "l" { bracketed = false }
      return
    }
    let ns = p.split(separator: ";", omittingEmptySubsequences: false).map { Int($0) }
    let n = max(1, ns.first.flatMap { $0 } ?? 1)
    let n0 = ns.first.flatMap { $0 } ?? 0
    switch f {
    case "C": col += n
    case "D": col = max(0, col - n)
    case "G": col = n - 1
    case "A": row = max(0, row - n)
    case "B": for _ in 0..<n { newline() }
    case "H", "f":
      // Absolute positions are relative to the visible screen; here only "home + clear" (clear) matters.
      if ns.count < 2 || (ns.first.flatMap { $0 } ?? 1) <= 1 { col = max(0, (ns.count > 1 ? (ns[1] ?? 1) : 1) - 1) }
    case "K":
      let line = lines[row]
      if n0 == 0 { lines[row] = Array(line.prefix(col)) }
      else if n0 == 1 { lines[row] = Array(repeating: " ", count: min(col + 1, line.count)) + line.dropFirst(col + 1) }
      else { lines[row] = [] }
    case "J":
      if n0 == 2 || n0 == 3 { lines = [[]]; row = 0; col = 0 }
      else if n0 == 0 {
        lines[row] = Array(lines[row].prefix(col))
        if row + 1 < lines.count { lines.removeSubrange((row + 1)...) }
      }
    case "P":
      if col < lines[row].count { lines[row].removeSubrange(col..<min(lines[row].count, col + n)) }
    case "@":
      if col < lines[row].count { lines[row].insert(contentsOf: Array(repeating: " ", count: n), at: col) }
    case "X":
      for i in col..<min(lines[row].count, col + n) { lines[row][i] = " " }
    default: break
    }
    if row >= lines.count { row = lines.count - 1 }
  }
}
