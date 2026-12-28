// Jeff Launcher: a menu bar agent (no Dock icon). Global shortcuts (changeable in Einstellungen), first the
// launcher (⌥Space), the window switcher (⌥⇥) and the clipboard history (⌥⌘V). Everything else lives in the panel.
import AppKit
import ServiceManagement
import SwiftUI

@main
enum Main {
  static func main() {
    let app = NSApplication.shared
    let delegate = AppDelegate()
    app.delegate = delegate
    app.setActivationPolicy(.accessory)
    app.run()
  }
}

/// The shortcuts, kept in UserDefaults.
enum Shortcuts {
  enum Id: String, CaseIterable { case launcher, switcher, clipboard, textActions, colorPicker, call }

  static func get(_ id: Id) -> KeyShortcut {
    if let d = UserDefaults.standard.data(forKey: "shortcut.\(id.rawValue)"), let k = try? JSONDecoder().decode(KeyShortcut.self, from: d) { return k }
    switch id {
    case .launcher: return .launcher
    case .switcher: return .switcher
    case .clipboard: return .clipboard
    case .textActions: return .textActions
    case .colorPicker: return .colorPicker
    case .call: return .call
    }
  }

  static func set(_ id: Id, _ k: KeyShortcut?) {
    if let k, let d = try? JSONEncoder().encode(k) { UserDefaults.standard.set(d, forKey: "shortcut.\(id.rawValue)") }
    else { UserDefaults.standard.removeObject(forKey: "shortcut.\(id.rawValue)") }
  }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
  private(set) var core: AppCore?

  func applicationDidFinishLaunching(_: Notification) {
    // Unit tests host the app: start nothing (no shortcuts, no menu bar item, no windows).
    if ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil { return }
    // `--shots <dir>`: render the screens offscreen into PNGs and quit (Shots.swift). Never a window on screen.
    let args = CommandLine.arguments
    if let i = args.firstIndex(of: "--shots"), i + 1 < args.count {
      Shots.run(into: URL(fileURLWithPath: args[i + 1]))
      NSApp.terminate(nil)
      return
    }
    core = AppCore()
  }
}

@MainActor
final class AppCore: NSObject, NSMenuDelegate {
  let jeff = JeffStore()
  let clipStore = ClipboardStore()
  let launcher: Launcher
  let panel: PanelController
  let hotKeys = HotKeyCenter()
  let monitor: ClipboardMonitor
  let rates = RatesStore()
  private var shellLink: ShellLink?
  private var callLink: CallLink?
  private var sampler: NSColorSampler?
  private var statusItem: NSStatusItem?
  private var settingsWindow: NSWindow?

  override init() {
    launcher = Launcher(jeff: jeff, clipStore: clipStore)
    panel = PanelController(launcher: launcher)
    monitor = ClipboardMonitor(store: clipStore)
    super.init()
    launcher.onSettings = { [weak self] in self?.showSettings() }
    launcher.onPickColor = { [weak self] in self?.pickColor() }
    launcher.onTextActions = { [weak self] in Task { await self?.textActions() } }
    launcher.monitor = monitor
    launcher.rates = rates.current
    rates.refreshIfStale()
    panel.onShow = { [weak self] in
      guard let self else { return }
      self.rates.refreshIfStale()
      self.launcher.rates = self.rates.current
      self.jeff.showUsage(self.launcher.st.screen == .launcher)
    }
    panel.onHide = { [weak self] in self?.jeff.showUsage(false) }
    monitor.onChange = { [weak self] in
      guard let self, self.panel.isVisible, self.launcher.st.screen == .clipboard else { return }
      self.launcher.reloadClips()
    }
    monitor.start()
    jeff.start()
    registerHotKeys()
    installStatusItem()
    // The search field in Jeff's window opens the panel (ShellLink.swift).
    shellLink = ShellLink(shortcut: { [weak self] in self?.launcherTaken == false ? Shortcuts.get(.launcher).label : "" },
                          open: { [weak self] in self?.panel.openLauncher() })
    // The phone: Jeff's window holds the call, the launcher starts it and hangs up (CallLink.swift).
    let call = CallLink(changed: { [weak self] in self?.launcher.calling = $0 }, say: { [weak self] in self?.jeff.say($0) })
    callLink = call
    launcher.onCall = { [weak call] start in call?.ask(start ? .start : .hangup) }
  }

  func registerHotKeys() {
    hotKeys.register(id: Shortcuts.Id.launcher.rawValue, shortcut: Shortcuts.get(.launcher)) { [weak self] in self?.panel.toggleLauncher() }
    hotKeys.register(id: Shortcuts.Id.switcher.rawValue, shortcut: Shortcuts.get(.switcher)) { [weak self] in self?.panel.toggle(.switcher) }
    hotKeys.register(id: Shortcuts.Id.clipboard.rawValue, shortcut: Shortcuts.get(.clipboard)) { [weak self] in self?.panel.toggle(.clipboard) }
    hotKeys.register(id: Shortcuts.Id.textActions.rawValue, shortcut: Shortcuts.get(.textActions)) { [weak self] in Task { await self?.textActions() } }
    hotKeys.register(id: Shortcuts.Id.colorPicker.rawValue, shortcut: Shortcuts.get(.colorPicker)) { [weak self] in self?.pickColor() }
    hotKeys.register(id: Shortcuts.Id.call.rawValue, shortcut: Shortcuts.get(.call)) { [weak self] in self?.callLink?.ask(.toggle) }
  }

  /// Another app (or Spotlight) holds the launcher's shortcut.
  private var launcherTaken: Bool { Shortcuts.get(.launcher).systemReserved || hotKeys.refused.contains(Shortcuts.Id.launcher.rawValue) }

  // MARK: Quick actions and colour picker

  /// The selected text of the app in front, then the panel with what Jeff can do with it.
  func textActions() async {
    if panel.isVisible { panel.hide() }
    let front = NSWorkspace.shared.frontmostApplication
    guard Access.trusted else {
      launcher.textJob = nil
      panel.toggle(.actions)
      return
    }
    guard let text = await Selection.read(monitor: monitor) else {
      launcher.textJob = nil
      launcher.jeff.say("Kein Text markiert.")
      panel.toggle(.actions)
      return
    }
    launcher.textJob = TextJob(action: .rewrite, original: text)
    panel.toggle(.actions)
    // The selection belongs to the app that was in front before the panel.
    if let front, front.processIdentifier != getpid() { launcher.previousApp = front }
  }

  /// The system's colour loupe; the picked colour opens in the panel (Hex, RGB, HSL).
  func pickColor() {
    if panel.isVisible { panel.hide() }
    let s = NSColorSampler()
    sampler = s
    s.show { [weak self] color in
      Task { @MainActor in
        guard let self else { return }
        self.sampler = nil
        guard let color else { return }
        let c = ColorValue(nsColor: color)
        self.launcher.picked = c
        // In the history at once, with its swatch.
        self.clipStore.add(ClipCapture(kind: .color, text: c.hex, app: "Farbe aufnehmen"))
        self.panel.toggle(.color)
      }
    }
  }

  // MARK: Menu bar

  private func installStatusItem() {
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    if let img = NSImage(named: "JeffStill") {
      img.size = NSSize(width: 18, height: 18)
      item.button?.image = img
    }
    item.button?.toolTip = "Jeff Launcher"
    let menu = NSMenu()
    menu.delegate = self
    item.menu = menu
    statusItem = item
  }

  func menuNeedsUpdate(_ menu: NSMenu) {
    menu.removeAllItems()
    func add(_ title: String, _ key: KeyShortcut?, _ action: @escaping () -> Void) {
      let it = NSMenuItem(title: key.map { "\(title)    \($0.label)" } ?? title, action: #selector(MenuAction.run), keyEquivalent: "")
      let target = MenuAction(action)
      it.target = target
      it.representedObject = target
      menu.addItem(it)
    }
    add("Launcher öffnen", Shortcuts.get(.launcher)) { [weak self] in self?.panel.toggleLauncher() }
    add("Fenster wechseln", Shortcuts.get(.switcher)) { [weak self] in self?.panel.toggle(.switcher) }
    add("Zwischenablage", Shortcuts.get(.clipboard)) { [weak self] in self?.panel.toggle(.clipboard) }
    add("Markierten Text bearbeiten", Shortcuts.get(.textActions)) { [weak self] in Task { await self?.textActions() } }
    add("Farbe aufnehmen", Shortcuts.get(.colorPicker)) { [weak self] in self?.pickColor() }
    add(Command.call.title(calling: launcher.calling), Shortcuts.get(.call)) { [weak self] in self?.callLink?.ask(.toggle) }
    menu.addItem(.separator())
    let l = Shortcuts.get(.launcher)
    if launcherTaken {
      add("\(l.label) ist belegt – in den Einstellungen ändern …", nil) { [weak self] in self?.showSettings() }
    }
    if !Access.trusted {
      add("Bedienungshilfen erlauben …", nil) { Access.prompt(); Access.openSettings() }
    }
    add("Einstellungen …", nil) { [weak self] in self?.showSettings() }
    menu.addItem(.separator())
    add("Jeff Launcher beenden", nil) { NSApp.terminate(nil) }
  }

  // MARK: Settings

  func showSettings() {
    if settingsWindow == nil {
      let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 520, height: 460), styleMask: [.titled, .closable], backing: .buffered, defer: true)
      w.title = "Jeff Launcher"
      w.isReleasedWhenClosed = false
      w.contentView = NSHostingView(rootView: SettingsView(core: self))
      w.center()
      settingsWindow = w
    }
    NSApp.activate()
    settingsWindow?.makeKeyAndOrderFront(nil)
  }
}

/// A closure as a menu item's target.
final class MenuAction: NSObject {
  let fn: () -> Void
  init(_ fn: @escaping () -> Void) { self.fn = fn }
  @objc func run() { fn() }
}
