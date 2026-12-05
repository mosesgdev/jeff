// Sessions (Hermes and T3) in one list, and one session: its latest line, the decision if it waits, a reply.
// Sessions are private: nothing here posts to Buzz.
import SwiftUI

struct SessionsView: View {
  @Environment(Store.self) private var store
  var body: some View {
      List {
        ForEach(groups, id: \.0) { title, list in
          Section(title) {
            ForEach(list) { s in NavigationLink(value: s.id) { SessionRow(session: s) } }
          }
        }
      }
      .overlay {
        if store.sessions.isEmpty { Text("Hier läuft gerade nichts.").font(T.ui).foregroundStyle(T.ink2) }
      }
      .scrollContentBackground(.hidden)
      .background(T.ground)
      .navigationTitle("Sessions")
      .navigationDestination(for: String.self) { SessionView(id: $0) }
      .refreshable { await store.refresh() }
  }

  var groups: [(String, [Session])] {
    let open = store.sessions.filter { $0.archived != true }
    return [
      ("Braucht dich", open.filter(\.needsYou)),
      ("Läuft", open.filter { $0.state == .running }),
      ("Fertig", open.filter { $0.state == .done || $0.state == .failed || $0.state == .idle }.prefix(20).map { $0 }),
    ].filter { !$0.1.isEmpty }
  }
}

struct SessionRow: View {
  @Environment(Store.self) private var store
  let session: Session
  var body: some View {
    let area = store.area(session.area)
    let color = areaColor(area, in: store.config?.areas ?? [])
    HStack(alignment: .top, spacing: 10) {
      StateDot(state: session.state, area: color).padding(.top, 6)
      VStack(alignment: .leading, spacing: 3) {
        HStack {
          Text(session.title).font(T.rowTitle).foregroundStyle(T.ink).lineLimit(1)
          Spacer()
          Text(shortTime(session.updated)).font(T.micro).foregroundStyle(T.ink3)
        }
        if let p = session.preview, !p.isEmpty {
          Text(p).font(T.meta).foregroundStyle(T.ink2).lineLimit(2)
        }
        HStack(spacing: 6) {
          if let area { Swatch(color: color); Text(area.label) } else { Text("Jeff") }
          Text("·")
          Text(session.state.word).foregroundStyle(session.needsYou ? T.blue : T.ink2)
        }
        .font(T.meta).foregroundStyle(T.ink2)
      }
    }
    .padding(.vertical, 2)
  }
}

struct SessionView: View {
  @Environment(Store.self) private var store
  @Environment(\.dismiss) private var dismiss
  let id: String
  @State private var text = ""
  @State private var busy = false
  @State private var error: String?
  @FocusState private var typing: Bool

  var body: some View {
    if let s = store.sessions.first(where: { $0.id == id }) {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          HStack(spacing: 6) {
            StateDot(state: s.state, area: areaColor(store.area(s.area), in: store.config?.areas ?? []))
            Text(s.state.word).foregroundStyle(s.needsYou ? T.blue : T.ink2)
            Text("·").foregroundStyle(T.ink3)
            Text(s.harnessLabel).foregroundStyle(T.ink3)
          }
          .font(T.meta)

          if let p = s.preview, !p.isEmpty {
            HStack(alignment: .top, spacing: 10) {
              Image("Jeff").resizable().scaledToFit().frame(width: 28, height: 28).clipShape(Circle())
              Text(p).font(T.body).foregroundStyle(T.ink).textSelection(.enabled)
            }
          } else {
            Text("Den Verlauf dieser Session gibt es auf dem iPhone noch nicht. Du kannst aber schon antworten.")
              .font(T.meta).foregroundStyle(T.ink2)
          }

          if s.isApproval && !s.isT3 {
            VStack(alignment: .leading, spacing: 12) {
              Text("Freigabe").font(T.rowTitle).foregroundStyle(T.blue)
              HStack {
                Button("Erlauben") { run { try await store.decide(s, allow: true) } }.buttonStyle(.borderedProminent)
                Button("Ablehnen") { run { try await store.decide(s, allow: false) } }.buttonStyle(.bordered)
              }
            }
            .padding(16)
            .background(T.bluebg, in: RoundedRectangle(cornerRadius: 12))
          } else if s.isApproval {
            Text("Diese Freigabe entscheidest du noch am Mac.").font(T.meta).foregroundStyle(T.ink2)
          }

          if let error { Text(error).font(T.meta).foregroundStyle(T.red) }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .background(T.ground)
      .navigationTitle(s.title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .topBarTrailing) {
          Menu {
            if s.state == .running { Button("Anhalten") { run { try await store.stop(s) } } }
            if s.state != .done { Button("Erledigt") { run { try await store.close(s) } } }
          } label: { Image(systemName: "ellipsis.circle") }
            .accessibilityLabel("Mehr")
        }
      }
      .safeAreaInset(edge: .bottom) {
        Composer(text: $text, placeholder: s.state == .waiting && !s.isApproval ? "Antworten" : "Nachricht an Jeff", busy: busy, focus: $typing) {
          let t = text
          run { try await store.send(s, t); text = "" }
        }
      }
    } else {
      Text("Diese Session gibt es nicht mehr.").font(T.ui).foregroundStyle(T.ink2)
    }
  }

  private func run(_ f: @escaping () async throws -> Void) {
    busy = true; error = nil
    Task {
      do { try await f() } catch { self.error = error.localizedDescription }
      busy = false
    }
  }
}

/// One shape everywhere: a pill with the field and a round send (DESIGN.md "Composer").
struct Composer: View {
  @Binding var text: String
  let placeholder: String
  var busy = false
  var focus: FocusState<Bool>.Binding
  let send: () -> Void
  var body: some View {
    HStack(spacing: 8) {
      TextField(placeholder, text: $text, axis: .vertical)
        .lineLimit(1...5)
        .focused(focus)
        .font(T.ui)
      Button(action: send) {
        Image(systemName: "arrow.up").font(.system(size: 14, weight: .semibold))
          .frame(width: 30, height: 30)
          .background(T.ink, in: Circle())
          .foregroundStyle(T.stage)
      }
      .disabled(busy || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      .accessibilityLabel("Senden")
    }
    .padding(.leading, 16).padding(.trailing, 6).padding(.vertical, 6)
    .background(.regularMaterial, in: Capsule())
    .padding(.horizontal, 12).padding(.bottom, 8)
  }
}
