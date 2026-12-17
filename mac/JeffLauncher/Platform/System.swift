// The Mac around the launcher: the Accessibility permission, pasting into the previous app, the installed and
// running apps and their windows.
//
// Window raising follows Tinycast's AXWindowAccess (https://github.com/abue-ammar/tinycast,
// Tinycast/Features/WindowManagement/Service/AXWindowAccess.swift, AGPL-3.0, see mac/NOTICE.md): set the app
// frontmost through AX, then raise the window; an app is opened with Dock-click semantics (NSWorkspace).
import AppKit
import ApplicationServices
import Carbon.HIToolbox

enum Access {
  /// Bedienungshilfen: needed only to paste into the previous app and to list and raise single windows.
  static var trusted: Bool { AXIsProcessTrusted() }

  /// System Settings → Privacy & Security → Accessibility. Alex grants it himself.
  static func openSettings() {
    if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility") {
      NSWorkspace.shared.open(url)
    }
  }

  /// Adds the app to the list in System Settings (unchecked), so Alex only has to tick it.
  static func prompt() {
    let key = "AXTrustedCheckOptionPrompt" as CFString
    _ = AXIsProcessTrustedWithOptions([key: true] as CFDictionary)
  }
}

enum Paster {
  /// ⌘V into the app that was in front before the panel came up. Needs Accessibility; false without it.
  @MainActor
  static func paste(into app: NSRunningApplication?) async -> Bool {
    guard Access.trusted else { return false }
    if let app, !app.isActive { app.activate() }
    // Let the panel's key status go back to the app first.
    try? await Task.sleep(for: .milliseconds(120))
    let src = CGEventSource(stateID: .combinedSessionState)
    let down = CGEvent(keyboardEventSource: src, virtualKey: CGKeyCode(kVK_ANSI_V), keyDown: true)
    let up = CGEvent(keyboardEventSource: src, virtualKey: CGKeyCode(kVK_ANSI_V), keyDown: false)
    down?.flags = .maskCommand
    up?.flags = .maskCommand
    down?.post(tap: .cghidEventTap)
    up?.post(tap: .cghidEventTap)
    return true
  }
}

enum Apps {
  static let roots = ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities",
                      "/System/Library/CoreServices/Applications", NSHomeDirectory() + "/Applications"]

  /// Every .app in the usual folders (one level of subfolders), by its shown (localized) name.
  static func installed() -> [AppEntry] {
    let fm = FileManager.default
    var seen = Set<String>()
    var out: [AppEntry] = []
    func add(_ path: String) {
      guard path.hasSuffix(".app"), seen.insert(path).inserted else { return }
      let name = (fm.displayName(atPath: path) as NSString).deletingPathExtension
      out.append(AppEntry(name: name, path: path, bundleID: Bundle(path: path)?.bundleIdentifier))
    }
    for root in roots {
      guard let items = try? fm.contentsOfDirectory(atPath: root) else { continue }
      for i in items {
        let p = (root as NSString).appendingPathComponent(i)
        if i.hasSuffix(".app") { add(p) } else {
          var dir: ObjCBool = false
          if fm.fileExists(atPath: p, isDirectory: &dir), dir.boolValue, let sub = try? fm.contentsOfDirectory(atPath: p) {
            for s in sub where s.hasSuffix(".app") { add((p as NSString).appendingPathComponent(s)) }
          }
        }
      }
    }
    return out.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
  }

  /// Regular apps that run now, front to back (the window server's order; no permission needed).
  @MainActor
  static func running() -> [NSRunningApplication] {
    let apps = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && $0.processIdentifier != getpid() }
    let info = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    var order: [pid_t: Int] = [:]
    for (i, w) in info.enumerated() where (w[kCGWindowLayer as String] as? Int) == 0 {
      if let pid = w[kCGWindowOwnerPID as String] as? pid_t, order[pid] == nil { order[pid] = i }
    }
    return apps.sorted { (order[$0.processIdentifier] ?? .max, $0.localizedName ?? "") < (order[$1.processIdentifier] ?? .max, $1.localizedName ?? "") }
  }

  /// Opens (or brings forward) an app like a Dock click.
  @MainActor
  static func open(_ path: String) {
    NSWorkspace.shared.openApplication(at: URL(fileURLWithPath: path), configuration: NSWorkspace.OpenConfiguration())
  }

  @MainActor
  static func open(_ app: NSRunningApplication) {
    if let url = app.bundleURL { open(url.path) } else { app.unhide(); app.activate() }
  }

  /// The windows of the running apps with their titles (Accessibility); empty without the permission.
  @MainActor
  static func windows(of apps: [NSRunningApplication]) -> [WindowEntry] {
    guard Access.trusted else { return [] }
    var out: [WindowEntry] = []
    for app in apps {
      let ax = AXUIElementCreateApplication(app.processIdentifier)
      AXUIElementSetMessagingTimeout(ax, 0.25)
      var value: CFTypeRef?
      guard AXUIElementCopyAttributeValue(ax, kAXWindowsAttribute as CFString, &value) == .success, let wins = value as? [AXUIElement] else { continue }
      for (i, w) in wins.enumerated() {
        var role: CFTypeRef?, title: CFTypeRef?, mini: CFTypeRef?
        AXUIElementCopyAttributeValue(w, kAXSubroleAttribute as CFString, &role)
        guard (role as? String) == (kAXStandardWindowSubrole as String) else { continue }
        AXUIElementCopyAttributeValue(w, kAXTitleAttribute as CFString, &title)
        AXUIElementCopyAttributeValue(w, kAXMinimizedAttribute as CFString, &mini)
        out.append(WindowEntry(pid: app.processIdentifier, app: app.localizedName ?? "", title: (title as? String) ?? "", index: i, minimized: (mini as? Bool) ?? false))
      }
    }
    return out
  }

  /// Brings one window forward (un-minimizing it), else its app.
  @MainActor
  static func focus(_ w: WindowEntry) {
    guard let app = NSRunningApplication(processIdentifier: w.pid) else { return }
    let ax = AXUIElementCreateApplication(w.pid)
    var value: CFTypeRef?
    if Access.trusted, AXUIElementCopyAttributeValue(ax, kAXWindowsAttribute as CFString, &value) == .success,
       let wins = value as? [AXUIElement], w.index < wins.count {
      let win = wins[w.index]
      if w.minimized { AXUIElementSetAttributeValue(win, kAXMinimizedAttribute as CFString, kCFBooleanFalse) }
      AXUIElementSetAttributeValue(ax, kAXFrontmostAttribute as CFString, kCFBooleanTrue)
      AXUIElementPerformAction(win, kAXRaiseAction as CFString)
      AXUIElementSetAttributeValue(win, kAXMainAttribute as CFString, kCFBooleanTrue)
    }
    open(app)
  }
}
