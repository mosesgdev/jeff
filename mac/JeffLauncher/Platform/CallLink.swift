// "Jeff anrufen" from the launcher, and "Auflegen" while a call runs: a distributed notification to Jeff's window
// (app/launcher.cjs callLink), which holds the one call. Never a jeff:// link: any web page could open one and with it the
// microphone; a page cannot post a notification. Jeff answers every request and tells each change, so the launcher
// always knows whether a call runs. If Jeff is not running it is started in the background, and asked again until it answers.
import AppKit

@MainActor
final class CallLink: NSObject {
  static let prefix = "dev.mosesgdev.jeff.call"
  enum Ask: String { case status, start, hangup, toggle }

  private let prefix: String
  private let changed: (Bool) -> Void
  private let say: (String) -> Void
  /// Starts Jeff without bringing it forward; nil = not installed, false = it runs already.
  private let launch: @MainActor () -> Bool?
  private let every: Duration
  private var open: Set<String> = []
  private(set) var calling = false

  init(prefix: String = CallLink.prefix, every: Duration = .milliseconds(700), changed: @escaping (Bool) -> Void, say: @escaping (String) -> Void,
       launch: @escaping @MainActor () -> Bool? = CallLink.startJeff) {
    self.prefix = prefix
    self.every = every
    self.changed = changed
    self.say = say
    self.launch = launch
    super.init()
    // At once: the launcher is never the active app, and macOS holds notifications back for inactive ones.
    DistributedNotificationCenter.default().addObserver(
      self, selector: #selector(state(_:)), name: .init("\(prefix).state"), object: nil, suspensionBehavior: .deliverImmediately)
    post(UUID().uuidString, .status)
  }

  func stop() { DistributedNotificationCenter.default().removeObserver(self) }

  /// Asks Jeff; without an answer Jeff is started and asked again (the same id: Jeff does it once).
  func ask(_ what: Ask) {
    let id = UUID().uuidString
    open.insert(id)
    post(id, what)
    guard what != .status else { return }
    Task {
      try? await Task.sleep(for: every)
      guard open.contains(id) else { return }
      // Running already but silent (busy, or a build from before the phone): only asked again.
      guard launch() != nil else {
        open.remove(id)
        return say("Jeff (neu) ist nicht installiert.")
      }
      // Jeff holds a start until its page is there (30 s); here only until Jeff itself is up.
      for _ in 0..<20 where open.contains(id) {
        post(id, what)
        try? await Task.sleep(for: every)
      }
      if open.remove(id) != nil { say("Jeff antwortet nicht. Starte Jeff einmal neu (Menü Jeff → Jeff neu starten).") }
    }
  }

  private func post(_ id: String, _ what: Ask) {
    DistributedNotificationCenter.default().postNotificationName(
      .init("\(prefix).request"), object: nil, userInfo: ["id": id, "do": what.rawValue], deliverImmediately: true)
  }

  @objc private func state(_ n: Notification) {
    guard let on = (n.userInfo?["on"] as? NSNumber)?.boolValue else { return }
    if let id = n.userInfo?["id"] as? String { open.remove(id) }
    guard on != calling else { return }
    calling = on
    changed(on)
  }

  /// Jeff's app is the one that opens jeff:// links.
  static func startJeff() -> Bool? {
    guard let link = URL(string: "jeff://"), let app = NSWorkspace.shared.urlForApplication(toOpen: link) else { return nil }
    if NSWorkspace.shared.runningApplications.contains(where: { $0.bundleURL?.standardizedFileURL == app.standardizedFileURL }) { return false }
    let c = NSWorkspace.OpenConfiguration()
    c.activates = false
    NSWorkspace.shared.openApplication(at: app, configuration: c)
    return true
  }
}
