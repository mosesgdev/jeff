// The Apple Pencil on the iPad: the tip clicks and drags, hovering moves the Mac's pointer (UI/PointerInput.swift, the same
// recognizer), a double tap or squeeze is a right click. While the tip is down the hand on the glass does nothing. The Mac
// gets a place and a button, no pressure and no tilt: its Screen Sharing has no way in for them.
import UIKit

extension RemoteCanvasView: UIPencilInteractionDelegate {
  func installPencil() {
    let i = UIPencilInteraction(); i.delegate = self
    addInteraction(i)
  }

  override func pencilBegan(_ t: UITouch) { pencilDown(at: t.preciseLocation(in: self), time: t.timestamp) }
  /// All points since the last frame (the Pencil measures more often than the screen draws).
  override func pencilMoved(_ t: UITouch, _ e: UIEvent?) { pencilWent(Self.places(t, e, in: self)) }
  override func pencilEnded(_ t: UITouch, _ e: UIEvent?) { pencilUp(Self.places(t, e, in: self), time: t.timestamp) }
  override func pencilCancelled(_ t: UITouch) { dropPencil(at: t.timestamp) }

  private static func places(_ t: UITouch, _ e: UIEvent?, in v: UIView) -> [CGPoint] {
    let all = e?.coalescedTouches(for: t) ?? []
    return (all.isEmpty ? [t] : all).map { $0.preciseLocation(in: v) }
  }

  func pencilInteraction(_: UIPencilInteraction, didReceiveTap tap: UIPencilInteraction.Tap) {
    guard UIPencilInteraction.preferredTapAction != .ignore else { return }
    secondary(at: tap.hoverPose?.location)
  }
  func pencilInteraction(_: UIPencilInteraction, didReceiveSqueeze squeeze: UIPencilInteraction.Squeeze) {
    guard squeeze.phase == .ended, UIPencilInteraction.preferredSqueezeAction != .ignore else { return }
    secondary(at: squeeze.hoverPose?.location)
  }
}
