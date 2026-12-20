// Quick actions on selected text in any app: Jeff rewrites, shortens, translates, summarizes or corrects it. The
// text goes to Jeff as a new Hermes session (the server's start route, no AI provider of our own); the answer comes
// back between <text> and </text> and replaces the selection only after Alex takes it.
import AppKit
import ApplicationServices
import Carbon.HIToolbox

enum TextAction: Equatable, Hashable, Sendable {
  case rewrite, formal, shorter, toEnglish, toGerman, summarize, grammar
  /// What Alex typed himself ("klingt freundlicher", "als Stichpunkte").
  case custom(String)

  static let all: [TextAction] = [.rewrite, .formal, .shorter, .toEnglish, .toGerman, .summarize, .grammar]

  var title: String {
    switch self {
    case .rewrite: "Umschreiben"
    case .formal: "Förmlicher"
    case .shorter: "Kürzer"
    case .toEnglish: "Übersetzen ins Englische"
    case .toGerman: "Übersetzen ins Deutsche"
    case .summarize: "Zusammenfassen"
    case .grammar: "Grammatik korrigieren"
    case .custom(let t): "„\(t)“"
    }
  }

  var keywords: [String] {
    switch self {
    case .rewrite: ["Klarer", "Rewrite", "Neu formulieren"]
    case .formal: ["Höflicher", "Formal", "Sie"]
    case .shorter: ["Kürzen", "Shorter", "Knapper"]
    case .toEnglish: ["Englisch", "English", "Translate", "EN"]
    case .toGerman: ["Deutsch", "German", "Translate", "DE"]
    case .summarize: ["Zusammenfassung", "Summary", "TLDR"]
    case .grammar: ["Rechtschreibung", "Fehler", "Grammar", "Korrektur"]
    case .custom: []
    }
  }

  var symbol: String {
    switch self {
    case .rewrite: "arrow.triangle.2.circlepath"
    case .formal: "person.crop.square"
    case .shorter: "arrow.down.right.and.arrow.up.left"
    case .toEnglish, .toGerman: "character.book.closed"
    case .summarize: "text.alignleft"
    case .grammar: "checkmark.seal"
    case .custom: "text.cursor"
    }
  }

  var instruction: String {
    switch self {
    case .rewrite: "Formuliere ihn klarer und flüssiger, gleiche Bedeutung, gleicher Ton, gleiche Sprache."
    case .formal: "Formuliere ihn förmlicher und höflicher, gleiche Sprache."
    case .shorter: "Kürze ihn deutlich, ohne Inhalt zu verlieren, gleiche Sprache."
    case .toEnglish: "Übersetze ihn ins Englische, natürlich und im gleichen Ton."
    case .toGerman: "Übersetze ihn ins Deutsche, natürlich und im gleichen Ton."
    case .summarize: "Fasse ihn in wenigen Sätzen zusammen, in seiner Sprache."
    case .grammar: "Korrigiere nur Rechtschreibung, Grammatik und Zeichensetzung, sonst nichts."
    case .custom(let t): "\(t)"
    }
  }

  /// The session's first message.
  func prompt(_ text: String) -> String {
    """
    Bearbeite den Text zwischen <original> und </original>. \(instruction)
    Antworte nur mit dem fertigen Text zwischen <text> und </text>, ohne Erklärung davor oder danach. Behalte Absätze, \
    Listen und Anrede bei. Sende, poste oder ändere nichts außerhalb dieses Gesprächs.

    <original>
    \(text)
    </original>
    """
  }

  /// The actions matching what is typed, Alex's own instruction last.
  static func matching(_ q: String) -> [TextAction] {
    let t = q.trimmingCharacters(in: .whitespaces)
    guard !t.isEmpty else { return all }
    let found = all.filter { a in ([a.title] + a.keywords).contains { Match.score($0, t) > 0 } }
    return found + [.custom(t)]
  }

  /// The new text from Jeff's answer: between <text> and </text>; while it streams, what came after <text> so far;
  /// without the tags, the answer itself.
  static func extract(_ answer: String) -> String {
    if let open = answer.range(of: "<text>") {
      let rest = answer[open.upperBound...]
      let body = rest.range(of: "</text>").map { rest[..<$0.lowerBound] } ?? rest
      return body.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    return answer.trimmingCharacters(in: .whitespacesAndNewlines)
  }
}

/// The text Jeff is working on, and his session.
struct TextJob: Equatable, Sendable {
  var action: TextAction
  var original: String
}

/// Reading the selection of the app in front and putting text back in its place. Needs Accessibility.
@MainActor
enum Selection {
  /// The focused element's selected text (AX); else a borrowed ⌘C with the clipboard put back afterwards.
  static func read(monitor: ClipboardMonitor?) async -> String? {
    guard Access.trusted else { return nil }
    let sys = AXUIElementCreateSystemWide()
    var focused: CFTypeRef?
    if AXUIElementCopyAttributeValue(sys, kAXFocusedUIElementAttribute as CFString, &focused) == .success, let el = focused,
       CFGetTypeID(el) == AXUIElementGetTypeID() {
      var sel: CFTypeRef?
      if AXUIElementCopyAttributeValue(el as! AXUIElement, kAXSelectedTextAttribute as CFString, &sel) == .success,
         let s = sel as? String, !s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return s }
    }
    // Apps without AX text (browsers, Electron): copy, read, and put the clipboard back as it was.
    let pb = NSPasteboard.general
    let saved = Clip.snapshot(pb)
    let before = pb.changeCount
    monitor?.paused = true
    defer { monitor?.resume() }
    keystroke(kVK_ANSI_C)
    for _ in 0..<12 {
      try? await Task.sleep(for: .milliseconds(40))
      if pb.changeCount != before { break }
    }
    let text = pb.changeCount != before ? pb.string(forType: .string) : nil
    Clip.restore(saved, to: pb)
    return text?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false ? text : nil
  }

  /// Puts `text` where the selection is in `app` (paste), then gives the clipboard back what it held.
  static func replace(with text: String, in app: NSRunningApplication?, monitor: ClipboardMonitor?) async -> Bool {
    guard Access.trusted else { return false }
    let pb = NSPasteboard.general
    let saved = Clip.snapshot(pb)
    monitor?.paused = true
    pb.clearContents()
    pb.setString(text, forType: .string)
    pb.setData(Data(), forType: ClipboardCapture.internalType)
    _ = await Paster.paste(into: app)
    try? await Task.sleep(for: .milliseconds(700))
    Clip.restore(saved, to: pb)
    monitor?.resume()
    return true
  }

  static func keystroke(_ key: Int) {
    let src = CGEventSource(stateID: .combinedSessionState)
    for down in [true, false] {
      let e = CGEvent(keyboardEventSource: src, virtualKey: CGKeyCode(key), keyDown: down)
      e?.flags = .maskCommand
      e?.post(tap: .cghidEventTap)
    }
  }
}

/// The whole pasteboard as it was (every item, every type), to put back after borrowing it.
enum Clip {
  typealias Snapshot = [[NSPasteboard.PasteboardType: Data]]

  static func snapshot(_ pb: NSPasteboard) -> Snapshot {
    (pb.pasteboardItems ?? []).map { item in
      var d: [NSPasteboard.PasteboardType: Data] = [:]
      for t in item.types { if let v = item.data(forType: t) { d[t] = v } }
      return d
    }
  }

  static func restore(_ s: Snapshot, to pb: NSPasteboard) {
    pb.clearContents()
    guard !s.isEmpty else { return }
    let items = s.map { d -> NSPasteboardItem in
      let it = NSPasteboardItem()
      for (t, v) in d { it.setData(v, forType: t) }
      return it
    }
    pb.writeObjects(items)
  }
}
