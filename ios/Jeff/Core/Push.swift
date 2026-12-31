// Push from Jeff's server (APNs): the same notices as the Mac (server/notify, PRODUCT.md "Benachrichtigungen").
// The phone registers for remote notifications and hands its token to /api/push/register; a tap leads into the
// shared session view (or the Eingang item); the app badge is the Eingang's "Braucht dich" count, also set on
// coming to the front and on reconnect. The phone also says where Alex is (/api/notify/presence): a session he has
// open in front is not notified on any device.
import SwiftUI
import UIKit
import UserNotifications
import os

let pushLog = Logger(subsystem: "dev.mosesgdev.jeff", category: "push")

/// Where a tap on a notice leads.
enum PushTarget: Equatable, Sendable {
  case session(String)
  case item(String)
  case home

  /// From the push's userInfo: `sessionId` first (the session view, whichever way it came in), then `itemId`.
  static func of(_ info: [AnyHashable: Any]) -> PushTarget {
    if let s = info["sessionId"] as? String, !s.isEmpty { return .session(s) }
    if let i = info["itemId"] as? String, !i.isEmpty { return .item(i) }
    return .home
  }

  /// The tab it opens: Jeff (0) for a session or a summary, Eingang (1) for an item.
  var tab: Int {
    if case .item = self { return 1 }
    return 0
  }

  var session: String? {
    if case .session(let id) = self { return id }
    return nil
  }
}

/// An action taken right in the notice, without opening the app: a text reply into the session, or Freigeben /
/// Ablehnen. Identifiers, categories and the request are shared with the watch (Shared/Watch/NoticeActions.swift).
extension PushAction {
  /// Runs it against the server; throws when it did not arrive. An open question gone meanwhile (a restart):
  /// the words go in as the next message.
  static func perform(session: String, action: String, text: String, via: String?) async throws {
    guard let r = request(session: session, action: action, text: text, via: via) else { return }
    do {
      try await API.post(r.path, r.body)
    } catch {
      if action == reply, via == "answer", let s = request(session: session, action: action, text: text, via: "send"), (try? await API.post(s.path, s.body)) != nil { return }
      throw error
    }
  }

  /// Runs the action (authenticated like the app: the device cookie). A failure says so in a local notice.
  static func run(session: String, action: String, text: String, via: String?) async {
    do {
      try await perform(session: session, action: action, text: text, via: via)
    } catch {
      let c = UNMutableNotificationContent()
      c.title = "Nicht angekommen"
      c.body = "\(action == reply ? "Deine Antwort" : action == allow ? "Die Freigabe" : "Die Ablehnung") ging nicht an die Session: \(error.localizedDescription)"
      c.sound = .default
      c.threadIdentifier = session
      try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "fail-\(UUID())", content: c, trigger: nil))
    }
  }
}

@MainActor @Observable final class PushRouter {
  static let shared = PushRouter()
  /// A tapped notice the views have not opened yet (set before the views exist on a cold start).
  var pending: PushTarget?
  /// The session on screen (SessionView), so a notice about it is not shown while Alex reads it.
  private(set) var openSession: String?
  private var views: [String: Int] = [:]
  func opened(_ id: String) { views[id, default: 0] += 1; openSession = id }
  /// true = it is not on screen any more. An iPad window that changes its layout shows the new page of a session before
  /// the old one goes.
  func closed(_ id: String) -> Bool {
    let n = (views[id] ?? 1) - 1
    views[id] = n > 0 ? n : nil
    guard n <= 0, openSession == id else { return false }
    openSession = nil
    return true
  }
  var foreground = false
}

@MainActor enum Push {
  /// The app badge: the Eingang's count (the same number as on the Mac's rail and Dock).
  static func badge(_ n: Int) {
    UNUserNotificationCenter.current().setBadgeCount(max(0, n)) { _ in }
  }

  /// Where Alex is, for the server's "open in front" rule and the badge on the other devices. The server keeps one
  /// place per `device`: iPhone and iPad each say their own.
  static func presence(need: Int?) {
    let r = PushRouter.shared
    var body: [String: any Sendable] = ["device": Device.kind.lowercased(), "fg": r.foreground, "session": r.openSession ?? ""]
    if let need { body["need"] = need }
    Task { try? await API.post("/api/notify/presence", body) }
  }

  /// Notices that are over go away by themselves (Alex, 19 Dec): every delivered notice of Jeff's that the server
  /// no longer lists as open (answered here or on the Mac, seen, done) is removed. From a silent push (`open`), on
  /// coming to the front and on reconnect. Notices from before `noticeId` existed are old: they go too. The local
  /// "Nicht angekommen" notes (fail-…) stay.
  static func tidy(open: [String]) async {
    let keep = Set(open)
    let center = UNUserNotificationCenter.current()
    let gone = await center.deliveredNotifications().filter { n in
      if n.request.identifier.hasPrefix("fail-") { return false }
      guard let id = n.request.content.userInfo["noticeId"] as? String else { return true }
      return !keep.contains(id)
    }.map(\.request.identifier)
    if !gone.isEmpty {
      center.removeDeliveredNotifications(withIdentifiers: gone)
      pushLog.notice("tidy: \(gone.count) removed")
    }
  }

  static func tidy() async {
    struct Open: Decodable { let ids: [String] }
    if let r = try? await API.get("/api/notify/open", as: Open.self) { await tidy(open: r.ids) }
  }

  static func register(_ token: Data) {
    let hex = token.map { String(format: "%02x", $0) }.joined()
    #if DEBUG
    let env = "sandbox"
    #else
    let env = "production"
    #endif
    Task { try? await API.post("/api/push/register", ["token": hex, "env": env, "name": UIDevice.current.name]) }
  }
}

final class PushDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
  func application(_ app: UIApplication, didFinishLaunchingWithOptions _: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    let center = UNUserNotificationCenter.current()
    center.delegate = self
    center.setNotificationCategories(PushAction.categories)
    // A reply from the lock screen launches the app in the background: it must be paired before the first call.
    Device.installCookie()
    // The Apple Watch asks through this phone (Core/WatchBridge.swift); it may be what launched the app.
    WatchBridge.shared.activate()
    #if DEBUG
    // Screenshots: `-JeffNoAsk YES` keeps the system's question away.
    if UserDefaults.standard.bool(forKey: "JeffNoAsk") { return true }
    #endif
    Task { @MainActor in
      guard (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) == true else { return }
      // The Simulator has no real APNs: `xcrun simctl push` delivers there without a token.
      #if !targetEnvironment(simulator)
      UIApplication.shared.registerForRemoteNotifications()
      #endif
    }
    return true
  }

  /// The iPhone stays upright, but for the Mac's screen (Remote/UI/RemoteTurn.swift).
  func application(_: UIApplication, supportedInterfaceOrientationsFor _: UIWindow?) -> UIInterfaceOrientationMask { RemoteTurn.mask }

  func application(_: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
    Push.register(token)
  }

  /// The server's silent push when notices are over (the list still open; the rest is removed), and every notice
  /// (it carries content-available): the watch's complication hears whether something still waits.
  func application(_: UIApplication, didReceiveRemoteNotification info: [AnyHashable: Any]) async -> UIBackgroundFetchResult {
    let open = info["open"] as? [String]
    if let open { await Push.tidy(open: open) }
    await WatchBridge.shared.refreshFace()
    return open == nil ? .noData : .newData
  }

  func application(_: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
    print("[push] no token: \(error.localizedDescription)")
  }

  /// In front: a notice about the session on screen stays quiet (the server already skips it; this covers the
  /// moment in between). Others show as a banner with sound.
  nonisolated func userNotificationCenter(_: UNUserNotificationCenter, willPresent n: UNNotification, withCompletionHandler done: @escaping @Sendable (UNNotificationPresentationOptions) -> Void) {
    let target = PushTarget.of(n.request.content.userInfo)
    Task { @MainActor in
      if let s = target.session, s == PushRouter.shared.openSession { done([.badge]) } else { done([.banner, .list, .sound, .badge]) }
    }
  }

  nonisolated func userNotificationCenter(_: UNUserNotificationCenter, didReceive r: UNNotificationResponse, withCompletionHandler done: @escaping @Sendable () -> Void) {
    let info = r.notification.request.content.userInfo
    let target = PushTarget.of(info)
    let action = r.actionIdentifier
    if [PushAction.reply, PushAction.allow, PushAction.deny].contains(action), let session = target.session {
      let text = (r as? UNTextInputNotificationResponse)?.userText ?? ""
      let via = info["reply"] as? String
      pushLog.notice("action \(action, privacy: .public)")
      Task {
        await PushAction.run(session: session, action: action, text: text, via: via)
        done()
      }
      return
    }
    pushLog.notice("tap: \(String(describing: target), privacy: .public)")
    Task { @MainActor in
      PushRouter.shared.pending = target
      done()
    }
  }
}
