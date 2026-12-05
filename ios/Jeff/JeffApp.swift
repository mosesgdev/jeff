import AppIntents
import SwiftUI

@main
struct JeffApp: App {
  @State private var store = Store()
  @State private var chat = Chat()
  var body: some Scene {
    WindowGroup {
      RootView()
        .environment(store)
        .environment(chat)
        .tint(T.ink)
        .onAppear { store.start(); Task { await chat.reload() } }
    }
  }
}

/// Jeff first, everything else behind the menu that slides in from the left.
struct RootView: View {
  @Environment(Store.self) private var store
  @State private var menu = false
  @State private var route: Route?
  @GestureState private var drag: CGFloat = 0

  var body: some View {
    GeometryReader { geo in
      let width = min(geo.size.width * 0.82, 340)
      let shown = menu ? width : 0
      let x = max(0, min(width, shown + drag))
      ZStack(alignment: .leading) {
        NavigationStack {
          HomeView(menu: $menu, route: $route)
            .navigationBarHidden(true)
            .navigationDestination(item: $route) { r in
              switch r {
              case .eingang: EingangView()
              case .sessions: SessionsView()
              case .buzz: BuzzView()
              case .mail: MailView()
              }
            }
        }
        .offset(x: x)
        .overlay {
          if x > 0 { Color.black.opacity(0.25 * x / width).ignoresSafeArea().offset(x: x).onTapGesture { withAnimation(.snappy) { menu = false } } }
        }
        MenuView(open: $menu, route: $route)
          .frame(width: width)
          .offset(x: x - width)
      }
      .gesture(
        DragGesture(minimumDistance: 20)
          .updating($drag) { v, s, _ in
            guard route == nil, abs(v.translation.width) > abs(v.translation.height) else { return }
            if !menu && v.startLocation.x > 40 { return }
            s = v.translation.width
          }
          .onEnded { v in
            guard route == nil else { return }
            if !menu && v.startLocation.x > 40 { return }
            withAnimation(.snappy) { menu = (menu ? width : 0) + v.translation.width > width / 2 }
          }
      )
      .animation(.snappy, value: menu)
    }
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
