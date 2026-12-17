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

@MainActor @Observable final class PushRouter {
  static let shared = PushRouter()
  /// A tapped notice the views have not opened yet (set before the views exist on a cold start).
  var pending: PushTarget?
  /// The session on screen (SessionView), so a notice about it is not shown while Alex reads it.
  var openSession: String?
  var foreground = false
}

@MainActor enum Push {
  /// The app badge: the Eingang's count (the same number as on the Mac's rail and Dock).
  static func badge(_ n: Int) {
    UNUserNotificationCenter.current().setBadgeCount(max(0, n)) { _ in }
  }

  /// Where Alex is, for the server's "open in front" rule and the badge on the other devices.
  static func presence(need: Int?) {
    let r = PushRouter.shared
    var body: [String: any Sendable] = ["device": "iphone", "fg": r.foreground, "session": r.openSession ?? ""]
    if let need { body["need"] = need }
    Task { try? await API.post("/api/notify/presence", body) }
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
    Task { @MainActor in
      guard (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) == true else { return }
      // The Simulator has no real APNs: `xcrun simctl push` delivers there without a token.
      #if !targetEnvironment(simulator)
      UIApplication.shared.registerForRemoteNotifications()
      #endif
    }
    return true
  }

  func application(_: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
    Push.register(token)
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
    let target = PushTarget.of(r.notification.request.content.userInfo)
    pushLog.notice("tap: \(String(describing: target), privacy: .public)")
    Task { @MainActor in
      PushRouter.shared.pending = target
      done()
    }
  }
}
