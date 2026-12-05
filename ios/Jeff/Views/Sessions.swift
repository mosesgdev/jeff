// A Bereich (its sessions, a composer that starts a new one there) and one session with its transcript.
// Sessions are private: nothing here posts to Buzz.
import SwiftUI

struct BereichView: View {
  @Environment(Store.self) private var store
  let areaId: String
  @State private var text = ""
  @State private var busy = false
  @State private var error: String?
  @FocusState private var typing: Bool

  var area: Area? { store.area(areaId) }
  var sessions: [Session] {
    store.sessions.filter { $0.area == areaId && $0.archived != true }
      .sorted { ($0.needsYou ? 0 : $0.state == .running ? 1 : 2, -$0.updatedAt) < ($1.needsYou ? 0 : $1.state == .running ? 1 : 2, -$1.updatedAt) }
  }

  var body: some View {
    List {
      ForEach(sessions.prefix(40)) { s in NavigationLink(value: s.id) { SessionRow(session: s) } }
      if let error { Text(error).font(T.meta).foregroundStyle(T.red) }
    }
    .overlay { if sessions.isEmpty { Text("Hier läuft gerade nichts.").font(T.ui).foregroundStyle(T.ink2) } }
    .scrollContentBackground(.hidden)
    .background(T.ground)
    .navigationTitle(area?.label ?? "Bereich")
    .safeAreaInset(edge: .bottom) {
      Composer(text: $text, placeholder: "Neue Session in \(area?.label ?? "diesem Bereich")", busy: busy, focus: $typing) {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        busy = true; error = nil
        Task {
          do {
            let data = try await API.post("/api/sessions/start", ["area": areaId, "title": String(t.prefix(60)), "prompt": t])
            store.upsert(try JSONDecoder().decode(Session.self, from: data))
            text = ""
          } catch { self.error = error.localizedDescription }
          busy = false
        }
      }
    }
  }
}

struct SessionRow: View {
  @Environment(Store.self) private var store
  let session: Session
  var showArea = false
  var showPreview = true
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
        if showPreview, let p = session.preview, !p.isEmpty {
          Text(p).font(T.meta).foregroundStyle(T.ink2).lineLimit(2)
        }
        HStack(spacing: 6) {
          if showArea { if let area { Swatch(color: color); Text(area.label) } else { Text("Jeff") }; Text("·") }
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
  let id: String
  @State private var text = ""
  @State private var busy = false
  @State private var error: String?
  @State private var lines: [ChatLine]?
  @FocusState private var typing: Bool

  var body: some View {
    if let s = store.sessions.first(where: { $0.id == id }) {
      Transcript(lines: lines ?? [], working: busy || s.state == .running, waiting: s.state == .waiting ? s : nil, error: error) {
        VStack(alignment: .leading, spacing: 8) {
          if lines == nil, let p = s.preview, !p.isEmpty { Text(p).font(T.body).foregroundStyle(T.ink) }
          if lines == nil && s.isT3 { Text("Den Verlauf einer T3-Session gibt es auf dem iPhone noch nicht.").font(T.meta).foregroundStyle(T.ink2) }
        }
      }
      .background(T.ground)
      .navigationTitle(s.title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .topBarTrailing) {
          Menu {
            Text(s.harnessLabel)
            if s.state == .running { Button("Anhalten") { run { try await store.stop(s) } } }
            if s.state != .done { Button("Erledigt") { run { try await store.close(s) } } }
          } label: { Image(systemName: "ellipsis") }
            .accessibilityLabel("Mehr")
        }
      }
      .safeAreaInset(edge: .bottom) {
        Composer(text: $text, placeholder: s.state == .waiting && !s.isApproval ? "Antworten" : "Nachricht an Jeff", busy: busy, focus: $typing) {
          let t = text
          run { try await store.send(s, t); text = ""; lines = (lines ?? []) + [ChatLine(id: "pending:\(UUID())", role: .me, text: t)] }
        }
      }
      .task(id: s.stateAt) { lines = (try? await Chat.messages(id)) ?? lines }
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
    .glassEffect(.regular, in: Capsule())
    .padding(.horizontal, 12).padding(.bottom, 8)
  }
}
