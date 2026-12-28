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
  /// The calculator's answer for what is typed (always the top row).
  case calc(Calc.Result)
  /// A quick action on the selected text.
  case action(TextAction)
  /// The picked colour in one format.
  case colorFormat(ColorFormat, ColorValue)

  var id: String {
    switch self {
    case .need(let s): "need:\(s.id)"
    case .recent(let s): "recent:\(s.id)"
    case .hit(let h): h.id
    case .running(let a, let w): w.map { "win:\($0.key)" } ?? "run:\(a.pid)"
    case .clip(let c): "clip:\(c.id)"
    case .calc: "calc"
    case .action(let a): "action:\(a.title)"
    case .colorFormat(let f, _): "color:\(f.rawValue)"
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

/// The formats a picked colour is copied in.
enum ColorFormat: String, CaseIterable, Sendable {
  case hex, rgb, hsl
  var label: String { switch self { case .hex: "Hex"; case .rgb: "RGB"; case .hsl: "HSL" } }
  func text(_ c: ColorValue) -> String { switch self { case .hex: c.hex; case .rgb: c.rgb; case .hsl: c.hsl } }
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
  /// The colour picker (NSColorSampler) and the quick actions start outside the panel (AppCore).
  @ObservationIgnored var onPickColor: () -> Void = {}
  /// The phone with Jeff (CallLink): a call runs, and starting one or hanging up.
  var calling = false
  @ObservationIgnored var onCall: (Bool) -> Void = { _ in }
  @ObservationIgnored var onTextActions: () -> Void = {}
  @ObservationIgnored var monitor: ClipboardMonitor?
  /// Exchange rates for the calculator (RatesStore; fixed ones in tests and screenshots).
  var rates: CurrencyRates?
  /// The selected text and what Jeff does with it (screens .actions and .actionResult).
  var textJob: TextJob?
  /// The colour last picked from the screen (screen .color).
  var picked: ColorValue?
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
      let calc = Calc.evaluate(st.query, rates: rates).map { [Row.calc($0)] } ?? []
      return calc + Ranking.hits(st.query, rankingData).map(Row.hit)
    case .switcher: return switcherRows
    case .clipboard: return clips.map(Row.clip)
    case .actions: return textJob == nil ? [] : TextAction.matching(st.query).map(Row.action)
    case .color: return picked.map { c in ColorFormat.allCases.map { Row.colorFormat($0, c) } } ?? []
    case .answer, .reply, .actionResult: return []
    }
  }

  var rankingData: Ranking.Data {
    Ranking.Data(apps: apps, running: Set(running.compactMap(\.path)), windows: windows, sessions: jeff.sessions, asks: jeff.asks, areas: jeff.config?.areas ?? [], usage: usage, calling: calling)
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
    Task { await jeff.loadAsks() }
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
    // Left Jeff's new text without taking it: dropped (the session leaves his lists).
    if before == .actionResult, st.screen != .actionResult { dropTextSession() }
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
    case .accept: acceptText()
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
        case .call: onClose(); onCall(!calling)
        case .clipboard: open(.clipboard)
        case .switcher: open(.switcher)
        case .mainWindow: openInJeff("")
        case .colorPicker: onClose(); onPickColor()
        case .textActions: onClose(); onTextActions()
        case .settings: onClose(); onSettings()
        }
      }
    case .running(let a, let w):
      onClose()
      if let w { Apps.focus(w) } else if let app = NSRunningApplication(processIdentifier: a.pid) { Apps.open(app) }
    case .calc(let r):
      guard !r.copy.isEmpty else { return }
      // ↵ copies the number, ⌘↵ puts it into the app in front.
      copyText(r.copy, paste: alternate)
    case .action(let a):
      guard let job = textJob else { return }
      textJob = TextJob(action: a, original: job.original)
      st = PanelLogic.push(st, .actionResult)
      st.session = nil
      Task {
        let id = await jeff.ask(a.prompt(job.original), title: "Text: \(a.title)")
        if st.screen == .actionResult { st.session = id }
        if id == nil, st.screen == .actionResult { st.stack.removeLast() }
      }
    case .colorFormat(let f, let c):
      clipStore.add(ClipCapture(kind: .color, text: c.hex, app: "Farbe aufnehmen"))
      copyText(f.text(c), paste: alternate, record: false)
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

  /// Copies a text (marked as ours), keeps it in the history and, with `paste`, puts it into the app in front.
  private func copyText(_ text: String, paste: Bool, record: Bool = true) {
    let pb = NSPasteboard.general
    pb.clearContents()
    pb.setString(text, forType: .string)
    pb.setData(Data(), forType: ClipboardCapture.internalType)
    if record { clipStore.add(ClipCapture(kind: .text, text: text, app: "Jeff Launcher")) }
    let target = previousApp
    onClose()
    if paste && trusted { Task { _ = await Paster.paste(into: target) } }
    else { jeff.say("Kopiert: \(text.prefix(40))") }
  }

  /// Jeff's new text, as far as it has come (between <text> and </text>).
  var newText: String {
    guard let t = jeff.turns.last(where: { $0.role == .jeff }) else { return "" }
    return TextAction.extract(t.text)
  }

  /// Whether Jeff still writes the new text.
  var textRunning: Bool { jeff.asking != nil || st.session == nil || jeff.session(st.session)?.state == .running }

  /// ↵ on the preview: the new text replaces the selection in the app in front (copied without Accessibility).
  private func acceptText() {
    let text = newText
    guard !text.isEmpty, !textRunning else { return }
    let target = previousApp
    let session = st.session
    onClose()
    st = PanelState()
    textJob = nil
    Task {
      if !(await Selection.replace(with: text, in: target, monitor: monitor)) {
        let pb = NSPasteboard.general
        pb.clearContents()
        pb.setString(text, forType: .string)
        jeff.say("Kopiert. Zum Ersetzen Bedienungshilfen erlauben.")
      }
      if let session { await jeff.archive(session) }
    }
    jeff.follow(nil)
  }

  private func dropTextSession() {
    if let id = st.session ?? jeff.followedId { Task { await jeff.archive(id) } }
    jeff.follow(nil)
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
