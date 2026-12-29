// What stands in the field of the start page and where it goes (DESIGN.md §12 "Startseite"): words, files, the chosen
// Bereich, the ghost. One per window, so the start page, a Bereich's page and both iPad layouts show the same draft.
import Foundation
import Observation

@MainActor @Observable final class StartDraft {
  /// Where the next session goes. `auto`: Jeff sorts it after the first message (server/projects/triage.ts).
  enum Place: Hashable, Sendable { case auto, loose, area(String, String?) }

  var text = ""
  var files: [Upload] = []
  /// Alex's own pick; the page he is on sets it (AppNav), so a Bereich's page writes into that Bereich.
  var place: Place = .auto
  /// The next one is a Wegwerf-Chat (Views/Ghost.swift): in no Bereich, never sorted.
  var ghost = false
  /// Sent, its session not made yet: Alex's message, shown at once.
  private(set) var pending: ChatLine?
  var error: String?
  /// Counts up: the field takes the keyboard.
  private(set) var wants = 0
  func want() { wants += 1 }

  /// The composer's place (dictation, the iPad's kept drafts).
  static let key = "start"
  var isEmpty: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && files.isEmpty }

  /// The pick, or `auto` where the config lost its Bereich.
  func at(_ store: Store) -> Place { if case .area(let a, _) = place, store.config != nil, store.area(a) == nil { .auto } else { place } }

  /// Where a voice chat from here starts.
  func target(_ store: Store) -> NewTarget {
    if !ghost, case .area(let a, let p) = at(store) { return NewTarget(area: a, project: p) }
    return NewTarget(area: nil, project: nil)
  }

  /// The start's body.
  static func body(_ text: String, _ files: [Upload], place: Place, ghost: Bool, projects: Bool) -> [String: any Sendable] {
    var b: [String: any Sendable] = ["area": NSNull(), "prompt": text, "files": files.map(\.json), "voice": Spoken.most(of: text)]
    if ghost { b["ghost"] = true; return b }
    switch place {
    case .auto: b["project"] = NewSessionComposer.auto
    case .loose: break
    case .area(let a, let p):
      b["area"] = a
      if let p { b["project"] = p } else if projects { b["project"] = NewSessionComposer.auto }
    }
    return b
  }

  /// Starts the session; nil when it did not work (the words and files are back in the field then).
  func send(_ store: Store) async -> Session? {
    let t = text.trimmingCharacters(in: .whitespacesAndNewlines), f = files
    guard !t.isEmpty || !f.isEmpty, pending == nil else { return nil }
    let place = at(store), ghost = ghost
    var open = false
    if case .area(let a, _) = place { open = store.projects[a]?.projects.contains { $0.closed == nil } ?? false }
    var body = Self.body(t, f, place: place, ghost: ghost, projects: open)
    body["title"] = Chat.title(t, f)
    let line = ChatLine.pending(t, f), at = Date().timeIntervalSince1970 * 1000
    text = ""; files = []; error = nil; pending = line
    ChatKeep.shared.draft(Self.key, "", [])
    defer { pending = nil }
    do {
      let s = try JSONDecoder().decode(Session.self, from: try await API.post("/api/sessions/start", body))
      if !(f.isEmpty && Slash.isCommand(t)) { store.started(s.id, line, at: at) }
      store.upsert(s)
      Dictation.shared.move(from: Self.key, to: s.id)
      self.ghost = false
      return s
    } catch {
      // What he typed meanwhile stays behind it.
      text = [t, text].filter { !$0.isEmpty }.joined(separator: "\n\n"); files = f + files
      self.error = error.localizedDescription
      return nil
    }
  }

  /// The words go along into another conversation (the open Wegwerf-Chat).
  func hand(to id: String) {
    if !isEmpty { GhostCarry.held = (id, text, files) }
    text = ""; files = []; ghost = false
    ChatKeep.shared.draft(Self.key, "", [])
  }
}
