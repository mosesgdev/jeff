import SwiftUI

@main
struct JeffApp: App {
  @State private var store = Store()
  var body: some Scene {
    WindowGroup {
      RootView()
        .environment(store)
        .tint(T.ink)
        .onAppear { store.start() }
    }
  }
}

struct RootView: View {
  @Environment(Store.self) private var store
  var body: some View {
    TabView {
      Tab("Eingang", systemImage: "tray") { EingangView() }
        .badge(store.count)
      Tab("Sessions", systemImage: "bubble.left.and.text.bubble.right") { SessionsView() }
      Tab("Buzz", systemImage: "number") { BuzzView() }
      Tab("Mail", systemImage: "envelope") { MailView() }
    }
  }
}
