// The panel's model: its state (PanelState), the rows each screen lists, and what a key or click does. The view
// (UI/LauncherView.swift) only draws this; the panel controller (Panel/PanelController.swift) shows and hides it.
import AppKit
import Observation

/// A row of the panel. The flat index into `Launcher.rows` is the selection, so it must match the visible order.
enum Row: Identifiable, Equatable {
  case need(Session)
  case recent(Session)
  case hit(Hit)
  case running(RunningApp, WindowEntry?)
  case clip(ClipItem)

  var id: String {
    switch self {
    case .need(let s): "need:\(s.id)"
    case .recent(let s): "recent:\(s.id)"
    case .hit(let h): h.id
    case .running(let a, let w): w.map { "win:\($0.key)" } ?? "run:\(a.pid)"
    case .clip(let c): "clip:\(c.id)"
    }
  }

  var session: Session? {
    switch self {
    case .need(let s), .recent(let s): s
    case .hit(let h): if case .session(let s) = h.target { s } else { nil }
    default: nil
    }
  }
}

/// A running app, as the switcher lists it.
struct RunningApp: Equatable, Sendable {
  let pid: Int32
  let name: String
  let path: String?
}

@MainActor @Observable
final class Launcher {
  var st = PanelState()
  let jeff: JeffStore
  let clipStore: ClipboardStore
  private(set) var clips: [ClipItem] = []
  var apps: [AppEntry] = []
  var running: [RunningApp] = []
  var windows: [WindowEntry] = []
  var trusted = Access.trusted
  /// Bumped on every show: the view puts the caret back into the field.
  var focusToken = UUID()
  /// Alex closed the Bedienungshilfen hint (it comes back in the clipboard, where pasting needs it).
  var hintDismissed = UserDefaults.standard.bool(forKey: "accessHintDismissed")
  /// The app in front before the panel came up: pasting goes there.
  @ObservationIgnored var previousApp: NSRunningApplication?
  @ObservationIgnored var onClose: () -> Void = {}
  @ObservationIgnored var onSettings: () -> Void = {}
  @ObservationIgnored private var appsLoadedAt: Date?
  /// Fixed time for screenshots (nil = now).
  @ObservationIgnored var now: Double?
  private var usage: [String: Int] = (UserDefaults.standard.dictionary(forKey: "usage") as? [String: Int]) ?? [:]

  init(jeff: JeffStore, clipStore: ClipboardStore) {
    self.jeff = jeff
    self.clipStore = clipStore
  }

  // MARK: Rows

  var need: [Session] { Home.need(jeff.sessions, now: now ?? HomeStatus.now()) }

  var rows: [Row] {
    switch st.screen {
    case .launcher:
      if st.query.trimmingCharacters(in: .whitespaces).isEmpty {
        let n = need
        return n.map(Row.need) + Home.recent(jeff.sessions, skip: n).map(Row.recent)
      }
      return Ranking.hits(st.query, rankingData).map(Row.hit)
    case .switcher: return switcherRows
    case .clipboard: return clips.map(Row.clip)
    case .answer, .reply: return []
    }
  }

  var rankingData: Ranking.Data {
    Ranking.Data(apps: apps, running: Set(running.compactMap(\.path)), windows: windows, sessions: jeff.sessions, areas: jeff.config?.areas ?? [], usage: usage)
  }

  /// Every window of each running app (front to back), or the app alone when it has none listed (or without
  /// Accessibility); filtered by what is typed.
  var switcherRows: [Row] {
    var out: [Row] = []
    for a in running {
      let ws = windows.filter { $0.pid == a.pid }
      if ws.isEmpty { out.append(.running(a, nil)) } else { out += ws.map { .running(a, $0) } }
    }
    let q = st.query.trimmingCharacters(in: .whitespaces)
    guard !q.isEmpty else { return out }
    return out.filter {
      guard case .running(let a, let w) = $0 else { return false }
      return Match.score(a.name + " " + (w?.title ?? ""), q) > 0
    }
  }

  var selected: Row? {
    let r = rows
    return r.isEmpty ? nil : r[min(st.sel, r.count - 1)]
  }

  // MARK: Showing

  /// Before the panel shows: what is installed, running and copied, fresh.
  func prepare() {
    trusted = Access.trusted
    previousApp = NSWorkspace.shared.frontmostApplication.flatMap { $0.processIdentifier == getpid() ? nil : $0 }
    reloadRunning()
    reloadClips()
    if appsLoadedAt.map({ Date.now.timeIntervalSince($0) > 300 }) ?? true {
      appsLoadedAt = .now
      Task.detached(priority: .userInitiated) {
        let list = Apps.installed()
        await MainActor.run { self.apps = list }
      }
    }
  }

  func reloadRunning() {
    let apps = Apps.running()
    running = apps.map { RunningApp(pid: $0.processIdentifier, name: $0.localizedName ?? "App", path: $0.bundleURL?.path) }
    windows = Apps.windows(of: apps)
  }

  func reloadClips() { clips = clipStore.items(query: st.screen == .clipboard ? st.query : "") }

  func setQuery(_ q: String) {
    // The field also writes back what it already shows (focus, appear): that must not move the selection.
    guard q != st.query else { return }
    st = PanelLogic.typed(st, q)
    if st.screen == .clipboard { reloadClips() }
  }

  // MARK: Keys

  /// One key; false = not ours (the field types it).
  @discardableResult
  func handle(_ k: PanelKey) -> Bool {
    let before = st.screen
    guard let step = PanelLogic.step(st, k, rows: rows.count) else { return false }
    st = step.state
    if st.screen != before, st.screen == .clipboard || before == .clipboard { reloadClips() }
    if st.screen == .launcher, before == .answer { jeff.follow(nil) }
    perform(step.effect)
    return true
  }

  func open(_ screen: Screen) {
    st = PanelLogic.push(st, screen)
    if screen == .clipboard { reloadClips() }
    if screen == .switcher { st.sel = min(1, max(0, rows.count - 1)) }
  }

  func perform(_ e: Effect) {
    switch e {
    case .none: break
    case .close: onClose()
    case .settings: onClose(); onSettings()
    case .ask(let text):
      Task {
        if let id = await jeff.ask(text) {
          if st.screen == .answer { st.session = id }
        } else if st.screen == .answer {
          // Not started: back to the list with the words, so nothing is lost.
          st.stack.removeLast()
          st.query = text
        }
      }
    case .follow(let id, let text): Task { await jeff.followUp(id, text) }
    case .activate(let i): activate(i, alternate: false)
    case .alternate(let i): activate(i, alternate: true)
    case .handoff(let session, let index):
      if let session { openInJeff("session/\(API.esc(session))"); return }
      if let index, index < rows.count {
        let r = rows[index]
        if let s = r.session { openInJeff("session/\(API.esc(s.id))"); return }
        if case .hit(let h) = r, case .area(let a) = h.target { openInJeff("bereich/\(API.esc(a.id))"); return }
      }
      openInJeff("")
    case .quick(let index, let option):
      guard index < rows.count, case .need(let s) = rows[index] else { return }
      let q = Home.quick(s)
      guard option < q.count else { return }
      Task {
        switch q[option] {
        case .allow: await jeff.allow(s, true)
        case .deny: await jeff.allow(s, false)
        case .option(_, let reply): await jeff.reply(s, reply)
        }
      }
    case .startReply(let index):
      guard index < rows.count, let s = rows[index].session else { return }
      st = PanelLogic.push(st, .reply(s.id))
    case .reply(let id, let text):
      guard let s = jeff.session(id) else { return }
      Task { await jeff.reply(s, text) }
      if st.stack.count > 1 { st.stack.removeLast() }
    case .pin(let i):
      guard i < rows.count, case .clip(let c) = rows[i] else { return }
      clipStore.setPinned(c.id, !c.pinned)
      reloadClips()
      // The entry moved (pins first): keep it selected.
      if let j = clips.firstIndex(where: { $0.id == c.id }) { st.sel = j }
    case .delete(let i):
      guard i < rows.count, case .clip(let c) = rows[i] else { return }
      clipStore.delete(c.id)
      reloadClips()
      st.sel = min(st.sel, max(0, clips.count - 1))
    }
  }

  /// A click on a row: select it and run it.
  func click(_ index: Int) {
    st.sel = index
    activate(index, alternate: false)
  }

  private func activate(_ i: Int, alternate: Bool) {
    let r = rows
    guard i >= 0, i < r.count else { return }
    let row = r[i]
    count(row.id)
    switch row {
    case .need(let s), .recent(let s):
      openInJeff("session/\(API.esc(s.id))")
    case .hit(let h):
      switch h.target {
      case .app(let a, _):
        if alternate { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: a.path)]) } else { Apps.open(a.path) }
        onClose()
      case .window(let w): onClose(); Apps.focus(w)
      case .session(let s): openInJeff("session/\(API.esc(s.id))")
      case .area(let a): openInJeff("bereich/\(API.esc(a.id))")
      case .command(let c):
        switch c {
        case .clipboard: open(.clipboard)
        case .switcher: open(.switcher)
        case .mainWindow: openInJeff("")
        case .settings: onClose(); onSettings()
        }
      }
    case .running(let a, let w):
      onClose()
      if let w { Apps.focus(w) } else if let app = NSRunningApplication(processIdentifier: a.pid) { Apps.open(app) }
    case .clip(let c):
      ClipboardCapture.write(c, store: clipStore)
      clipStore.add(ClipCapture(kind: c.kind, text: c.text, png: c.image.flatMap { _ in clipStore.imageURL(c).flatMap { try? Data(contentsOf: $0) } }, app: c.app))
      let target = previousApp
      onClose()
      // ↵ pastes into the app that was in front (needs Accessibility); ⌘↵, or without it, only copies.
      if alternate || !trusted {
        jeff.say(trusted ? "Kopiert." : "Kopiert. Zum Einfügen Bedienungshilfen erlauben.")
      } else {
        Task { _ = await Paster.paste(into: target) }
      }
    }
  }

  /// Jeff's main window (the Electron app) shows this: jeff://session/<id>, jeff://bereich/<id>, jeff:// alone.
  func openInJeff(_ path: String) {
    onClose()
    guard let url = URL(string: "jeff://" + path) else { return }
    if !NSWorkspace.shared.open(url) { jeff.say("Jeff (neu) ist nicht installiert.") }
  }

  private func count(_ id: String) {
    usage[id, default: 0] += 1
    UserDefaults.standard.set(usage, forKey: "usage")
  }

  func dismissHint() {
    hintDismissed = true
    UserDefaults.standard.set(true, forKey: "accessHintDismissed")
  }
}
