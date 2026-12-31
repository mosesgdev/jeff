// A mouse or trackpad on the iPad: the Mac's pointer follows it, its buttons are real presses, two fingers scroll and
// pinch. Finger touches never come here. The way of doing it follows DuoRemote (MIT, © 2026 Iestyn Lloyd-Wilkins).
import UIKit

extension RemoteCanvasView: UIPointerInteractionDelegate {
  func installPointer() {
    addGestureRecognizer(UIHoverGestureRecognizer(target: self, action: #selector(hovered)))
    let scroll = UIPanGestureRecognizer(target: self, action: #selector(scrolled))
    scroll.allowedScrollTypesMask = .all
    scroll.allowedTouchTypes = [] // scroll events only
    addGestureRecognizer(scroll)
    let pinch = UIPinchGestureRecognizer(target: self, action: #selector(pinched))
    pinch.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.indirectPointer.rawValue)]
    addGestureRecognizer(pinch)
    addInteraction(UIPointerInteraction(delegate: self))
  }

  /// Over the picture there is only the Mac's own pointer.
  func pointerInteraction(_: UIPointerInteraction, styleFor _: UIPointerRegion) -> UIPointerStyle? { .hidden() }

  @objc private func hovered(_ g: UIHoverGestureRecognizer) {
    if g.state == .began || g.state == .changed { point(at: g.location(in: self)) }
  }
  @objc private func scrolled(_ g: UIPanGestureRecognizer) {
    switch g.state {
    case .began: perform(.scrollBegan(g.location(in: self)), on: .trackpad)
    case .changed: perform(.scrollMoved(g.translation(in: self)), on: .trackpad); g.setTranslation(.zero, in: self)
    case .ended: perform(.scrollEnded(velocity: g.velocity(in: self)), on: .trackpad)
    case .cancelled, .failed: perform(.scrollEnded(velocity: .zero), on: .trackpad)
    default: break
    }
  }
  @objc private func pinched(_ g: UIPinchGestureRecognizer) {
    switch g.state {
    case .began: perform(.pinchBegan(g.location(in: self)), on: .touch)
    case .changed: perform(.pinchMoved(scale: g.scale, center: g.location(in: self)), on: .touch)
    case .ended, .cancelled, .failed: perform(.pinchEnded, on: .touch)
    default: break
    }
  }

  override func pointerPressed(_ t: UITouch, _ e: UIEvent?) {
    point(at: t.location(in: self))
    let flags = e?.modifierFlags ?? []
    button(e?.buttonMask.contains(.secondary) == true ? 4 : 1, with: RemoteModifier.of(flags))
  }
  override func pointerMoved(_ t: UITouch) { point(at: t.location(in: self)) }
  override func pointerReleased(_ t: UITouch) { point(at: t.location(in: self)); button(0) }
}

extension RemoteModifier {
  static func of(_ f: UIKeyModifierFlags) -> [RemoteModifier] {
    ([(.command, .command), (.option, .alternate), (.control, .control), (.shift, .shift)] as [(RemoteModifier, UIKeyModifierFlags)]).filter { f.contains($0.1) }.map(\.0)
  }
}
