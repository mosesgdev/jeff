// The menu behind Jeff (slides in from the left): what waits, the rooms' sessions, Buzz, Mail, and the
// earlier conversations with Jeff.
import SwiftUI

enum Route: Hashable { case eingang, sessions, buzz, mail }

struct MenuView: View {
  @Environment(Store.self) private var store
  @Environment(Chat.self) private var chat
  @Binding var open: Bool
  @Binding var route: Route?

  var chats: [Session] {
    store.sessions.filter { $0.area == nil && $0.harness == "hermes" && $0.archived != true }.sorted { $0.updatedAt > $1.updatedAt }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack(spacing: 10) {
        JeffAvatar(size: 40, mode: .idle).frame(width: 40, height: 40)
        Text("Jeff").font(T.title()).foregroundStyle(T.ink)
      }
      .padding(.bottom, 16)
      item("Eingang", "tray", .eingang, badge: store.count)
      item("Sessions", "bubble.left.and.text.bubble.right", .sessions, badge: store.braucht.count)
      item("Buzz", "number", .buzz)
      item("Mail", "envelope", .mail, badge: store.mailWaiting.count)
      Text("Gespräche").font(T.micro).foregroundStyle(T.ink3).padding(.top, 24).padding(.bottom, 4)
      ScrollView {
        VStack(alignment: .leading, spacing: 0) {
          ForEach(chats.prefix(30)) { s in
            Button { chat.open(s.id); open = false } label: {
              HStack(spacing: 8) {
                if s.needsYou { Circle().fill(T.blue).frame(width: 6, height: 6) }
                Text(s.title).lineLimit(1)
                Spacer()
              }
              .font(T.ui).foregroundStyle(s.id == chat.sessionId ? T.ink : T.ink2)
              .padding(.vertical, 9)
              .contentShape(Rectangle())
            }
          }
        }
      }
      Spacer(minLength: 0)
      Button { settingsOpen = true } label: {
        Label("Einstellungen", systemImage: "gearshape").font(T.ui).foregroundStyle(T.ink2)
      }
      .sheet(isPresented: $settingsOpen) { SettingsView() }
    }
    .padding(.horizontal, 20).padding(.top, 12).padding(.bottom, 8)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .background(T.stage)
  }
  @State private var settingsOpen = false

  private func item(_ title: String, _ icon: String, _ r: Route, badge: Int = 0) -> some View {
    Button { route = r; open = false } label: {
      HStack(spacing: 12) {
        Image(systemName: icon).frame(width: 22)
        Text(title)
        Spacer()
        if badge > 0 { Text("\(badge)").font(T.micro).foregroundStyle(T.blue) }
      }
      .font(.system(size: 16, weight: .medium)).foregroundStyle(T.ink)
      .padding(.vertical, 11)
      .contentShape(Rectangle())
    }
  }
}
