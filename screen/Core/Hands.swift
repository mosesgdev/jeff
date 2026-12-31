// The pointer and the keys, as events of this Mac (CGEvent). It needs "Bedienungshilfen", which Alex allows himself. What is typed is
// posted and forgotten.
import AppKit
import Carbon.HIToolbox

final class Hands: Hand, @unchecked Sendable {
  private let lock = NSLock()
  private var keys = KeyTable(), again = 0.5
  private let source = CGEventSource(stateID: .privateState)
  private var held: CGEventFlags = [], buttons: UInt8 = 0, at = CGPoint.zero
  private var down: [UInt32: UInt16] = [:]
  private var last: (t: TimeInterval, p: CGPoint, button: Int, n: Int64) = (0, .zero, -1, 0)

  @MainActor func watchKeyboard() {
    let read = { @MainActor [weak self] in let t = KeyTable.now(), a = NSEvent.doubleClickInterval; self?.lock.withLock { self?.keys = t; self?.again = a } }
    read()
    DistributedNotificationCenter.default().addObserver(forName: NSNotification.Name(kTISNotifySelectedKeyboardInputSourceChanged as String), object: nil, queue: .main) { _ in MainActor.assumeIsolated { read() } }
  }

  private func post(_ e: CGEvent?) { e?.post(tap: .cghidEventTap) }

  /// From a screen's pixels to the desk's points.
  private func place(_ screen: UInt32, _ p: CGPoint) -> CGPoint? {
    let b = CGDisplayBounds(screen)
    guard CGDisplayIsActive(screen) != 0, let m = CGDisplayCopyDisplayMode(screen), m.pixelWidth > 0 else { return nil }
    let k = CGFloat(m.width) / CGFloat(m.pixelWidth)
    return CGPoint(x: b.minX + min(max(p.x * k, 0), b.width - 1), y: b.minY + min(max(p.y * k, 0), b.height - 1))
  }

  func pointer(_ screen: UInt32, _ p: CGPoint, buttons now: UInt8) { lock.withLock { if let g = place(screen, p) { point(g, now) } } }

  private static let kinds: [(bit: UInt8, button: CGMouseButton, down: CGEventType, up: CGEventType, drag: CGEventType)] = [
    (1, .left, .leftMouseDown, .leftMouseUp, .leftMouseDragged), (4, .right, .rightMouseDown, .rightMouseUp, .rightMouseDragged),
    (2, .center, .otherMouseDown, .otherMouseUp, .otherMouseDragged),
  ]

  private func point(_ g: CGPoint, _ now: UInt8) {
    func mouse(_ t: CGEventType, _ b: CGMouseButton, _ clicks: Int64) {
      let e = CGEvent(mouseEventSource: source, mouseType: t, mouseCursorPosition: g, mouseButton: b)
      e?.flags = held
      if clicks > 0 { e?.setIntegerValueField(.mouseEventClickState, value: clicks) }
      e?.setIntegerValueField(.mouseEventDeltaX, value: Int64(g.x - at.x)); e?.setIntegerValueField(.mouseEventDeltaY, value: Int64(g.y - at.y))
      post(e)
    }
    if g != at {
      let drag = Self.kinds.first { buttons & $0.bit != 0 }
      mouse(drag?.drag ?? .mouseMoved, drag?.button ?? .left, 0)
      at = g
    }
    for k in Self.kinds where (now ^ buttons) & k.bit != 0 {
      if now & k.bit != 0 {
        let t = ProcessInfo.processInfo.systemUptime, same = last.button == Int(k.bit) && t - last.t < again && hypot(g.x - last.p.x, g.y - last.p.y) < 5
        last = (t, g, Int(k.bit), same ? last.n + 1 : 1)
        mouse(k.down, k.button, last.n)
      } else { mouse(k.up, k.button, max(1, last.n)) }
    }
    buttons = now
  }

  func scroll(_ screen: UInt32, _ p: CGPoint, dx: Int, dy: Int, phase: UInt8, momentum: UInt8) {
    lock.withLock {
      if let g = place(screen, p), g != at { point(g, buttons) }
      // The device counts in the screen's pixels, the Mac in points.
      let k = CGDisplayCopyDisplayMode(screen).map { Double($0.pixelWidth) / Double(max($0.width, 1)) } ?? 1
      guard let e = CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 2, wheel1: Int32((Double(dy) / k).rounded()), wheel2: Int32((Double(dx) / k).rounded()), wheel3: 0) else { return }
      e.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
      e.setIntegerValueField(.scrollWheelEventScrollPhase, value: Int64(phase))
      e.setIntegerValueField(.scrollWheelEventMomentumPhase, value: Int64(momentum))
      e.flags = held
      post(e)
    }
  }

  func key(_ keysym: UInt32, down on: Bool) { lock.withLock { press(keysym, on) } }

  private func press(_ keysym: UInt32, _ on: Bool) {
    if let m = KeyTable.modifier(keysym) {
      if on { held.insert(m.flag) } else { held.remove(m.flag) }
      let e = CGEvent(keyboardEventSource: source, virtualKey: m.code, keyDown: on)
      e?.type = .flagsChanged; e?.flags = held
      down[keysym] = on ? m.code : nil
      return post(e)
    }
    let text = KeyTable.text(keysym), stroke = text.flatMap { keys.stroke($0) }
    guard let code = KeyTable.special(keysym) ?? stroke?.code ?? (text == nil ? nil : 0) else { return }
    let e = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: on)
    var f = e?.flags ?? []
    f.formUnion(held)
    if stroke?.shift == true { f.insert(.maskShift) }
    if stroke?.option == true { f.insert(.maskAlternate) }
    e?.flags = f
    // Written out as well, so a character this layout does not have still arrives. With ⌘ or ⌃ the key itself counts.
    if let text, !held.contains(.maskCommand), !held.contains(.maskControl), !held.contains(.maskAlternate) {
      let u = Array(text.utf16); e?.keyboardSetUnicodeString(stringLength: u.count, unicodeString: u)
    }
    down[keysym] = on ? code : nil
    post(e)
  }

  func letGo() {
    lock.withLock {
      if buttons != 0 { point(at, 0) }
      for k in down.keys.sorted() { press(k, false) }
      down = [:]; held = []
    }
  }
}
