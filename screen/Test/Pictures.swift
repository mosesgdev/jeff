// The program's window and sign as pictures, without putting anything on the screen, and the key table. Run: screen/pictures.sh <folder>
import AppKit
import Carbon.HIToolbox
import SwiftUI

@main struct Pictures {
  @MainActor static func main() {
    let out = CommandLine.arguments[1]
    _ = NSApplication.shared
    func shot(_ name: String, _ v: some View, dark: Bool = false) {
      let h = NSHostingView(rootView: v.background(Color(nsColor: .windowBackgroundColor)))
      h.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
      h.frame = CGRect(origin: .zero, size: h.fittingSize); h.layoutSubtreeIfNeeded()
      let r = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(h.frame.width * 2), pixelsHigh: Int(h.frame.height * 2), bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
      r.size = h.frame.size
      h.cacheDisplay(in: h.bounds, to: r)
      try? r.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "\(out)/\(name).png"))
    }
    let m = Model()
    shot("1-anfang", SetupView(model: m))
    m.askedCapture = true; m.input = true; shot("2-recht", SetupView(model: m), dark: true)
    m.capture = true; m.status.asks = true; m.status.code = "482 913"; shot("3-code", SetupView(model: m))
    m.status.asks = false; m.status.code = nil; m.status.pairedNow = "iPad von Alex"
    m.devices = [PairedDevice(key: Data([1]), name: "iPad von Alex", since: Date())]
    shot("4-fertig", SetupView(model: m))
    shot("5-anzeige", SignView(name: "iPad von Alex") {}.padding(20))

    // The keys, against Apple's own German and US layouts.
    var bad = 0
    func layout(_ id: String) -> KeyTable? {
      guard let l = TISCreateInputSourceList([kTISPropertyInputSourceID as String: id] as CFDictionary, true)?.takeRetainedValue() as? [TISInputSource], let s = l.first,
        let p = TISGetInputSourceProperty(s, kTISPropertyUnicodeKeyLayoutData) else { return nil }
      return KeyTable(layout: Unmanaged<CFData>.fromOpaque(p).takeUnretainedValue() as Data)
    }
    func key(_ t: KeyTable?, _ s: String, _ code: UInt16, _ shift: Bool = false, _ option: Bool = false) {
      let k = t?.stroke(s); if k != .init(code: code, shift: shift, option: option) { bad += 1; print("FALSCH", s, String(describing: k)) }
    }
    let de = layout("com.apple.keylayout.German"), us = layout("com.apple.keylayout.US")
    key(de, "z", 16); key(de, "y", 6); key(de, "Z", 16, true); key(de, "ö", 41); key(de, "ß", 27); key(de, "@", 37, false, true); key(de, "/", 26, true); key(de, " ", 49)
    key(us, "z", 6); key(us, "@", 19, true); key(us, "/", 44)
    for (s, t) in [(UInt32(0x61), "a"), (0xe4, "ä"), (0x0100_20ac, "€"), (0x0101_f600, "😀")] where KeyTable.text(s) != t { bad += 1; print("FALSCH", s) }
    if KeyTable.text(RemoteKey.returnKey) != nil || KeyTable.special(RemoteKey.function(5)) != 96 || KeyTable.modifier(RemoteModifier.option.keysym)?.flag != .maskAlternate { bad += 1; print("FALSCH Sondertasten") }
    print(bad == 0 ? "Tasten gut" : "\(bad) Fehler")
  }
}
