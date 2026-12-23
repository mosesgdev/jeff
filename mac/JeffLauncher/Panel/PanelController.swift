// The floating panel: borderless, non-activating (the app in front stays in front and gets the paste), on every
// Space and over full-screen apps, centered in the upper third of the screen with the mouse. It hides when it
// loses key status (a click elsewhere) and on Esc at the bottom of the ladder.
//
// Panel setup after Tinycast's PalettePanel / PaletteWindowController (https://github.com/abue-ammar/tinycast,
// Tinycast/Palette/PalettePanel.swift, AGPL-3.0, see mac/NOTICE.md): a non-activating NSPanel that can become key,
// the controller alone owns the frame (the hosting view never resizes the window).
import AppKit
import Carbon.HIToolbox
import SwiftUI

final class LauncherPanel: NSPanel {
  override var canBecomeKey: Bool { true }
  override var canBecomeMain: Bool { false }
}

@MainActor
final class PanelController: NSObject, NSWindowDelegate {
  /// Tall enough for the longest launcher: header, a full list, the hint on Bedienungshilfen, the usage strip, footer.
  static let size = NSSize(width: 760, height: 700)
  let panel: LauncherPanel
  let launcher: Launcher
  private var monitor: Any?
  private var hiddenAt: Date?
  /// Before every show (fresh exchange rates).
  var onShow: (() -> Void)?
  var onHide: (() -> Void)?
  /// The switcher was opened with ⌥ held: letting go of ⌥ switches (like ⌘⇥).
  private var holdToCommit = false

  init(launcher: Launcher) {
    self.launcher = launcher
    panel = LauncherPanel(contentRect: NSRect(origin: .zero, size: Self.size),
                          styleMask: [.borderless, .nonactivatingPanel, .fullSizeContentView], backing: .buffered, defer: true)
    super.init()
    panel.isFloatingPanel = true
    panel.level = .modalPanel
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient, .ignoresCycle]
    panel.hidesOnDeactivate = false
    panel.becomesKeyOnlyIfNeeded = false
    panel.isMovableByWindowBackground = false
    panel.backgroundColor = .clear
    panel.isOpaque = false
    // The card draws its own shadow; the transparent rest lets clicks through.
    panel.hasShadow = false
    panel.animationBehavior = .utilityWindow
    panel.delegate = self
    let host = NSHostingView(rootView: LauncherView(launcher: launcher))
    host.sizingOptions = []
    panel.contentView = host
    launcher.onClose = { [weak self] in self?.hide() }
  }

  var isVisible: Bool { panel.isVisible }

  /// The launcher shortcut: show (keeping what it showed if reopened within a minute), or hide when it is up.
  func toggleLauncher() {
    if panel.isVisible, launcher.st.stack.first == .launcher { hide(); return }
    openLauncher()
  }

  /// Shows the launcher; one that is open already stays open (the search field in Jeff's window).
  func openLauncher() {
    if panel.isVisible, launcher.st.stack.first == .launcher { panel.makeKey(); launcher.focusToken = UUID(); return }
    var st = launcher.st.reopened(hiddenAt: hiddenAt)
    if st.stack.first != .launcher { st = PanelState() }
    launcher.st = st
    show()
  }

  /// A screen's own shortcut (switcher, clipboard): it opens as the bottom screen, Esc closes it. Pressed again
  /// while it is up, the switcher moves on one row and the clipboard closes.
  func toggle(_ screen: Screen) {
    if panel.isVisible, launcher.st.screen == screen {
      if screen == .switcher { launcher.handle(.tab) } else { hide() }
      return
    }
    launcher.st = .root(screen)
    show()
    if screen == .switcher {
      launcher.st.sel = min(1, max(0, launcher.rows.count - 1))
      holdToCommit = NSEvent.modifierFlags.contains(.option)
    }
  }

  private func show() {
    onShow?()
    let keep = launcher.previousApp
    launcher.prepare()
    // Quick actions: the selection's app was found before the panel (the panel is never the front app).
    if launcher.st.screen == .actions, launcher.previousApp == nil { launcher.previousApp = keep }
    if !panel.isVisible { position() }
    panel.orderFrontRegardless()
    panel.makeKey()
    installMonitor()
    launcher.focusToken = UUID()
  }

  func hide() {
    guard panel.isVisible else { return }
    holdToCommit = false
    removeMonitor()
    panel.orderOut(nil)
    hiddenAt = .now
    onHide?()
  }

  /// Centered on the screen with the mouse, its top at the upper third.
  private func position() {
    let mouse = NSEvent.mouseLocation
    let screen = NSScreen.screens.first { NSMouseInRect(mouse, $0.frame, false) } ?? NSScreen.main ?? NSScreen.screens[0]
    let vf = screen.visibleFrame
    let top = vf.maxY - vf.height / 3 + 120
    let x = vf.midX - Self.size.width / 2
    // On a low screen it moves up, so the footer stays in sight.
    let y = min(vf.maxY - Self.size.height, max(vf.minY, min(vf.maxY, top) - Self.size.height))
    panel.setFrame(NSRect(x: x, y: y, width: Self.size.width, height: Self.size.height), display: false)
  }

  func windowDidResignKey(_: Notification) {
    // A click elsewhere: gone. (The settings window or the recorder never take key from here.)
    hide()
  }

  // MARK: Keys

  private func installMonitor() {
    guard monitor == nil else { return }
    monitor = NSEvent.addLocalMonitorForEvents(matching: [.keyDown, .flagsChanged]) { [weak self] e in
      guard let self, e.window === self.panel else { return e }
      if e.type == .flagsChanged {
        if self.holdToCommit, !e.modifierFlags.contains(.option) {
          self.holdToCommit = false
          self.launcher.handle(.enter)
        }
        return e
      }
      guard let k = Self.key(e) else { return e }
      return self.launcher.handle(k) ? nil : e
    }
  }

  private func removeMonitor() {
    if let monitor { NSEvent.removeMonitor(monitor) }
    monitor = nil
  }

  /// The keys the panel answers itself; the rest go to the text field (IME composition included).
  static func key(_ e: NSEvent) -> PanelKey? {
    let f = e.modifierFlags.intersection([.command, .option, .control, .shift])
    let cmd = f == .command
    switch Int(e.keyCode) {
    case kVK_Escape: return .escape
    case kVK_UpArrow where f.isEmpty || f == .option: return .up
    case kVK_DownArrow where f.isEmpty || f == .option: return .down
    case kVK_Return, kVK_ANSI_KeypadEnter:
      if cmd { return .cmdEnter }
      return f.isEmpty || f == .option ? .enter : nil
    case kVK_Tab:
      if f == .shift { return .shiftTab }
      // ⌥⇥ again while the switcher is up moves on (the hotkey may not fire while the panel is key).
      return f.isEmpty || f == .option ? .tab : nil
    case kVK_ANSI_J where cmd: return .cmdJ
    case kVK_ANSI_R where cmd: return .cmdR
    case kVK_ANSI_P where cmd: return .cmdP
    case kVK_Delete where cmd: return .cmdDelete
    case kVK_ANSI_Comma where cmd: return .cmdComma
    default:
      if cmd, let c = e.charactersIgnoringModifiers, let n = Int(c), (1...9).contains(n) { return .cmdNumber(n) }
      return nil
    }
  }
}
