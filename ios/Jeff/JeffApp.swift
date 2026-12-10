import AppIntents
import SwiftUI

@main
struct JeffApp: App {
  @State private var store = Store()
  @State private var chat = Chat()
  @State private var live = GPTLive()
  @Environment(\.scenePhase) private var phase
  var body: some Scene {
    WindowGroup {
      RootView()
        .environment(store)
        .environment(chat)
        .environment(live)
        .tint(T.ink)
        .onAppear { Device.installCookie(); store.start(); Task { await chat.reload() } }
        // Back in front: catch up at once, the live stream may not notice it was cut for a while.
        .onChange(of: phase) { _, p in if p == .active { Task { await store.refresh() } } }
    }
  }
}

/// Jeff first; Eingang, Buzz and Mail one tap away in the glass tab bar (kept instead of Buzz's floating bar, DESIGN.md 12).
struct RootView: View {
  @Environment(Store.self) private var store
  @Environment(GPTLive.self) private var live
  @State private var tab = 0
  var body: some View {
    TabView(selection: $tab) {
      Tab("Jeff", image: "JeffMark", value: 0) { HomeView() }
      Tab("Eingang", systemImage: "tray", value: 1) { EingangView() }.badge(store.count)
      Tab("Buzz", systemImage: "number", value: 2) { BuzzView() }
      Tab("Mail", systemImage: "envelope", value: 3) { MailView() }
    }
    .onReceive(NotificationCenter.default.publisher(for: .jeffAsk)) { _ in tab = 0 }
    .onReceive(NotificationCenter.default.publisher(for: .jeffSolo)) { _ in tab = 0 }
    // GPT Live takes the whole screen, like the web app on a phone.
    .fullScreenCover(isPresented: Binding(get: { live.phase != nil }, set: { if !$0 { live.stop() } })) { LiveFullscreen() }
  }
}

/// "Jeff fragen": Siri, Spotlight, the Action button or a Shortcut open Jeff with the keyboard up.
struct AskJeffIntent: AppIntent {
  static let title: LocalizedStringResource = "Jeff fragen"
  static let openAppWhenRun = true
  @MainActor func perform() async throws -> some IntentResult {
    NotificationCenter.default.post(name: .jeffAsk, object: nil)
    return .result()
  }
}

struct JeffShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(intent: AskJeffIntent(), phrases: ["\(.applicationName) fragen", "Frag \(.applicationName)"], shortTitle: "Jeff fragen", systemImageName: "bubble.left")
  }
}
