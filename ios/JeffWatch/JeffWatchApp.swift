// Jeff on the Apple Watch (embedded in the iPhone app, no store entry of its own). Braucht dich, Entscheiden and
// Jeff fragen (a voice call, Call/); everything goes through the iPhone (PhoneLink). The complication is the widget extension
// JeffWatchWidget; its tap opens this list.
import SwiftUI
import UserNotifications
import WatchConnectivity
import WatchKit

@main
struct JeffWatchApp: App {
  @WKApplicationDelegateAdaptor(WatchDelegate.self) private var delegate
  @State private var model = WatchModel()
  @State private var path: [Route] = []
  @Environment(\.scenePhase) private var phase

  var body: some Scene {
    WindowGroup {
      NavigationStack(path: $path) {
        ListScreen(path: $path)
          .navigationDestination(for: Route.self) { r in
            switch r {
            case .item(let it): DecideScreen(item: it)
            case .call: CallScreen()
            #if DEBUG
            case .faces: FaceGallery()
            #endif
            }
          }
      }
      .environment(model)
      .tint(.white)
      .task {
        PhoneLink.shared.onReachable = {
          Task { await model.reload() }
          CallReports.flush()
        }
        #if DEBUG
        path = WatchDemo.startPath()
        #endif
        await model.reload()
        // A call's report still waiting (also one left by a crash): to the server's log.
        CallReports.flush()
      }
      #if DEBUG
      .onChange(of: model.items) { _, items in if let p = WatchDemo.autoPath(items) { path = p } }
      #endif
      // In front again: what waits now, never the list from before.
      .onChange(of: phase) { _, p in
        if CallModel.shared.phase.live { CallDiag.mark("scene \(p == .active ? "active" : p == .inactive ? "inactive" : "background")") }
        if p == .active { Task { await model.reload() } }
        // A call never goes on unseen (and never keeps a voice session running): in the background it hangs up.
        if p == .background { CallModel.shared.leave() }
      }
      // The complication's tap: the list.
      .onOpenURL { _ in path = [] }
    }
  }
}

final class WatchDelegate: NSObject, WKApplicationDelegate, UNUserNotificationCenterDelegate {
  func applicationDidFinishLaunching() {
    // A call the last run never ended (a crash) leaves its report for the server; then the crash handlers.
    CallDiag.recover()
    CallDiag.installCrashHandlers()
    Task { @MainActor in PhoneLink.shared.activate() }
    let center = UNUserNotificationCenter.current()
    center.delegate = self
    // The iPhone's categories, so a notice mirrored here keeps Antworten / Freigeben / Ablehnen. No push
    // registration on the watch: notices come only mirrored from the iPhone, never twice.
    center.setNotificationCategories(PushAction.categories)
  }

  /// The complication transfer may wake the app in the background: finish once WatchConnectivity has delivered.
  func handle(_ tasks: Set<WKRefreshBackgroundTask>) {
    for t in tasks {
      if let wc = t as? WKWatchConnectivityRefreshBackgroundTask {
        Task { @MainActor in
          PhoneLink.shared.activate()
          for _ in 0..<20 where WCSession.default.hasContentPending { try? await Task.sleep(for: .milliseconds(500)) }
          wc.setTaskCompletedWithSnapshot(false)
        }
      } else {
        t.setTaskCompletedWithSnapshot(false)
      }
    }
  }

  nonisolated func userNotificationCenter(_: UNUserNotificationCenter, willPresent _: UNNotification) async -> UNNotificationPresentationOptions {
    [.banner, .list, .sound]
  }

  /// An action chosen on a notice on the watch: the iPhone runs it (the same call as its own notice action).
  nonisolated func userNotificationCenter(_: UNUserNotificationCenter, didReceive r: UNNotificationResponse) async {
    let action = r.actionIdentifier
    let info = r.notification.request.content.userInfo
    guard PushAction.all.contains(action), let session = info["sessionId"] as? String, !session.isEmpty else { return }
    let text = (r as? UNTextInputNotificationResponse)?.userText ?? ""
    // One id per notice and action: a repeat is run once on the iPhone.
    let id = "notice|\(r.notification.request.identifier)|\(action)|\(WatchSend.hash(text))"
    let out = await PhoneLink.shared.send(.notice(id: id, session: session, action: action, text: text, via: info["reply"] as? String))
    switch out {
    case .ok: return
    case .failed(let m), .unclear(let m):
      let c = UNMutableNotificationContent()
      c.title = "Nicht angekommen"
      c.body = "\(action == PushAction.reply ? "Deine Antwort" : action == PushAction.allow ? "Die Freigabe" : "Die Ablehnung"): \(m)"
      c.threadIdentifier = session
      try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "fail-\(UUID())", content: c, trigger: nil))
    default: return
    }
  }
}
