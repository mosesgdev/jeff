// The first screen: Jeff himself. Open the app and talk to him; everything else sits behind the menu.
import SwiftUI

struct HomeView: View {
  @Environment(Store.self) private var store
  @Environment(Chat.self) private var chat
  @Binding var menu: Bool
  @Binding var route: Route?
  @State private var text = ""
  @FocusState private var typing: Bool

  var session: Session? { chat.sessionId.flatMap { id in store.sessions.first { $0.id == id } } }

  var mode: JeffMode {
    if chat.sending || session?.state == .running { return .work }
    if store.count > 0 && chat.lines.isEmpty { return .need }
    return .idle
  }

  var body: some View {
    VStack(spacing: 0) {
      bar
      if chat.lines.isEmpty { hero } else { transcript }
      Composer(text: $text, placeholder: "Frag Jeff", busy: chat.sending, focus: $typing) {
        let t = text
        text = ""
        Task { await chat.send(t, store: store) }
      }
    }
    .background(T.ground)
    .onChange(of: session?.stateAt) { Task { await chat.reload() } }
    .onReceive(NotificationCenter.default.publisher(for: .jeffAsk)) { _ in typing = true }
  }

  private var bar: some View {
    HStack {
      Button { menu = true } label: {
        Image(systemName: "line.3.horizontal").font(.system(size: 18, weight: .medium)).frame(width: 44, height: 44)
      }
      .accessibilityLabel("Menü")
      .overlay(alignment: .topTrailing) {
        if store.count > 0 { Circle().fill(T.blue).frame(width: 8, height: 8).offset(x: -8, y: 10) }
      }
      Spacer()
      if !chat.lines.isEmpty {
        JeffAvatar(size: 36, mode: mode).frame(width: 36, height: 36)
        Spacer()
      }
      Button { chat.open(nil); typing = true } label: {
        Image(systemName: "square.and.pencil").font(.system(size: 18, weight: .medium)).frame(width: 44, height: 44)
      }
      .accessibilityLabel("Neues Gespräch")
    }
    .foregroundStyle(T.ink)
    .padding(.horizontal, 8)
  }

  private var hero: some View {
    VStack(spacing: 16) {
      Spacer()
      JeffAvatar(size: 200, mode: mode).frame(width: 200, height: 200)
      Text("Hallo \(store.config?.user.name ?? "")").font(T.hero()).foregroundStyle(T.ink)
      if store.count > 0 {
        Button { route = .eingang } label: {
          HStack(spacing: 6) {
            Circle().fill(T.blue).frame(width: 7, height: 7)
            Text(store.count == 1 ? "Ein Ding wartet auf dich." : "\(store.count) Dinge warten auf dich.")
          }
          .font(T.ui).foregroundStyle(T.blue)
          .padding(.horizontal, 14).padding(.vertical, 8)
          .background(T.bluebg, in: Capsule())
        }
      } else if let e = store.error {
        Text(e).font(T.meta).foregroundStyle(T.red)
      } else {
        Text("Nichts wartet auf dich.").font(T.ui).foregroundStyle(T.ink2)
      }
      Spacer()
      Spacer()
    }
    .frame(maxWidth: .infinity)
    .contentShape(Rectangle())
    .onTapGesture { typing = false }
  }

  private var transcript: some View {
    ScrollViewReader { proxy in
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 20) {
          ForEach(chat.lines) { l in
            if l.role == .me {
              HStack {
                Spacer(minLength: 60)
                Text(l.text).font(T.body).foregroundStyle(T.ink)
                  .padding(.horizontal, 14).padding(.vertical, 10)
                  .background(T.field, in: RoundedRectangle(cornerRadius: 18))
              }
            } else {
              Text(markdown(l.text)).font(T.body).foregroundStyle(T.ink).textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
          }
          if chat.sending || session?.state == .running {
            Text("Jeff arbeitet …").font(T.meta).foregroundStyle(T.ink3).id("work")
          }
          if let s = session, s.state == .waiting { WaitingCard(session: s) }
          if let e = chat.error { Text(e).font(T.meta).foregroundStyle(T.red) }
          Color.clear.frame(height: 1).id("end")
        }
        .padding(16)
      }
      .scrollDismissesKeyboard(.interactively)
      .onChange(of: chat.lines.count) { withAnimation { proxy.scrollTo("end") } }
      .onAppear { proxy.scrollTo("end") }
    }
  }

  private func markdown(_ s: String) -> AttributedString {
    (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
  }
}

/// A question or approval from the session, as a blue card (DESIGN.md: blue = Braucht dich).
struct WaitingCard: View {
  @Environment(Store.self) private var store
  let session: Session
  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text(session.isApproval ? "Freigabe" : "Frage").font(T.rowTitle).foregroundStyle(T.blue)
      if let p = session.preview { Text(p).font(T.body).foregroundStyle(T.ink) }
      if session.isApproval && !session.isT3 {
        HStack {
          Button("Erlauben") { Task { try? await store.decide(session, allow: true) } }.buttonStyle(.borderedProminent)
          Button("Ablehnen") { Task { try? await store.decide(session, allow: false) } }.buttonStyle(.bordered)
        }
      }
    }
    .padding(16)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(T.bluebg, in: RoundedRectangle(cornerRadius: 12))
  }
}

extension Notification.Name { static let jeffAsk = Notification.Name("jeffAsk") }
