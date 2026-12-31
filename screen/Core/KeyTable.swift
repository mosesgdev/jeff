// From what Jeff sends (X11 keysyms, Core/RemoteKey.swift) to the Mac's keys, for the keyboard layout that is on right now.
import Carbon.HIToolbox
import CoreGraphics
import Foundation

struct KeyTable: Sendable {
  struct Stroke: Equatable, Sendable { let code: UInt16; let shift: Bool; let option: Bool }
  private var letters: [String: Stroke] = [:]

  /// On the main thread: the keyboard layout is only to be had there.
  @MainActor static func now() -> KeyTable {
    guard let s = TISCopyCurrentKeyboardLayoutInputSource()?.takeRetainedValue(), let p = TISGetInputSourceProperty(s, kTISPropertyUnicodeKeyLayoutData) else { return KeyTable() }
    return KeyTable(layout: Unmanaged<CFData>.fromOpaque(p).takeUnretainedValue() as Data)
  }
  init() {}
  init(layout: Data) {
    layout.withUnsafeBytes { raw in
      guard let l = raw.bindMemory(to: UCKeyboardLayout.self).baseAddress else { return }
      // Plain first: the simplest way to a character wins. Keys 65 and up are the number pad and the like.
      for (shift, option) in [(false, false), (true, false), (false, true), (true, true)] {
        for code in UInt16(0)..<UInt16(65) {
          var dead: UInt32 = 0, n = 0, out = [UniChar](repeating: 0, count: 4)
          let m = UInt32(((shift ? shiftKey : 0) | (option ? optionKey : 0)) >> 8 & 0xff)
          guard UCKeyTranslate(l, code, UInt16(kUCKeyActionDown), m, UInt32(LMGetKbdType()), 0, &dead, 4, &n, &out) == noErr, dead == 0, n > 0 else { continue }
          let s = String(utf16CodeUnits: out, count: n)
          if letters[s] == nil { letters[s] = Stroke(code: code, shift: shift, option: option) }
        }
      }
    }
  }

  func stroke(_ s: String) -> Stroke? { letters[s] }

  static func text(_ keysym: UInt32) -> String? {
    let v = keysym >= 0x0100_0000 ? keysym & 0x00ff_ffff : keysym
    guard keysym >= 0x0100_0000 || (0x20...0x7e).contains(keysym) || (0xa0...0xff).contains(keysym), v >= 0x20, let u = Unicode.Scalar(v) else { return nil }
    return String(Character(u))
  }

  static func special(_ keysym: UInt32) -> UInt16? {
    switch keysym {
    case RemoteKey.backspace: 51
    case RemoteKey.tab: 48
    case RemoteKey.returnKey: 36
    case RemoteKey.escape: 53
    case RemoteKey.home: 115
    case RemoteKey.end: 119
    case RemoteKey.pageUp: 116
    case RemoteKey.pageDown: 121
    case RemoteKey.left: 123
    case RemoteKey.right: 124
    case RemoteKey.down: 125
    case RemoteKey.up: 126
    case RemoteKey.forwardDelete: 117
    case RemoteKey.function(1)...RemoteKey.function(20):
      [122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111, 105, 107, 113, 106, 64, 79, 80, 90][Int(keysym - RemoteKey.function(1))]
    default: nil
    }
  }

  static func modifier(_ keysym: UInt32) -> (code: UInt16, flag: CGEventFlags)? {
    switch keysym {
    case 0xffeb, 0xffec: (55, .maskCommand)
    case 0xffe7, 0xffe8, 0xffe9, 0xffea: (58, .maskAlternate)
    case 0xffe3, 0xffe4: (59, .maskControl)
    case 0xffe1, 0xffe2: (56, .maskShift)
    default: nil
    }
  }
}
