// The watch's state: what waits for Alex, as the iPhone last said. Old data is never shown as current: a failed
// reload empties the list and says why. Reloads when the app comes to the front and when the iPhone comes back.
import Foundation
import WidgetKit

enum Complication {
  static let kind = "JeffFace"
  static func reload() { WidgetCenter.shared.reloadTimelines(ofKind: kind) }
}

@MainActor @Observable
final class WatchModel {
  enum Phase: Equatable { case loading, ready, failed(String) }
  var phase: Phase = .loading
  var items: [WatchItem] = []
  private var loading = false
  private let link = PhoneLink.shared

  var need: Bool { !items.isEmpty }

  func reload() async {
    guard !loading else { return }
    loading = true
    defer { loading = false }
    if items.isEmpty, phase != .ready { phase = .loading }
    switch await link.send(.snapshot) {
    case .snapshot(let s):
      items = s.items
      phase = .ready
      link.apply(FaceStore.Face(need: !s.items.isEmpty, at: s.at))
    case .failed(let m), .unclear(let m):
      items = []
      phase = .failed(m)
    default:
      items = []
      phase = .failed("Das iPhone hat unverständlich geantwortet.")
    }
  }

  /// After a decision: the item leaves at once (the server confirmed), the next reload brings the truth.
  func settled(_ id: String) {
    items.removeAll { $0.id == id }
    link.apply(FaceStore.Face(need: !items.isEmpty, at: Date().timeIntervalSince1970 * 1000))
  }
}
