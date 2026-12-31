import AppIntents
import SwiftUI

@main
struct JeffApp: App {
  @UIApplicationDelegateAdaptor(PushDelegate.self) private var push
  @State private var store = Store()
  @State private var chat = Chat()
  @State private var live = GPTLive()
  @State private var island = LiveActivityController()
  @Environment(\.scenePhase) private var phase
  var body: some Scene {
    WindowGroup {
      if Testing.on { Color.clear } else { whole }
    }
  }
  private var whole: some View {
    RootView()
      .environment(store)
      .environment(chat)
      .environment(live)
      .tint(T.ink)
      .onAppear {
        Perf.mark("app appear"); HitchMeter.shared.start()
        Device.installCookie(); store.start(); Task { await chat.reload(store) }
        island.attach(live)
        #if DEBUG
        if let d = UserDefaults.standard.string(forKey: "JeffLiveDemo"), !d.isEmpty { live.demo(d) }
        if UserDefaults.standard.bool(forKey: "JeffOpenCalendar") { NotificationCenter.default.post(name: .jeffCalendar, object: nil) }
        #endif
      }
      // Back in front: catch up at once, the live stream may not notice it was cut for a while.
      .onChange(of: phase) { _, p in
        PushRouter.shared.foreground = p == .active
        if p == .active { Task { await store.refresh(); Push.badge(store.count); Push.presence(need: store.count); await Push.tidy() } }
        else if p == .background { Push.badge(store.count); Push.presence(need: nil) }
      }
      // The app badge is the Eingang's count (the Mac's rail and Dock show the same number); reconnects reload
      // the lists, and the count follows.
      // Not from the cached list a cold start shows first (Core/ListCache.swift): only the server's counts go out.
      .onChange(of: store.count) { _, n in if store.sessionsLoaded { Push.badge(n); Push.presence(need: n) } }
      // The watch's complication: its hat follows whether something waits (only changes go out).
      .onChange(of: store.watchNeed, initial: false) { _, n in if store.sessionsLoaded { WatchBridge.shared.face(need: n) } }
      .onChange(of: store.online) { _, on in if on { Push.badge(store.count); Push.presence(need: store.count); Task { await Push.tidy() } } }
  }
}

/// Jeff first; Eingang and Buzz one tap away at the foot, Mail in the Seitenleiste (DESIGN.md §12). The four
/// stacks stay alive side by side (each keeps its place); only the chosen one is shown and reachable.
struct RootView: View {
  @Environment(Store.self) private var store
  @Environment(GPTLive.self) private var live
  @State private var nav = AppNav()
  /// The iPad (Views/PadRoot.swift): a wide window has its own layout, a narrow one this one.
  @State private var pad = PadNav()
  @State private var width: CGFloat = 0
  @State private var wide: Bool?
  @Environment(\.horizontalSizeClass) private var size
  private var router = PushRouter.shared
  private var order = CallOrder.shared
  @Environment(\.scenePhase) private var scene
  private var wants: Bool { PadLayout.wide(pad: ChatKeep.on, regular: size == .regular, width: width) }
  var body: some View {
    Group { if wide ?? wants { PadRoot().environment(pad) } else { phone.modifier(PadNarrow(pad: pad, nav: nav)) } }
    .modifier(PadWindow(wide: wide ?? wants, pad: pad, nav: nav, width: $width))
    // Where Alex stands goes over first, then the layout changes.
    .onChange(of: wants, initial: true) { _, now in
      defer { wide = now }
      guard let was = wide, was != now else { return }
      ChatKeep.shared.swap()
      if now { pad.toPad(nav, store, openSession: router.openSession, front: ChatKeep.shared.front) }
      else { pad.toPhone(nav, router, store, openSession: router.openSession) }
    }
    .onChange(of: wide ?? wants, initial: true) { _, on in if !on { nav.follows = true } else { nav.follows = false } }
    .onReceive(NotificationCenter.default.publisher(for: .jeffAsk)) { _ in nav.ask() }
    .onReceive(NotificationCenter.default.publisher(for: .jeffSolo)) { _ in nav.tab = 0 }
    .onReceive(NotificationCenter.default.publisher(for: .jeffCalendar)) { _ in nav.calendar = true }
    #if DEBUG
    // Screenshots: `-JeffOpenTab 1|2|3` starts on Eingang, Buzz or Mail (no taps on live data); `-JeffOpenMenu
    // side|new|heute|abend|wohin` opens the Seitenleiste, puts the cursor into the field or opens that sheet (nothing is
    // sent).
    .onAppear {
      let t = UserDefaults.standard.integer(forKey: "JeffOpenTab"); if (1...3).contains(t) { nav.tab = t }
      // A wide iPad window: `-JeffPadTab 0…5`.
      if let p = UserDefaults.standard.string(forKey: "JeffPadTab").flatMap(Int.init).flatMap(PadNav.Tab.init) { pad.tab = p }
      let menu = UserDefaults.standard.string(forKey: "JeffOpenMenu") ?? ""
      switch menu {
      case "": break
      case "side": nav.side = true
      case "mac": nav.remote = true
      case "new": Task { try? await Task.sleep(for: .milliseconds(300)); nav.newSession() }
      default: Task { try? await Task.sleep(for: .seconds(1.5)); NotificationCenter.default.post(name: .jeffStartSheet, object: menu) }
      }
    }
    #endif
    // A tapped notice: its tab in front; Home opens the session, the Eingang the item (they take `pending`).
    .onChange(of: router.pending, initial: true) { _, t in
      guard let t else { return }
      nav.side = false
      nav.settings = false
      nav.tab = t.tab
      if t == .home { router.pending = nil }
    }
    // Narrow, the pane covers the place a tapped notice leads to (a change of layout sets both itself).
    .onChange(of: router.pending) { if router.pending != nil { uncover() } }
    .onChange(of: nav.go) { if nav.go != nil { uncover() } }
    .sheet(isPresented: $nav.settings) { SettingsView() }
    // The Kalender (and Planen) takes the whole screen; a session opened from it closes it (the session shows on Home).
    .fullScreenCover(isPresented: $nav.calendar) { KalenderScreen().modifier(PadNarrow(pad: pad, nav: nav, calendar: true)) }
    // The Mac's screen, on both devices; leaving it ends the connection.
    .fullScreenCover(isPresented: $nav.remote) { RemoteScreen() }
    .onChange(of: router.pending) { if router.pending != nil { nav.calendar = false; nav.remote = false } }
    // "Jeff anrufen": as soon as this window is in front (Siri's own panel is gone by then).
    .onChange(of: order.wanted && scene == .active, initial: true) { _, go in if go, order.take() { Task { await call() } } }
    // GPT Live takes the whole screen, like the web app on a phone.
    .fullScreenCover(isPresented: Binding(get: { live.phase != nil }, set: { if !$0 { live.stop() } })) { LiveFullscreen() }
    // Behind every sheet and cover: what is presented only gets what stands outside of its modifier.
    .environment(nav)
  }

  private func uncover() { if ChatKeep.on, !(wide ?? wants), !ChatKeep.shared.swapping { pad.docs.values.forEach { $0.close() } } }

  /// A conversation of its own, in no Bereich; a call that runs goes on. An open sheet closes first: under it the call's
  /// screen, and with it Auflegen, could not show.
  private func call() async {
    guard !live.inCall else { return }
    nav.side = false
    if live.phase == nil {
      let root = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first { $0.activationState == .foregroundActive }?.keyWindow?.rootViewController
      if let root, root.presentedViewController != nil {
        await withCheckedContinuation { c in root.dismiss(animated: false) { c.resume() } }
      }
      nav.settings = false
      nav.calendar = false
      nav.remote = false
    }
    live.talk(NewTarget(area: nil, project: nil), store)
  }

  private var phone: some View {
    SideFrame {
      ZStack {
        tab(0) { HomeView() }
        tab(1) { EingangView() }
        tab(2) { BuzzView() }
        tab(3) { MailView() }
      }
    }
  }

  private func tab<V: View>(_ i: Int, @ViewBuilder _ v: () -> V) -> some View {
    v()
      .environment(\.tabShown, nav.tab == i)
      .opacity(nav.tab == i ? 1 : 0)
      .allowsHitTesting(nav.tab == i)
      .accessibilityHidden(nav.tab != i)
      .zIndex(nav.tab == i ? 1 : 0)
  }
}

/// "Jeff fragen": Siri, Spotlight, the Action button or a Shortcut open Jeff's main chat with the keyboard up (as
/// "Jeffs Chat" in the Seitenleiste does).
struct AskJeffIntent: AppIntent {
  static let title: LocalizedStringResource = "Jeff fragen"
  static let openAppWhenRun = true
  @MainActor func perform() async throws -> some IntentResult {
    NotificationCenter.default.post(name: .jeffAsk, object: nil)
    return .result()
  }
}

/// "Jeff anrufen": a call at once, a conversation of its own without a Bereich. Only Siri, Kurzbefehle, Spotlight and the
/// Action button get here; the app has no link that starts a call (a web page could open one, and with it the microphone).
struct CallJeffIntent: AppIntent {
  static let title: LocalizedStringResource = "Jeff anrufen"
  static let description = IntentDescription("Startet sofort ein Gespräch mit Jeff.")
  static let openAppWhenRun = true
  @MainActor func perform() async throws -> some IntentResult {
    CallOrder.shared.call()
    return .result()
  }
}

struct JeffShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(intent: AskJeffIntent(), phrases: ["\(.applicationName) fragen", "Frag \(.applicationName)"], shortTitle: "Jeff fragen", systemImageName: "bubble.left")
    AppShortcut(intent: CallJeffIntent(), phrases: ["\(.applicationName) anrufen", "Ruf \(.applicationName) an", "Mit \(.applicationName) sprechen"], shortTitle: "Jeff anrufen", systemImageName: "phone")
  }
}
