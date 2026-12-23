// Jeff's window opens the launcher (the navbar's search field; app/launcher.cjs is the other end): a distributed
// notification asks, this answers with the same id. A URL scheme would let any web page open the panel; a page cannot
// post a notification. "status" only answers (is a launcher there, and with which shortcut), "open" shows the panel.
import Foundation

@MainActor
final class ShellLink: NSObject {
  static let prefix = "dev.mosesgdev.jeff.launcher"
  private let prefix: String
  private let shortcut: () -> String
  private let open: () -> Void

  /// `shortcut`: what the search field shows, "" when another app holds the launcher's shortcut.
  init(prefix: String = ShellLink.prefix, shortcut: @escaping () -> String, open: @escaping () -> Void) {
    self.prefix = prefix
    self.shortcut = shortcut
    self.open = open
    super.init()
    // At once: the launcher is never the active app, and macOS holds notifications back for inactive ones.
    DistributedNotificationCenter.default().addObserver(
      self, selector: #selector(request(_:)), name: .init("\(prefix).request"), object: nil, suspensionBehavior: .deliverImmediately)
  }

  func stop() { DistributedNotificationCenter.default().removeObserver(self) }

  @objc private func request(_ n: Notification) {
    guard let id = n.userInfo?["id"] as? String, let what = n.userInfo?["do"] as? String, what == "open" || what == "status" else { return }
    if what == "open" { open() }
    DistributedNotificationCenter.default().postNotificationName(
      .init("\(prefix).answer"), object: nil, userInfo: ["id": id, "shortcut": shortcut()], deliverImmediately: true)
  }
}
