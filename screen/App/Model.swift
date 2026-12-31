// What the window and the menu bar show, and what their buttons do.
import AppKit
import Observation
import ServiceManagement

/// Whether macOS lets it, and whether he is at his own desk. Asked for each input, so it is remembered for a moment.
final class Rights: @unchecked Sendable {
  private let lock = NSLock()
  private var at: TimeInterval = 0, capture = false, input = false
  var now: (capture: Bool, input: Bool) {
    lock.withLock {
      let t = ProcessInfo.processInfo.systemUptime
      // Looking only: neither of these brings up a dialog.
      if t - at > 1 { at = t; capture = CGPreflightScreenCaptureAccess(); input = CGPreflightPostEventAccess() }
      return (capture, input)
    }
  }
  static var locked: Bool {
    guard let s = CGSessionCopyCurrentDictionary() as? [String: Any] else { return true }
    return s["CGSSessionScreenIsLocked"] as? Bool == true || s["kCGSSessionOnConsoleKey"] as? Bool != true
  }
  var ability: StreamServer.Ability { if Self.locked { return .locked }; let n = now; return n.capture && n.input ? .ready : .notAllowed }
}

@MainActor @Observable final class Model {
  var status = StreamServer.Status()
  var capture = false
  var input = false
  var devices: [PairedDevice] = []
  var atLogin = false
  var askedCapture = false
  var askedInput = false
  var noKeychain = false
  @ObservationIgnored var server: StreamServer?
  @ObservationIgnored var book: PairedDevices?
  var done: Bool { capture && input && !devices.isEmpty }

  func allowCapture() {
    if askedCapture { return open("Privacy_ScreenCapture") }
    askedCapture = true
    // The first time macOS asks by itself and puts the program on its list; later only the settings help.
    if !CGRequestScreenCaptureAccess() { open("Privacy_ScreenCapture") }
  }
  func allowInput() {
    if askedInput { return open("Privacy_Accessibility") }
    askedInput = true
    if !CGRequestPostEventAccess() { open("Privacy_Accessibility") }
  }
  private func open(_ pane: String) { if let u = URL(string: "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?\(pane)") { NSWorkspace.shared.open(u) } }
  func remove(_ d: PairedDevice) { server?.remove(d.key); devices.removeAll { $0.key == d.key } }
  func setAtLogin(_ on: Bool) {
    if on { try? SMAppService.mainApp.register() } else { try? SMAppService.mainApp.unregister() }
    atLogin = SMAppService.mainApp.status == .enabled
  }
  /// Only this program starts anew, for a permission macOS hands out at the start only.
  func restart() {
    let c = NSWorkspace.OpenConfiguration(); c.createsNewApplicationInstance = true
    server?.shutDown()
    NSWorkspace.shared.openApplication(at: Bundle.main.bundleURL, configuration: c) { _, _ in DispatchQueue.main.async { NSApp.terminate(nil) } }
  }
}
