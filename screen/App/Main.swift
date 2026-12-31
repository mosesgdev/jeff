// "Jeff Bildschirm": shows this Mac's screen to Alex's own paired iPad and iPhone in Jeff (screen/README.md). A program in the menu
// bar, without a Dock icon and without admin rights. It asks macOS for nothing until he presses a button in its window.
import AppKit
import SwiftUI
import IOKit.pwr_mgt
import ServiceManagement

@main enum Main {
  @MainActor static func main() {
    let app = NSApplication.shared, d = Delegate()
    app.delegate = d
    app.setActivationPolicy(.accessory)
    withExtendedLifetime(d) { app.run() }
  }
}

@MainActor final class Delegate: NSObject, NSApplicationDelegate, NSWindowDelegate, NSMenuDelegate {
  private let model = Model(), rights = Rights(), source = ScreenSource(), hands = Hands()
  private var server: StreamServer?, item: NSStatusItem?, window: NSWindow?, sign: NSPanel?, awake: IOPMAssertionID = 0, watched: String?

  func applicationDidFinishLaunching(_ n: Notification) {
    let i = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    i.menu = NSMenu(); i.menu?.delegate = self; item = i
    source.watchScreens(); hands.watchKeyboard()
    if let book = PairedDevices() {
      model.book = book; model.devices = book.devices
      let rights = rights
      let s = StreamServer(book: book, source: source, hand: hands, ability: { rights.ability }) { [weak self] st in DispatchQueue.main.async { MainActor.assumeIsolated { self?.changed(st) } } }
      source.onEnd = { [weak s] e in if e == .byHim { s?.stopWatching() } else { s?.giveUp() } }
      model.server = s; server = s
      s.start()
    } else { model.noKeychain = true }
    model.atLogin = SMAppService.mainApp.status == .enabled
    look()
    Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.look() } }
    draw()
    if !model.done { showWindow() }
  }
  func applicationShouldHandleReopen(_ a: NSApplication, hasVisibleWindows v: Bool) -> Bool { showWindow(); return true }
  func applicationWillTerminate(_ n: Notification) { server?.shutDown(); stayAwake(false) }

  private func look() {
    guard window?.isVisible == true || !model.capture || !model.input else { return }
    let r = rights.now
    if model.capture != r.capture { model.capture = r.capture }
    if model.input != r.input { model.input = r.input }
  }

  private func changed(_ s: StreamServer.Status) {
    let code = model.status.code == nil && s.code != nil
    model.status = s
    if let b = model.book { model.devices = b.devices }
    if code { showWindow() }
    if watched != s.watching { watched = s.watching; showSign(s.watching); stayAwake(s.watching != nil) }
    draw()
  }

  /// The screen stays on while somebody watches it, and wakes when he comes. No setting is touched, and it ends with the stream.
  private func stayAwake(_ on: Bool) {
    if awake != 0 { IOPMAssertionRelease(awake); awake = 0 }
    guard on else { return }
    var wake: IOPMAssertionID = 0
    IOPMAssertionDeclareUserActivity("Jeff Bildschirm" as CFString, kIOPMUserActiveLocal, &wake)
    IOPMAssertionCreateWithName(kIOPMAssertionTypePreventUserIdleDisplaySleep as CFString, IOPMAssertionLevel(kIOPMAssertionLevelOn), "Jeff Bildschirm überträgt" as CFString, &awake)
  }

  // MARK: Menu bar

  private func draw() {
    let on = model.status.watching != nil
    let i = NSImage(systemSymbolName: on ? "rectangle.inset.filled.and.person.filled" : "display", accessibilityDescription: on ? "Jeff Bildschirm, überträgt" : "Jeff Bildschirm")
    i?.isTemplate = true
    item?.button?.image = i
  }
  func menuNeedsUpdate(_ m: NSMenu) {
    m.removeAllItems()
    func add(_ t: String, _ a: Selector?) { let i = NSMenuItem(title: t, action: a, keyEquivalent: ""); i.target = self; i.isEnabled = a != nil; m.addItem(i) }
    m.autoenablesItems = false
    add(state, nil)
    if model.status.watching != nil { add("Übertragung beenden", #selector(stop)) }
    m.addItem(.separator())
    add("Gerät koppeln …", #selector(pair)); add("Geräte und Rechte …", #selector(showWindow))
    m.addItem(.separator())
    add("Jeff Bildschirm beenden", #selector(quit))
  }
  private var state: String {
    if let w = model.status.watching { return "\(w) sieht diesen Bildschirm" }
    if model.noKeychain { return "Der Schlüsselbund antwortet nicht" }
    if !model.capture || !model.input { return "Es fehlt noch eine Freigabe" }
    if model.status.address == nil { return "Tailscale ist aus" }
    return model.devices.isEmpty ? "Noch kein Gerät gekoppelt" : "Bereit"
  }
  @objc private func stop() { server?.stopWatching() }
  @objc private func pair() { server?.openPairing(); showWindow() }
  @objc private func quit() { NSApp.terminate(nil) }

  // MARK: Windows

  @objc private func showWindow() {
    if window == nil {
      let w = NSWindow(contentRect: .zero, styleMask: [.titled, .closable, .fullSizeContentView], backing: .buffered, defer: true)
      w.title = "Jeff Bildschirm"; w.titlebarAppearsTransparent = true; w.titleVisibility = .hidden
      w.isReleasedWhenClosed = false; w.delegate = self
      w.contentViewController = NSHostingController(rootView: SetupView(model: model))
      w.center(); window = w
    }
    look()
    NSApp.activate()
    window?.makeKeyAndOrderFront(nil)
  }
  func windowWillClose(_ n: Notification) { if model.status.asks { server?.closePairing() } }

  /// Always in sight while the screen is shown to a device, on every desk and over full screen windows. Not in the picture itself.
  private func showSign(_ name: String?) {
    guard let name, let s = NSScreen.screens.first else { sign?.orderOut(nil); sign = nil; return }
    sign?.orderOut(nil)
    let v = NSHostingView(rootView: SignView(name: name) { [weak self] in self?.server?.stopWatching() })
    let size = v.fittingSize
    let p = NSPanel(contentRect: CGRect(x: s.frame.midX - size.width / 2, y: s.visibleFrame.maxY - size.height - 6, width: size.width, height: size.height), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.level = .statusBar; p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
    p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = true; p.hidesOnDeactivate = false; p.isMovableByWindowBackground = true
    p.contentView = v
    p.orderFrontRegardless()
    source.hide(p)
    sign = p
  }
}
