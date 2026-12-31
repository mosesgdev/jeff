// The iPhone's app is upright only (DESIGN.md §12); the Mac's wide screen may also be held sideways.
import UIKit

@MainActor enum RemoteTurn {
  private(set) static var free = false
  static var mask: UIInterfaceOrientationMask {
    UIDevice.current.userInterfaceIdiom == .pad ? .all : free ? .allButUpsideDown : .portrait
  }
  static func set(_ on: Bool) {
    guard UIDevice.current.userInterfaceIdiom == .phone, free != on else { return }
    free = on
    for s in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }) {
      for w in s.windows { var c = w.rootViewController; while let v = c { v.setNeedsUpdateOfSupportedInterfaceOrientations(); c = v.presentedViewController } }
      if !on { s.requestGeometryUpdate(.iOS(interfaceOrientations: .portrait)) { _ in } }
    }
  }
}
