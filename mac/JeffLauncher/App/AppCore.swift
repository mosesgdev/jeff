// Jeff Launcher: a menu bar agent (no Dock icon). Three global shortcuts (changeable in Einstellungen): the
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

/// The three shortcuts, kept in UserDefaults.
enum Shortcuts {
  enum Id: String, CaseIterable { case launcher, switcher, clipboard }

  static func get(_ id: Id) -> KeyShortcut {
    if let d = UserDefaults.standard.data(forKey: "shortcut.\(id.rawValue)"), let k = try? JSONDecoder().decode(KeyShortcut.self, from: d) { return k }
    switch id {
    case .launcher: return .launcher
    case .switcher: return .switcher
    case .clipboard: return .clipboard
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
  private var statusItem: NSStatusItem?
  private var settingsWindow: NSWindow?

  override init() {
    launcher = Launcher(jeff: jeff, clipStore: clipStore)
    panel = PanelController(launcher: launcher)
    monitor = ClipboardMonitor(store: clipStore)
    super.init()
    launcher.onSettings = { [weak self] in self?.showSettings() }
    monitor.onChange = { [weak self] in
      guard let self, self.panel.isVisible, self.launcher.st.screen == .clipboard else { return }
      self.launcher.reloadClips()
    }
    monitor.start()
    jeff.start()
    registerHotKeys()
    installStatusItem()
  }

  func registerHotKeys() {
    hotKeys.register(id: Shortcuts.Id.launcher.rawValue, shortcut: Shortcuts.get(.launcher)) { [weak self] in self?.panel.toggleLauncher() }
    hotKeys.register(id: Shortcuts.Id.switcher.rawValue, shortcut: Shortcuts.get(.switcher)) { [weak self] in self?.panel.toggle(.switcher) }
    hotKeys.register(id: Shortcuts.Id.clipboard.rawValue, shortcut: Shortcuts.get(.clipboard)) { [weak self] in self?.panel.toggle(.clipboard) }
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
    menu.addItem(.separator())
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
