// Global shortcuts through Carbon's RegisterEventHotKey: no Accessibility permission needed.
//
// Adapted from Tinycast (https://github.com/abue-ammar/tinycast), Tinycast/Features/HotKeys/Service/HotKeyCenter.swift,
// Copyright (c) Tinycast contributors, licensed under the GNU Affero General Public License v3.0 (see mac/NOTICE.md).
// Changes: trimmed to register/unregister/pause, Jeff's own signature, no symbolic-hotkey probe.
import AppKit
import Carbon.HIToolbox

@MainActor
private func hotKeyCarbonEventHandler(_: EventHandlerCallRef?, event: EventRef?, userData: UnsafeMutableRawPointer?) -> OSStatus {
  guard let event, let userData else { return OSStatus(eventNotHandledErr) }
  var hotKeyID = EventHotKeyID()
  let error = GetEventParameter(event, UInt32(kEventParamDirectObject), UInt32(typeEventHotKeyID), nil,
                                MemoryLayout<EventHotKeyID>.size, nil, &hotKeyID)
  guard error == noErr else { return error }
  let center = Unmanaged<HotKeyCenter>.fromOpaque(userData).takeUnretainedValue()
  return center.handle(hotKeyID, kind: GetEventKind(event))
}

/// A key plus modifiers, stored as Carbon values (what RegisterEventHotKey wants) and shown as "⌥Space".
struct KeyShortcut: Codable, Hashable, Sendable {
  var keyCode: Int
  var carbonModifiers: Int

  /// ⌘Space (Alex turned Spotlight's own shortcut off).
  static let launcher = KeyShortcut(keyCode: kVK_Space, carbonModifiers: cmdKey)
  static let switcher = KeyShortcut(keyCode: kVK_Tab, carbonModifiers: optionKey)
  static let clipboard = KeyShortcut(keyCode: kVK_ANSI_V, carbonModifiers: optionKey | cmdKey)
  static let textActions = KeyShortcut(keyCode: kVK_ANSI_J, carbonModifiers: optionKey | cmdKey)
  static let colorPicker = KeyShortcut(keyCode: kVK_ANSI_C, carbonModifiers: optionKey | controlKey)
  static let call = KeyShortcut(keyCode: kVK_ANSI_J, carbonModifiers: optionKey | controlKey)

  /// macOS itself uses this combination (Spotlight's ⌘Space, input sources, Mission Control …) and it is switched
  /// on in System Settings: macOS then gets the key first. (Tinycast's HotKeyCenter.isReservedOutsideApp.)
  var systemReserved: Bool {
    var list: Unmanaged<CFArray>?
    guard CopySymbolicHotKeys(&list) == noErr, let keys = list?.takeRetainedValue() as? [[String: Any]] else { return false }
    return keys.contains {
      $0[kHISymbolicHotKeyEnabled] as? Bool == true && $0[kHISymbolicHotKeyCode] as? Int == keyCode
        && $0[kHISymbolicHotKeyModifiers] as? Int == carbonModifiers
    }
  }

  init(keyCode: Int, carbonModifiers: Int) {
    self.keyCode = keyCode
    self.carbonModifiers = carbonModifiers
  }

  /// From a key event (the recorder in Einstellungen). Nil without a modifier: a bare key would eat typing.
  init?(event: NSEvent) {
    var m = 0
    let f = event.modifierFlags
    if f.contains(.command) { m |= cmdKey }
    if f.contains(.option) { m |= optionKey }
    if f.contains(.control) { m |= controlKey }
    if f.contains(.shift) { m |= shiftKey }
    guard m != 0, m != shiftKey else { return nil }
    self.init(keyCode: Int(event.keyCode), carbonModifiers: m)
  }

  /// "⌃⌥⇧⌘" order, then the key.
  var label: String {
    var s = ""
    if carbonModifiers & controlKey != 0 { s += "⌃" }
    if carbonModifiers & optionKey != 0 { s += "⌥" }
    if carbonModifiers & shiftKey != 0 { s += "⇧" }
    if carbonModifiers & cmdKey != 0 { s += "⌘" }
    return s + Self.keyName(keyCode)
  }

  static func keyName(_ code: Int) -> String {
    switch code {
    case kVK_Space: return "Space"
    case kVK_Tab: return "⇥"
    case kVK_Return: return "↵"
    case kVK_Escape: return "⎋"
    case kVK_Delete: return "⌫"
    case kVK_UpArrow: return "↑"
    case kVK_DownArrow: return "↓"
    case kVK_LeftArrow: return "←"
    case kVK_RightArrow: return "→"
    default:
      // The character the key types on the current layout (falls back to the US layout's letters).
      let letters: [Int: String] = [
        kVK_ANSI_A: "A", kVK_ANSI_B: "B", kVK_ANSI_C: "C", kVK_ANSI_D: "D", kVK_ANSI_E: "E", kVK_ANSI_F: "F",
        kVK_ANSI_G: "G", kVK_ANSI_H: "H", kVK_ANSI_I: "I", kVK_ANSI_J: "J", kVK_ANSI_K: "K", kVK_ANSI_L: "L",
        kVK_ANSI_M: "M", kVK_ANSI_N: "N", kVK_ANSI_O: "O", kVK_ANSI_P: "P", kVK_ANSI_Q: "Q", kVK_ANSI_R: "R",
        kVK_ANSI_S: "S", kVK_ANSI_T: "T", kVK_ANSI_U: "U", kVK_ANSI_V: "V", kVK_ANSI_W: "W", kVK_ANSI_X: "X",
        kVK_ANSI_Y: "Y", kVK_ANSI_Z: "Z", kVK_ANSI_0: "0", kVK_ANSI_1: "1", kVK_ANSI_2: "2", kVK_ANSI_3: "3",
        kVK_ANSI_4: "4", kVK_ANSI_5: "5", kVK_ANSI_6: "6", kVK_ANSI_7: "7", kVK_ANSI_8: "8", kVK_ANSI_9: "9",
        kVK_ANSI_Period: ".", kVK_ANSI_Comma: ",", kVK_ANSI_Slash: "/", kVK_ANSI_Semicolon: ";",
      ]
      return letters[code] ?? "Taste \(code)"
    }
  }
}

/// The Carbon layer only; which shortcuts exist is the app's business (AppCore).
@MainActor
final class HotKeyCenter {
  private struct Entry {
    let shortcut: KeyShortcut
    let onKeyDown: () -> Void
    let carbonID: UInt32
    var ref: EventHotKeyRef?
  }

  private var entries: [String: Entry] = [:]
  private var idToKey: [UInt32: String] = [:]
  private var nextCarbonID: UInt32 = 0
  private var eventHandler: EventHandlerRef?
  private let signature: OSType = 0x4A45_4646  // FourCC "JEFF"
  /// Ids whose combo another app holds: Einstellungen says so.
  private(set) var refused: Set<String> = []

  /// While true every hotkey is soft-unregistered, so the recorder in Einstellungen can capture combos.
  var isPaused = false {
    didSet {
      guard isPaused != oldValue else { return }
      for key in entries.keys { if isPaused { deactivate(key) } else { activate(key) } }
    }
  }

  /// Registers `shortcut` under `id`, dropping any previous one so no combo leaks.
  func register(id: String, shortcut: KeyShortcut, onKeyDown: @escaping () -> Void) {
    unregister(id: id)
    nextCarbonID += 1
    entries[id] = Entry(shortcut: shortcut, onKeyDown: onKeyDown, carbonID: nextCarbonID, ref: nil)
    idToKey[nextCarbonID] = id
    if !isPaused { activate(id) }
  }

  func unregister(id: String) {
    guard let entry = entries.removeValue(forKey: id) else { return }
    if let ref = entry.ref { UnregisterEventHotKey(ref) }
    idToKey.removeValue(forKey: entry.carbonID)
    refused.remove(id)
  }

  private func activate(_ id: String) {
    guard var entry = entries[id], entry.ref == nil else { return }
    installEventHandlerIfNeeded()
    var ref: EventHotKeyRef?
    let error = RegisterEventHotKey(UInt32(entry.shortcut.keyCode), UInt32(entry.shortcut.carbonModifiers),
                                    EventHotKeyID(signature: signature, id: entry.carbonID), GetEventDispatcherTarget(), 0, &ref)
    // Another app may own the combo; the binding stays visible but doesn't fire.
    guard error == noErr, let ref else {
      NSLog("Jeff Launcher: could not register hotkey for %@ (OSStatus %d)", id, error)
      refused.insert(id)
      return
    }
    refused.remove(id)
    entry.ref = ref
    entries[id] = entry
  }

  private func deactivate(_ id: String) {
    guard var entry = entries[id], let ref = entry.ref else { return }
    UnregisterEventHotKey(ref)
    entry.ref = nil
    entries[id] = entry
  }

  private func installEventHandlerIfNeeded() {
    guard eventHandler == nil, let dispatcher = GetEventDispatcherTarget() else { return }
    var types = [EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))]
    InstallEventHandler(dispatcher, { @MainActor call, event, userData in hotKeyCarbonEventHandler(call, event: event, userData: userData) },
                        types.count, &types, Unmanaged.passUnretained(self).toOpaque(), &eventHandler)
  }

  fileprivate func handle(_ hotKeyID: EventHotKeyID, kind: UInt32) -> OSStatus {
    guard hotKeyID.signature == signature, let key = idToKey[hotKeyID.id], let entry = entries[key] else {
      return OSStatus(eventNotHandledErr)
    }
    guard kind == kEventHotKeyPressed else { return OSStatus(eventNotHandledErr) }
    entry.onKeyDown()
    return noErr
  }
}
