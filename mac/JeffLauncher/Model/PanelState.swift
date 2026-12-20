// What the panel shows and what a key does there. Pure, so the Escape ladder, Tab → "Jeff fragen" and the
// selection are tested without a window (PanelStateTests). The web Spotlight's rules (web/src/lib/spotlight.ts),
// with Tinycast's screen stack: a screen opened from the launcher goes back to it, one summoned by its own
// shortcut closes. Rules: DESIGN.md "Mac-Launcher".
import Foundation

enum Screen: Equatable, Sendable {
  /// Braucht dich + Zuletzt, or the matches for what is typed.
  case launcher
  /// Jeff's answer to what was asked with ⇥; the field asks follow-ups.
  case answer
  /// The field answers this waiting session (from a Braucht-dich row).
  case reply(String)
  /// Running apps and their windows.
  case switcher
  /// The clipboard history with a preview.
  case clipboard
  /// What Jeff should do with the selected text (Umschreiben, Kürzer, …).
  case actions
  /// Jeff's new text as a preview: ↵ takes it (replaces the selection), Esc drops it; typing asks for a change.
  case actionResult
  /// A colour picked from the screen, in Hex, RGB and HSL.
  case color
}

struct PanelState: Equatable, Sendable {
  var stack: [Screen] = [.launcher]
  var query = ""
  var sel = 0
  /// The session asked from the panel (answer screen).
  var session: String?
  var screen: Screen { stack.last ?? .launcher }

  static func root(_ s: Screen) -> PanelState { PanelState(stack: [s]) }

  /// Reopened within this time, the panel shows what it showed; later it starts fresh (web: KEEP_MS).
  static let keepSeconds: Double = 60

  func reopened(hiddenAt: Date?, now: Date = .now) -> PanelState {
    guard let hiddenAt, now.timeIntervalSince(hiddenAt) <= Self.keepSeconds else { return PanelState() }
    return self
  }
}

/// A key the panel handles itself; everything else goes to the text field.
enum PanelKey: Equatable, Sendable {
  case escape, up, down, enter, tab, shiftTab
  /// ⌘↵: the second action (clipboard: copy instead of paste; a row: open in Jeff).
  case cmdEnter
  /// ⌘J: hand the session to Jeff's main window.
  case cmdJ
  /// ⌘1…⌘9: a Braucht-dich row's quick answers.
  case cmdNumber(Int)
  /// ⌘R: answer the selected waiting session in the field.
  case cmdR
  /// ⌘P: pin / unpin a clipboard entry.
  case cmdP
  /// ⌘⌫: delete a clipboard entry.
  case cmdDelete
  /// ⌘K or ⌘,: settings.
  case cmdComma
}

enum Effect: Equatable, Sendable {
  case none
  case close
  /// Ask Jeff: a new Hermes session (the answer streams in the panel).
  case ask(String)
  /// A follow-up in the asked session.
  case follow(session: String, text: String)
  /// Run row `index` (open, launch, switch, paste).
  case activate(index: Int)
  /// The row's second action (⌘↵).
  case alternate(index: Int)
  /// Open in Jeff's main window: the asked session, else the selected row.
  case handoff(session: String?, index: Int?)
  /// Quick answer `option` (0-based) on the Braucht-dich row `index`.
  case quick(index: Int, option: Int)
  /// Send the field's text as the answer to a waiting session.
  case reply(session: String, text: String)
  /// Take Jeff's new text: it replaces the selection in the app in front.
  case accept
  /// ⌘R on a waiting row: the field becomes the answer to it (screen .reply).
  case startReply(index: Int)
  case pin(index: Int)
  case delete(index: Int)
  case settings
}

struct Step: Equatable, Sendable {
  var state: PanelState
  var effect: Effect = .none
}

enum PanelLogic {
  /// The Escape ladder: clear what is typed, then one screen back, at the bottom close.
  enum EscapeStep: Equatable, Sendable { case clearQuery, back, close }

  static func escape(_ st: PanelState) -> EscapeStep {
    if !st.query.isEmpty { return .clearQuery }
    if st.stack.count > 1 { return .back }
    return .close
  }

  /// Tab asks Jeff (and the hint shows) only with text typed, in the launcher and the answer screen.
  static func tabAsks(_ st: PanelState) -> Bool {
    (st.screen == .launcher || st.screen == .answer) && !st.query.trimmingCharacters(in: .whitespaces).isEmpty
  }

  /// Opens `screen` from the current one (Esc comes back here).
  static func push(_ st: PanelState, _ screen: Screen) -> PanelState {
    var s = st
    s.stack.append(screen)
    s.query = ""
    s.sel = 0
    return s
  }

  /// One key. `rows`: how many rows the current screen lists. Nil: not ours, the text field gets it.
  static func step(_ st: PanelState, _ k: PanelKey, rows: Int) -> Step? {
    var s = st
    let sel = rows > 0 ? min(st.sel, rows - 1) : 0
    let text = st.query.trimmingCharacters(in: .whitespacesAndNewlines)
    switch k {
    case .escape:
      switch escape(st) {
      case .clearQuery: s.query = ""; s.sel = 0; return Step(state: s)
      case .back:
        s.stack.removeLast()
        s.sel = 0
        if s.screen != .answer && !s.stack.contains(.answer) { s.session = nil }
        return Step(state: s)
      case .close: return Step(state: s, effect: .close)
      }
    case .up, .down, .shiftTab:
      guard st.screen != .answer, rows > 0 else { return Step(state: s) }
      let d = k == .down ? 1 : -1
      s.sel = max(0, min(rows - 1, sel + d))
      return Step(state: s)
    case .tab:
      if st.screen == .switcher {
        // ⇥ walks the switcher like ↓ (and wraps, as ⌘⇥ does).
        guard rows > 0 else { return Step(state: s) }
        s.sel = (sel + 1) % rows
        return Step(state: s)
      }
      guard tabAsks(st) else { return Step(state: s) }
      if st.screen == .answer, let id = st.session {
        s.query = ""
        return Step(state: s, effect: .follow(session: id, text: text))
      }
      s = push(st, .answer)
      s.session = nil
      return Step(state: s, effect: .ask(text))
    case .enter:
      switch st.screen {
      case .answer:
        guard !text.isEmpty, let id = st.session else { return Step(state: s) }
        s.query = ""
        return Step(state: s, effect: .follow(session: id, text: text))
      case .reply(let id):
        guard !text.isEmpty else { return Step(state: s) }
        s.query = ""
        return Step(state: s, effect: .reply(session: id, text: text))
      case .launcher:
        if rows > 0 { return Step(state: s, effect: .activate(index: sel)) }
        // Nothing matches: Enter asks Jeff too, so a typed question never goes nowhere.
        guard !text.isEmpty else { return Step(state: s) }
        s = push(st, .answer)
        s.session = nil
        return Step(state: s, effect: .ask(text))
      case .switcher, .clipboard, .actions, .color:
        return rows > 0 ? Step(state: s, effect: .activate(index: sel)) : Step(state: s)
      case .actionResult:
        // Empty: take the text. Typed: a change for Jeff in the same session.
        if text.isEmpty { return Step(state: s, effect: .accept) }
        guard let id = st.session else { return Step(state: s) }
        s.query = ""
        return Step(state: s, effect: .follow(session: id, text: text))
      }
    case .cmdEnter:
      return rows > 0 && st.screen != .answer && st.screen != .actionResult ? Step(state: s, effect: .alternate(index: sel)) : Step(state: s)
    case .cmdJ:
      if st.screen == .answer || st.screen == .actionResult { return Step(state: s, effect: .handoff(session: st.session, index: nil)) }
      if case .reply(let id) = st.screen { return Step(state: s, effect: .handoff(session: id, index: nil)) }
      return Step(state: s, effect: .handoff(session: nil, index: st.screen == .launcher && rows > 0 ? sel : nil))
    case .cmdNumber(let n):
      guard st.screen == .launcher, text.isEmpty, rows > 0, n >= 1 else { return nil }
      return Step(state: s, effect: .quick(index: sel, option: n - 1))
    case .cmdR:
      guard st.screen == .launcher, rows > 0 else { return nil }
      return Step(state: s, effect: .startReply(index: sel))
    case .cmdP:
      guard st.screen == .clipboard, rows > 0 else { return nil }
      return Step(state: s, effect: .pin(index: sel))
    case .cmdDelete:
      guard st.screen == .clipboard, rows > 0 else { return nil }
      return Step(state: s, effect: .delete(index: sel))
    case .cmdComma:
      return Step(state: s, effect: .settings)
    }
  }

  /// Typing replaces the query and selects the first row again.
  static func typed(_ st: PanelState, _ q: String) -> PanelState {
    var s = st
    s.query = q
    s.sel = 0
    return s
  }
}
